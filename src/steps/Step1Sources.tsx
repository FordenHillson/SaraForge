import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useState } from "react";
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
import { MIcon } from "../components/MIcon";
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
  }, [
    project.sources.base_font?.path,
    project.sources.base_font?.face_index,
    project.sources.thai_font?.path,
    project.sources.thai_font?.face_index,
    project.sources.fallback_font?.path,
    project.sources.fallback_font?.face_index,
  ]);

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

  const slotIconMap: Record<SlotTarget, { icon: string; color: string }> = {
    base_font: { icon: "font_download", color: "var(--accent-blue)" },
    thai_font: { icon: "translate", color: "var(--accent-pink)" },
    fallback_font: { icon: "extension", color: "var(--accent-amber)" },
  };

  const renderFontSlotBody = (slot: SlotTarget) => {
    const src = project.sources[slot];
    const sum = summaries[slot];
    const faces = ttcFaces[slot];

    return (
      <>
        {src ? (
          <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <strong style={{ fontSize: "13px" }}>{sum?.family_name || src.family_name}</strong>
              {sum && (
                <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                  <span className="status-pill">{sum.style_name}</span>
                  <span className="status-pill" data-tone={sum.has_thai ? "ok" : "warn"}>
                    <MIcon name={sum.has_thai ? "check_circle" : "schedule"} filled size={12} />
                    <span>{locale === "th" ? `ไทย ${sum.thai_glyph_count}/86` : `TH ${sum.thai_glyph_count}/86`}</span>
                  </span>
                  <span className="status-pill">{sum.is_cff ? "OTF/CFF" : "TTF"}</span>
                  <span className="status-pill" data-tone={sum.has_gpos ? "ok" : "danger"}>
                    <MIcon name={sum.has_gpos ? "verified" : "warning"} filled size={12} />
                    <span>{sum.has_gpos ? "GPOS" : "No GPOS"}</span>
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
              paddingBlock: "14px",
              color: "var(--ink-secondary)",
              fontSize: "12.5px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
            }}
          >
            <MIcon name="upload_file" size={16} style={{ color: "var(--ink-muted)" }} />
            <span>{dict.hints.dropHint}</span>
          </div>
        )}

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={() => handleBrowse(slot)}>
              <MIcon name="upload_file" size={15} />
              <span>{dict.actions.browseFile}</span>
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setSysDialogSlot(slot)}>
              <MIcon name="text_fields" size={15} />
              <span>{dict.actions.pickSystemFont}</span>
            </button>
          </div>
          {src && (
            <button
              type="button"
              className="btn btn-sm btn-ghost-danger"
              aria-label={dict.actions.clearSource}
              onClick={() =>
                onChange({
                  ...project,
                  sources: { ...project.sources, [slot]: null },
                })
              }
            >
              <MIcon name="delete" size={15} />
              <span>{dict.actions.clearSource}</span>
            </button>
          )}
        </div>
      </>
    );
  };

  const renderFontSlot = (slot: SlotTarget, title: string) => {
    const meta = slotIconMap[slot];
    return (
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <MIcon name={meta.icon} size={18} style={{ color: meta.color }} />
          <span style={{ fontWeight: 600, fontSize: "13.5px" }}>{title}</span>
        </div>
        {renderFontSlotBody(slot)}
      </div>
    );
  };

  const modeCards: Array<{
    id: CreationMode;
    icon: string;
    accent: string;
    title: string;
    desc: string;
    onSelect: () => void;
  }> = [
    {
      id: "pixel",
      icon: "grid_on",
      accent: "var(--accent-pink)",
      title: dict.actions.newPixel,
      desc:
        locale === "th"
          ? "วาดบนตารางพิกเซล 8×12 ถึง 32×32 คมชัดสำหรับเกม Retro"
          : "Draw crisp pixel-grid glyphs (8×12 to 32×32) for retro games.",
      onSelect: () => void handleBlankMode("pixel"),
    },
    {
      id: "vector",
      icon: "polyline",
      accent: "var(--accent-blue)",
      title: dict.actions.newVector,
      desc:
        locale === "th"
          ? "วาดเส้นโค้งหรือนำเข้า SVG คมชัดทุกขนาดและ MSDF"
          : "Draw clean Bézier outlines or import SVGs for SDF/MSDF.",
      onSelect: () => void handleBlankMode("vector"),
    },
    {
      id: "hybrid",
      icon: "layers",
      accent: "var(--accent-emerald)",
      title: locale === "th" ? "โหมดผสม (รวม / แก้ฟอนต์)" : "Hybrid Mode (Merge & Mod)",
      desc:
        locale === "th"
          ? "รวมฟอนต์ Eng + ไทย แก้ไขรายตัว และสร้างสระ PUA อัตโนมัติ"
          : "Combine Base + Thai fonts, customize glyphs, and build PUA/GPOS.",
      onSelect: () => onChange({ ...project, creation_mode: "hybrid" }),
    },
  ];

  const coveragePct =
    coverage && coverage.total_slots > 0
      ? Math.round((coverage.total_ready / coverage.total_slots) * 100)
      : 0;

  return (
    <div className="workspace-container">
      {/* Top Row: Project Metadata + Engine Preset + Segmented Mode Cards */}
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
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

        <div className="mode-card-grid" role="group" aria-label={dict.labels.creationMode}>
          {modeCards.map((mc) => {
            const active = project.creation_mode === mc.id;
            return (
              <button
                key={mc.id}
                type="button"
                className="mode-card"
                aria-pressed={active}
                onClick={mc.onSelect}
              >
                <div className="mode-card-head">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <MIcon name={mc.icon} size={18} filled={active} style={{ color: mc.accent }} />
                    <span>{mc.title}</span>
                  </span>
                  {active && (
                    <span className="status-pill tnum" data-tone="info" style={{ fontSize: "11px" }}>
                      UPM {project.units_per_em}
                    </span>
                  )}
                </div>
                <span className="mode-card-desc">{mc.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary Font Source Cards */}
      <div className="grid-2">
        {renderFontSlot("base_font", dict.labels.baseFont)}
        {renderFontSlot("thai_font", dict.labels.thaiFont)}
      </div>

      {/* Compact Collapsible Fallback Symbols Font */}
      <details className="sf-section" open={Boolean(project.sources.fallback_font)}>
        <summary>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
            <MIcon name="extension" size={16} style={{ color: "var(--accent-amber)" }} />
            <span>{dict.labels.fallbackFont}</span>
            {project.sources.fallback_font && (
              <span className="status-pill" data-tone="ok">
                {project.sources.fallback_font.family_name}
              </span>
            )}
          </span>
        </summary>
        <div className="sf-section-body">{renderFontSlotBody("fallback_font")}</div>
      </details>

      {/* Coverage Health Strip */}
      {coverage && (
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <MIcon name="checklist" size={18} style={{ color: "var(--accent-blue)" }} />
              <strong style={{ fontSize: "13.5px" }}>
                {dict.labels.coverage} ({coverage.total_ready}/{coverage.total_slots} · {coveragePct}%)
              </strong>
            </div>
            <button type="button" className="btn btn-blue btn-sm" onClick={() => onGoStep(1)}>
              <span>
                {locale === "th" ? "เปิดตารางตัวอักษร (Step 2)" : "Open Glyph Studio (Step 2)"}
              </span>
              <MIcon name="arrow_forward" size={15} />
            </button>
          </div>

          <div className="progress-track" aria-hidden="true">
            <div className="progress-fill" style={{ inlineSize: `${coveragePct}%` }} />
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <span
              className="status-pill"
              data-tone={coverage.thai_consonants.covered === coverage.thai_consonants.total ? "ok" : "warn"}
            >
              <MIcon
                name={coverage.thai_consonants.covered === coverage.thai_consonants.total ? "check_circle" : "schedule"}
                filled
                size={13}
              />
              <span>
                {dict.labels.thaiConsonants}: {coverage.thai_consonants.covered}/{coverage.thai_consonants.total}
              </span>
            </span>
            <span
              className="status-pill"
              data-tone={coverage.thai_vowels_tones.covered === coverage.thai_vowels_tones.total ? "ok" : "warn"}
            >
              <MIcon
                name={coverage.thai_vowels_tones.covered === coverage.thai_vowels_tones.total ? "check_circle" : "schedule"}
                filled
                size={13}
              />
              <span>
                {dict.labels.thaiVowels}: {coverage.thai_vowels_tones.covered}/{coverage.thai_vowels_tones.total}
              </span>
            </span>
            <span className="status-pill" data-tone="pink">
              <MIcon name="extension" filled size={13} />
              <span>
                {dict.labels.thaiPua}: {coverage.thai_pua.covered}/{coverage.thai_pua.total}
              </span>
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
              <MIcon
                name={
                  coverage.latin_upper.covered + coverage.latin_lower.covered ===
                  coverage.latin_upper.total + coverage.latin_lower.total
                    ? "check_circle"
                    : "schedule"
                }
                filled
                size={13}
              />
              <span>
                {dict.labels.latin}: {coverage.latin_upper.covered + coverage.latin_lower.covered}/
                {coverage.latin_upper.total + coverage.latin_lower.total}
              </span>
            </span>
            <span className="status-pill">
              <MIcon name="tag" size={13} />
              <span>
                {dict.labels.symbols}: {coverage.digits.covered + coverage.symbols.covered}/
                {coverage.digits.total + coverage.symbols.total}
              </span>
            </span>
            <span className="status-pill" data-tone={coverage.has_zero_width_space ? "ok" : "warn"}>
              <MIcon name={coverage.has_zero_width_space ? "check_circle" : "auto_fix_high"} filled size={13} />
              <span>
                {dict.labels.zeroWidth}: {coverage.has_zero_width_space ? "OK" : "Auto-fill"}
              </span>
            </span>
          </div>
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
