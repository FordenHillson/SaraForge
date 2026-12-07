import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/tauriApi";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  CoverageReport,
  PreviewRenderMode,
  SafeZoneMode,
  SafeZoneReport,
  SaraForgeProject,
} from "../types/project";
import { MIcon } from "../components/MIcon";
import { PreviewPane } from "../components/PreviewPane";

interface Step3ThaiMetricsProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  coverage: CoverageReport | null;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onGoStep: (step: number) => void;
}

const DEFAULT_THAI_METRICS_SAMPLE =
  "HP 100  ปี้ ฝื๋อ ฟุ้ง ญี่ปุ่น ฎีกา ฐาน\nกตัญญู น้ำปั่น ต่ำต้อย Boss Lv.99";

export function Step3ThaiMetrics({
  project,
  dict,
  locale,
  coverage,
  onChange,
  onNotify,
  onGoStep,
}: Step3ThaiMetricsProps) {
  const [safeZone, setSafeZone] = useState<SafeZoneReport | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewRenderMode>("open_type_shaped");
  const [backdrop, setBackdrop] = useState<"dark" | "light" | "checker">("dark");
  const [showGuides, setShowGuides] = useState(true);
  const [sampleFilter, setSampleFilter] = useState<"auto" | "full">("auto");

  const availableChars = useMemo(() => {
    if (!coverage) return [];
    return coverage.slots.filter(
      (s) =>
        s.status !== "empty" &&
        s.status !== "pua_auto" &&
        s.codepoint !== 0x0020 &&
        s.codepoint !== 0x200b &&
        s.codepoint !== 0x200c &&
        s.codepoint !== 0xfeff &&
        !s.is_combining
    );
  }, [coverage]);

  const smartProjectSample = useMemo(() => {
    if (availableChars.length === 0) return DEFAULT_THAI_METRICS_SAMPLE;
    if (availableChars.length === 1) {
      const ch = availableChars[0].display_char;
      return `${ch}  ${ch}${ch}${ch}`;
    }
    const chars = availableChars.slice(0, 14).map((s) => s.display_char);
    return `${chars.join(" ")}  ${chars.slice(0, 3).join("")}`;
  }, [availableChars]);

  const useProjectSample =
    sampleFilter === "auto" && availableChars.length > 0 && availableChars.length < 15;
  const previewText = useProjectSample ? smartProjectSample : DEFAULT_THAI_METRICS_SAMPLE;
  const hasExternalSources = Boolean(
    project.sources.base_font?.path || project.sources.thai_font?.path
  );

  useEffect(() => {
    let cancelled = false;
    api
      .analyzeSafeZone(project)
      .then((sz) => {
        if (!cancelled) setSafeZone(sz);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project]);

  const handleAutoMatch = async () => {
    try {
      const m = await api.autoMatchMetrics(project);
      onChange({
        ...project,
        metrics: {
          ...project.metrics,
          thai_scale: m.thai_scale,
          thai_baseline_offset: m.thai_baseline_offset,
          thai_advance_scale: m.thai_advance_scale,
        },
      });
      onNotify(
        locale === "th"
          ? `จับคู่ขนาดไทยเป็น ${(m.thai_scale * 100).toFixed(0)}% เทียบความสูงอักษรอังกฤษ (${m.latin_cap_height}u)`
          : `Matched Thai scale to ${(m.thai_scale * 100).toFixed(0)}%.`
      );
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleFitSafeZone = async (mode: SafeZoneMode) => {
    try {
      const updated = await api.applySafeZone(project, mode);
      onChange(updated);
      onNotify(locale === "th" ? "ปรับกรอบ Safe Zone เรียบร้อย" : "Applied Safe-Zone fit.");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const updateMetrics = (patch: Partial<SaraForgeProject["metrics"]>) =>
    onChange({ ...project, metrics: { ...project.metrics, ...patch } });

  const updateThaiFix = (patch: Partial<SaraForgeProject["thai_fix"]>) =>
    onChange({ ...project, thai_fix: { ...project.thai_fix, ...patch } });

  return (
    <div className="workspace-container">
      <div className="split-metrics">
        {/* Left: Grouped Controls */}
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <details className="sf-section" open>
            <summary>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <MIcon name="aspect_ratio" size={17} style={{ color: "var(--accent-blue)" }} />
                <span>{locale === "th" ? "สัดส่วนไทย–อังกฤษ และ Baseline" : "Thai–English Scale & Baseline"}</span>
              </span>
            </summary>
            <div className="sf-section-body">
              <button
                type="button"
                className="btn btn-tinted btn-sm"
                disabled={!hasExternalSources}
                onClick={handleAutoMatch}
              >
                <MIcon name="auto_fix_high" size={15} />
                <span>{dict.actions.autoMatch}</span>
              </button>
              {!hasExternalSources && (
                <p style={{ fontSize: "11.5px", color: "var(--ink-secondary)" }}>
                  {locale === "th"
                    ? "แถบปรับขนาดไทย–อังกฤษใช้กับฟอนต์ต้นทางภายนอก ตัวอักษรที่วาดเองปรับขนาดได้โดยตรงใน Step 2"
                    : "Scale/Baseline applies to imported external fonts. Custom-drawn glyphs are sized in Step 2."}
                </p>
              )}

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="m-scale">{dict.labels.thaiScale}</label>
                  <span className="range-val">{(project.metrics.thai_scale * 100).toFixed(0)}%</span>
                </div>
                <input
                  id="m-scale"
                  type="range"
                  min={0.65}
                  max={1.5}
                  step={0.01}
                  value={project.metrics.thai_scale}
                  onChange={(e) => updateMetrics({ thai_scale: Number(e.target.value) })}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="m-base">{dict.labels.thaiBaseline}</label>
                  <span className="range-val">{project.metrics.thai_baseline_offset}u</span>
                </div>
                <input
                  id="m-base"
                  type="range"
                  min={-200}
                  max={200}
                  step={5}
                  value={project.metrics.thai_baseline_offset}
                  onChange={(e) => updateMetrics({ thai_baseline_offset: Number(e.target.value) })}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="m-adv">{dict.labels.thaiAdvance}</label>
                  <span className="range-val">{(project.metrics.thai_advance_scale * 100).toFixed(0)}%</span>
                </div>
                <input
                  id="m-adv"
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.01}
                  value={project.metrics.thai_advance_scale}
                  onChange={(e) => updateMetrics({ thai_advance_scale: Number(e.target.value) })}
                />
              </div>
            </div>
          </details>

          <details className="sf-section" open>
            <summary>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <MIcon
                  name={safeZone?.is_clipped ? "warning" : "verified_user"}
                  filled
                  size={17}
                  style={{ color: safeZone?.is_clipped ? "var(--accent-red)" : "var(--accent-emerald)" }}
                />
                <span>{locale === "th" ? "Safe Zone (กันสระบน-ล่างโดนตัด)" : "Safe-Zone Clipping Fitter"}</span>
              </span>
            </summary>
            <div className="sf-section-body">
              {safeZone && (
                <div className="alert-banner" data-tone={safeZone.is_clipped ? "danger" : "ok"}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      fontWeight: 600,
                      color: safeZone.is_clipped ? "var(--accent-red)" : "var(--accent-emerald)",
                    }}
                  >
                    <MIcon name={safeZone.is_clipped ? "warning" : "check_circle"} filled size={16} />
                    <span>
                      {safeZone.is_clipped
                        ? dict.hints.clippingWarn
                            .replace("{top}", String(safeZone.top_clip_units))
                            .replace("{bot}", String(safeZone.bottom_clip_units))
                        : dict.hints.clippingOk}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: "11px", color: "var(--ink-secondary)" }}>
                    Top {safeZone.worst_top_y}u / Asc {safeZone.ascender}u · Bot {safeZone.worst_bottom_y}u / Desc{" "}
                    {safeZone.descender}u
                  </div>
                </div>
              )}

              <div className="grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="sz-asc">
                    {dict.labels.ascender}
                  </label>
                  <input
                    id="sz-asc"
                    type="number"
                    className="input tnum"
                    value={project.metrics.ascender}
                    onChange={(e) => updateMetrics({ ascender: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="sz-desc">
                    {dict.labels.descender}
                  </label>
                  <input
                    id="sz-desc"
                    type="number"
                    className="input tnum"
                    value={project.metrics.descender}
                    onChange={(e) => updateMetrics({ descender: Number(e.target.value) || 0 })}
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`btn btn-sm ${safeZone?.is_clipped ? "btn-tinted" : ""}`}
                  onClick={() => handleFitSafeZone("expand_metrics")}
                >
                  <MIcon name="expand" size={15} />
                  <span>{locale === "th" ? "ขยายกรอบ Asc/Desc อัตโนมัติ" : "Expand Line Metrics"}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleFitSafeZone("compress_marks")}
                >
                  <MIcon name="compress" size={15} />
                  <span>{locale === "th" ? "บีบระยะสระให้อยู่ในกรอบเดิม" : "Compress Marks Into Box"}</span>
                </button>
              </div>
            </div>
          </details>

          <details className="sf-section" open>
            <summary>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <MIcon name="tune" size={17} style={{ color: "var(--accent-pink)" }} />
                <span>{locale === "th" ? "OpenType GPOS/GSUB & ช่อง PUA ไทย" : "OpenType & Thai PUA Fixing"}</span>
              </span>
            </summary>
            <div className="sf-section-body">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={project.thai_fix.enable_opentype_gpos}
                  onChange={(e) => updateThaiFix({ enable_opentype_gpos: e.target.checked })}
                />
                <span>{dict.labels.opentypeGpos}</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={project.thai_fix.enable_opentype_gsub}
                  onChange={(e) => updateThaiFix({ enable_opentype_gsub: e.target.checked })}
                />
                <span>{dict.labels.opentypeGsub}</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={project.thai_fix.enable_pua}
                  onChange={(e) => updateThaiFix({ enable_pua: e.target.checked })}
                />
                <span>{dict.labels.enablePua}</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={project.thai_fix.include_lo_chula_tall}
                  onChange={(e) => updateThaiFix({ include_lo_chula_tall: e.target.checked })}
                />
                <span>{locale === "th" ? "นับ ฬ เป็นหางยาวด้วย" : "Include ฬ as tall consonant"}</span>
              </label>

              <div className="field">
                <label className="field-label" htmlFor="pua-base">
                  {dict.labels.puaBase}
                </label>
                <input
                  id="pua-base"
                  className="input mono"
                  value={project.thai_fix.pua_base.toString(16).toUpperCase()}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value.trim(), 16);
                    if (Number.isFinite(v) && v >= 0xe000 && v <= 0xf8e0) {
                      updateThaiFix({ pua_base: v });
                    }
                  }}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="pua-dx">{dict.labels.tallShiftDx}</label>
                  <span className="range-val">{project.thai_fix.tall_shift_dx}u</span>
                </div>
                <input
                  id="pua-dx"
                  type="range"
                  min={-360}
                  max={0}
                  step={5}
                  value={project.thai_fix.tall_shift_dx}
                  onChange={(e) => updateThaiFix({ tall_shift_dx: Number(e.target.value) })}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="pua-tlow">{dict.labels.toneLowDy}</label>
                  <span className="range-val">{project.thai_fix.tone_low_dy}u</span>
                </div>
                <input
                  id="pua-tlow"
                  type="range"
                  min={-320}
                  max={80}
                  step={5}
                  value={project.thai_fix.tone_low_dy}
                  onChange={(e) => updateThaiFix({ tone_low_dy: Number(e.target.value) })}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="pua-thigh">{dict.labels.toneHighDy}</label>
                  <span className="range-val">{project.thai_fix.tone_high_dy}u</span>
                </div>
                <input
                  id="pua-thigh"
                  type="range"
                  min={-160}
                  max={160}
                  step={5}
                  value={project.thai_fix.tone_high_dy}
                  onChange={(e) => updateThaiFix({ tone_high_dy: Number(e.target.value) })}
                />
              </div>

              <div className="range-row">
                <div className="range-head">
                  <label htmlFor="pua-lbot">{dict.labels.lowerMarkDy}</label>
                  <span className="range-val">{project.thai_fix.lower_mark_dy}u</span>
                </div>
                <input
                  id="pua-lbot"
                  type="range"
                  min={-360}
                  max={40}
                  step={5}
                  value={project.thai_fix.lower_mark_dy}
                  onChange={(e) => updateThaiFix({ lower_mark_dy: Number(e.target.value) })}
                />
              </div>
            </div>
          </details>
        </div>

        {/* Right: Persistent Live Preview + Safe Zone Guide */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px", position: "sticky", top: "8px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <MIcon name="visibility" size={18} style={{ color: "var(--accent-blue)" }} />
              <strong style={{ fontSize: "13.5px" }}>
                {locale === "th" ? "พรีวิวสระไทย + ภาษาอังกฤษสด" : "Live Thai + English Render"}
              </strong>
            </span>

            <div className="toolbar-inline">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={showGuides}
                  onChange={(e) => setShowGuides(e.target.checked)}
                />
                <span>{locale === "th" ? "เส้นไกด์ Safe Zone" : "Safe-Zone Guides"}</span>
              </label>

              <select
                aria-label="Preview backdrop"
                className="select select-sm"
                style={{ width: "auto" }}
                value={backdrop}
                onChange={(e) => setBackdrop(e.target.value as "dark" | "light" | "checker")}
              >
                <option value="dark">{dict.labels.backdropDark}</option>
                <option value="light">{dict.labels.backdropLight}</option>
                <option value="checker">{dict.labels.backdropChecker}</option>
              </select>

              <button type="button" className="btn btn-blue btn-sm" onClick={() => onGoStep(3)}>
                <span>{locale === "th" ? "ถัดไป: พรีวิวในเกม" : "Next: Game Preview"}</span>
                <MIcon name="arrow_forward" size={15} />
              </button>
            </div>
          </div>

          {availableChars.length > 0 && availableChars.length < 15 && (
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={sampleFilter === "auto"}
                onClick={() => setSampleFilter("auto")}
              >
                {locale === "th"
                  ? `ตัวอักษรที่มีในโปรเจกต์ (${availableChars.length})`
                  : `Project Glyphs (${availableChars.length})`}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={sampleFilter === "full"}
                onClick={() => setSampleFilter("full")}
              >
                {locale === "th" ? "ประโยคทดสอบสระไทย" : "Thai Torture Sample"}
              </button>
            </div>
          )}

          <div role="tablist" aria-label="Render mode">
            {(
              [
                ["open_type_shaped", dict.labels.modeShaped],
                ["raw_unshaped", dict.labels.modeRaw],
                ["pua_shifted", dict.labels.modePua],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={previewMode === m}
                onClick={() => setPreviewMode(m)}
              >
                {label}
              </button>
            ))}
          </div>

          <PreviewPane
            project={project}
            text={previewText}
            fontSize={36}
            mode={previewMode}
            backdrop={backdrop}
            showGuides={showGuides}
            locale={locale}
          />

          {/* Compact Safe-Zone Metrics Reference Card */}
          <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span className="field-label" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <MIcon name="straighten" size={15} style={{ color: "var(--accent-pink)" }} />
                <span>{locale === "th" ? "ค่ากรอบความสูงฟอนต์ (Line Box Reference)" : "Line Box Bounds Reference"}</span>
              </span>
              {safeZone && safeZone.is_clipped && (
                <span className="status-pill tnum" data-tone="info">
                  {locale === "th"
                    ? `แนะนำ Asc ${safeZone.recommended_ascender}u / Desc ${safeZone.recommended_descender}u`
                    : `Recommended Asc ${safeZone.recommended_ascender}u / Desc ${safeZone.recommended_descender}u`}
                </span>
              )}
            </div>

            <div className="grid-3">
              <div className="panel-subtle" style={{ padding: "8px 10px" }}>
                <div style={{ fontSize: "11px", color: "var(--accent-pink)", fontWeight: 600 }}>Ascender (ขอบบน)</div>
                <div className="mono tnum" style={{ fontSize: "13px", fontWeight: 600 }}>{project.metrics.ascender}u</div>
              </div>
              <div className="panel-subtle" style={{ padding: "8px 10px" }}>
                <div style={{ fontSize: "11px", color: "var(--accent-blue)", fontWeight: 600 }}>Baseline / Scale</div>
                <div className="mono tnum" style={{ fontSize: "13px", fontWeight: 600 }}>
                  {project.metrics.thai_baseline_offset}u · {(project.metrics.thai_scale * 100).toFixed(0)}%
                </div>
              </div>
              <div className="panel-subtle" style={{ padding: "8px 10px" }}>
                <div style={{ fontSize: "11px", color: "var(--accent-pink)", fontWeight: 600 }}>Descender (ขอบล่าง)</div>
                <div className="mono tnum" style={{ fontSize: "13px", fontWeight: 600 }}>{project.metrics.descender}u</div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
