import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useState } from "react";
import { FolderSearch, Layers, Sparkles, Trash2, Upload } from "lucide-react";
import { api, pickFontFile } from "../lib/tauriApi";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  CoverageReport,
  CreationMode,
  EnginePreset,
  FontFaceSummary,
  FontSourceRef,
  SaraForgeProject,
  SystemFontItem,
} from "../types/project";
import { SystemFontDialog } from "../components/SystemFontDialog";

interface Step1SourcesProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  coverage: CoverageReport | null;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onGoStep: (step: number) => void;
}

type SlotTarget = "base_font" | "thai_font" | "fallback_font";

export function Step1Sources({
  project,
  dict,
  locale,
  coverage,
  onChange,
  onNotify,
  onGoStep,
}: Step1SourcesProps) {
  const [sysDialogSlot, setSysDialogSlot] = useState<SlotTarget | null>(null);
  const [summaries, setSummaries] = useState<Partial<Record<SlotTarget, FontFaceSummary>>>({});
  const [ttcFaces, setTtcFaces] = useState<Partial<Record<SlotTarget, FontFaceSummary[]>>>({});

  // Support native Tauri file drag-and-drop (.ttf / .otf / .ttc)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type !== "drop") return;
        const fontPath = event.payload.paths.find((p) => /\.(ttf|otf|ttc)$/i.test(p));
        if (!fontPath) return;
        try {
          const info = await api.inspectFont(fontPath, 0);
          const targetSlot: SlotTarget = info.has_thai && project.sources.base_font ? "thai_font" : "base_font";
          await assignFont(targetSlot, fontPath, 0);
          onNotify(
            locale === "th"
              ? `นำเข้า ${info.family_name} ลงช่อง ${targetSlot === "thai_font" ? "ฟอนต์ไทย" : "ฟอนต์หลัก"} แล้ว`
              : `Loaded ${info.family_name} into ${targetSlot}.`
          );
        } catch (err) {
          onNotify(String(err), "error");
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [project.sources.base_font, locale]);

  useEffect(() => {
    (["base_font", "thai_font", "fallback_font"] as SlotTarget[]).forEach((slot) => {
      const ref = project.sources[slot];
      if (ref && ref.path) {
        api
          .inspectFont(ref.path, ref.face_index)
          .then((s) => setSummaries((prev) => ({ ...prev, [slot]: s })))
          .catch(() => {});
      } else {
        setSummaries((prev) => ({ ...prev, [slot]: undefined }));
      }
    });
  }, [project.sources.base_font?.path, project.sources.base_font?.face_index, project.sources.thai_font?.path, project.sources.thai_font?.face_index, project.sources.fallback_font?.path, project.sources.fallback_font?.face_index]);

  const assignFont = async (slot: SlotTarget, path: string, faceIndex = 0) => {
    try {
      const summary = await api.inspectFont(path, faceIndex);
      if (summary.face_count > 1) {
        const faces = await api.listTtcFaces(path);
        setTtcFaces((prev) => ({ ...prev, [slot]: faces }));
      } else {
        setTtcFaces((prev) => ({ ...prev, [slot]: undefined }));
      }
      const nextRef: FontSourceRef = {
        path,
        face_index: summary.face_index,
        family_name: summary.family_name,
      };
      const nextProject: SaraForgeProject = {
        ...project,
        sources: { ...project.sources, [slot]: nextRef },
      };
      if (slot === "base_font" && project.family_name === "SaraForge Game") {
        nextProject.family_name = `${summary.family_name} Thai`;
      }
      onChange(nextProject);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleBrowse = async (slot: SlotTarget) => {
    const path = await pickFontFile();
    if (path) await assignFont(slot, path, 0);
  };

  const handleSystemPick = async (item: SystemFontItem) => {
    if (!sysDialogSlot) return;
    await assignFont(sysDialogSlot, item.path, item.face_index);
  };

  const handleBlankMode = async (mode: CreationMode) => {
    try {
      const blank = await api.createBlankProject(mode, project.family_name || "SaraForge Pixel");
      onChange(blank);
      onGoStep(1);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handlePresetChange = async (preset: EnginePreset) => {
    try {
      const updated = await api.applyEnginePreset(project, preset);
      onChange(updated);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const renderFontSlot = (slot: SlotTarget, title: string) => {
    const src = project.sources[slot];
    const sum = summaries[slot];
    const faces = ttcFaces[slot];

    return (
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
          <span style={{ fontWeight: 600, fontSize: "13.5px" }}>{title}</span>
          {src && (
            <button
              type="button"
              className="btn btn-sm"
              aria-label={dict.actions.clearSource}
              onClick={() =>
                onChange({
                  ...project,
                  sources: { ...project.sources, [slot]: null },
                })
              }
            >
              <Trash2 size={13} aria-hidden="true" />
              <span>{dict.actions.clearSource}</span>
            </button>
          )}
        </div>

        {src ? (
          <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
              <strong style={{ fontSize: "13px" }}>{sum?.family_name || src.family_name}</strong>
              {sum && (
                <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                  <span className="status-pill">{sum.style_name}</span>
                  <span className="status-pill" data-tone={sum.has_thai ? "ok" : undefined}>
                    {locale === "th" ? `ไทย ${sum.thai_glyph_count}/86` : `TH ${sum.thai_glyph_count}/86`}
                  </span>
                  <span className="status-pill">
                    {sum.is_cff ? "OTF/CFF" : "TTF"}
                  </span>
                  <span className="status-pill" data-tone={sum.has_gpos ? "ok" : "warn"}>
                    {sum.has_gpos ? "GPOS" : "No GPOS"}
                  </span>
                </div>
              )}
            </div>
            <div className="mono" style={{ fontSize: "11px", color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {src.path}
            </div>
            {faces && faces.length > 1 && (
              <div className="field">
                <label className="field-label" htmlFor={`ttc-${slot}`}>
                  {locale === "th" ? "เลือก Font Face ในไฟล์ .TTC" : "TTC Sub-font Face"}
                </label>
                <select
                  id={`ttc-${slot}`}
                  className="select"
                  value={src.face_index}
                  onChange={(e) => assignFont(slot, src.path, Number(e.target.value))}
                >
                  {faces.map((f) => (
                    <option key={f.face_index} value={f.face_index}>
                      #{f.face_index}: {f.family_name} ({f.style_name})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ) : (
          <div
            className="panel-subtle"
            style={{
              textAlign: "center",
              paddingBlock: "18px",
              color: "var(--ink-secondary)",
              fontSize: "12.5px",
            }}
          >
            {dict.hints.dropHint}
          </div>
        )}

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={() => handleBrowse(slot)}>
            <Upload size={13} aria-hidden="true" />
            <span>{dict.actions.browseFile}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setSysDialogSlot(slot)}
          >
            <FolderSearch size={13} aria-hidden="true" />
            <span>{dict.actions.pickSystemFont}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="workspace-container">
      {/* Top Row: Project Metadata + Engine Preset + Start Blank Mode */}
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div className="grid-3">
          <div className="field">
            <label className="field-label" htmlFor="proj-family">
              {dict.labels.familyName}
            </label>
            <input
              id="proj-family"
              className="input"
              value={project.family_name}
              onChange={(e) => onChange({ ...project, family_name: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="proj-style">
              {dict.labels.styleName}
            </label>
            <input
              id="proj-style"
              className="input"
              value={project.style_name}
              onChange={(e) => onChange({ ...project, style_name: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="proj-preset">
              {dict.labels.enginePreset}
            </label>
            <select
              id="proj-preset"
              className="select"
              value={project.preset}
              onChange={(e) => handlePresetChange(e.target.value as EnginePreset)}
            >
              {(Object.keys(dict.presets) as EnginePreset[]).map((key) => (
                <option key={key} value={key}>
                  {dict.presets[key]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={() => handleBlankMode("pixel")}>
              <Sparkles size={13} aria-hidden="true" />
              <span>{dict.actions.newPixel}</span>
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handleBlankMode("vector")}>
              <Layers size={13} aria-hidden="true" />
              <span>{dict.actions.newVector}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onChange({ ...project, creation_mode: "hybrid" })}
              aria-pressed={project.creation_mode === "hybrid"}
            >
              <span>{locale === "th" ? "โหมดผสม (แก้ไข/รวมฟอนต์)" : "Hybrid Mode"}</span>
            </button>
          </div>
          <span className="status-pill tnum">
            {locale === "th"
              ? `โหมดปัจจุบัน: ${project.creation_mode.toUpperCase()} · UPM ${project.units_per_em}`
              : `Mode: ${project.creation_mode.toUpperCase()} · UPM ${project.units_per_em}`}
          </span>
        </div>
      </div>

      {/* Font Source Cards */}
      <div className="grid-2">
        {renderFontSlot("base_font", dict.labels.baseFont)}
        {renderFontSlot("thai_font", dict.labels.thaiFont)}
      </div>
      {renderFontSlot("fallback_font", dict.labels.fallbackFont)}

      {/* Coverage Health Strip */}
      {coverage && (
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <strong style={{ fontSize: "13.5px" }}>
              {dict.labels.coverage} ({coverage.total_ready}/{coverage.total_slots})
            </strong>
            <button type="button" className="btn btn-blue btn-sm" onClick={() => onGoStep(1)}>
              {locale === "th" ? "เปิดตารางช่องตัวอักษรเพื่อสร้าง/แก้ไข" : "Open Glyph Studio"}
            </button>
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <span
              className="status-pill"
              data-tone={coverage.thai_consonants.covered === coverage.thai_consonants.total ? "ok" : "warn"}
            >
              {dict.labels.thaiConsonants}: {coverage.thai_consonants.covered}/{coverage.thai_consonants.total}
            </span>
            <span
              className="status-pill"
              data-tone={coverage.thai_vowels_tones.covered === coverage.thai_vowels_tones.total ? "ok" : "warn"}
            >
              {dict.labels.thaiVowels}: {coverage.thai_vowels_tones.covered}/{coverage.thai_vowels_tones.total}
            </span>
            <span className="status-pill">
              {dict.labels.thaiPua}: {coverage.thai_pua.covered}/{coverage.thai_pua.total}
            </span>
            <span
              className="status-pill"
              data-tone={
                coverage.latin_upper.covered + coverage.latin_lower.covered ===
                coverage.latin_upper.total + coverage.latin_lower.total
                  ? "ok"
                  : "warn"
              }
            >
              {dict.labels.latin}: {coverage.latin_upper.covered + coverage.latin_lower.covered}/
              {coverage.latin_upper.total + coverage.latin_lower.total}
            </span>
            <span className="status-pill">
              {dict.labels.symbols}: {coverage.digits.covered + coverage.symbols.covered}/
              {coverage.digits.total + coverage.symbols.total}
            </span>
            <span className="status-pill" data-tone={coverage.has_zero_width_space ? "ok" : "warn"}>
              {dict.labels.zeroWidth}: {coverage.has_zero_width_space ? "OK" : "Auto-fill"}
            </span>
          </div>

          {!coverage.has_zero_width_space && (
            <p style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
              {dict.hints.zeroWidthMissing}
            </p>
          )}
        </div>
      )}

      <SystemFontDialog
        open={sysDialogSlot !== null}
        locale={locale}
        preferThaiOnly={sysDialogSlot === "thai_font"}
        onClose={() => setSysDialogSlot(null)}
        onSelect={handleSystemPick}
      />
    </div>
  );
}
