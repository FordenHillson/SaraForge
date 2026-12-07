import { useEffect, useId, useMemo, useState } from "react";
import { api, pickExportDirectory } from "../lib/tauriApi";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  AtlasPreviewOutput,
  AtlasTextureFormat,
  BatchExportSummary,
  BmFontDescriptorFormat,
  CharsetSelection,
  CoverageReport,
  ExportFormatKind,
  ExportTarget,
  SaraForgeProject,
} from "../types/project";
import { MIcon } from "../components/MIcon";

interface Step5ExportProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  coverage: CoverageReport | null;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onGoStep: (step: number) => void;
}

const LAST_OUT_DIR_KEY = "saraforge_last_out_dir";

function formatMeta(fmt: ExportFormatKind): {
  label: string;
  icon: string;
  tone: "info" | "ok" | "pink" | "warn";
} {
  switch (fmt) {
    case "ttf":
      return { label: "TTF", icon: "text_fields", tone: "info" };
    case "otf":
      return { label: "OTF", icon: "text_fields", tone: "info" };
    case "bm_font":
      return { label: "BMFont", icon: "grid_view", tone: "ok" };
    case "sdf_atlas":
      return { label: "SDF", icon: "blur_on", tone: "pink" };
    case "msdf_atlas":
      return { label: "MSDF", icon: "blur_on", tone: "pink" };
    case "pua_table_pack":
      return { label: "PUA Pack", icon: "code", tone: "warn" };
  }
}

export function Step5Export({
  project,
  dict,
  locale,
  coverage,
  onChange,
  onNotify,
  onGoStep,
}: Step5ExportProps) {
  const addPopoverId = useId();
  const [outDir, setOutDirState] = useState(() => {
    try {
      return window.localStorage.getItem(LAST_OUT_DIR_KEY) || "";
    } catch {
      return "";
    }
  });
  const setOutDir = (dir: string) => {
    setOutDirState(dir);
    try {
      if (dir) window.localStorage.setItem(LAST_OUT_DIR_KEY, dir);
    } catch {
      // Ignore storage errors
    }
  };
  const [selectedId, setSelectedId] = useState<string>(project.export_targets[0]?.id || "");
  const [atlasPreview, setAtlasPreview] = useState<AtlasPreviewOutput | null>(null);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<BatchExportSummary | null>(null);

  const readySlots = useMemo(() => {
    if (!coverage) return [];
    return coverage.slots.filter(
      (s) =>
        s.status !== "empty" &&
        s.status !== "pua_auto" &&
        s.codepoint !== 0x0020 &&
        s.codepoint !== 0x200b &&
        s.codepoint !== 0x200c &&
        s.codepoint !== 0xfeff
    );
  }, [coverage]);
  const noVisibleGlyphs = coverage !== null && readySlots.length === 0;

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onExportProgress((p) => setProgress(p))
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const selectedTarget =
    project.export_targets.find((t) => t.id === selectedId) || project.export_targets[0] || null;

  const updateTarget = (id: string, patch: Partial<ExportTarget>) => {
    onChange({
      ...project,
      export_targets: project.export_targets.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  };

  const addNewTarget = (format: ExportFormatKind) => {
    const id = `${format}-${Date.now().toString().slice(-4)}`;
    const base = project.export_targets[0] || {
      id,
      label: format.toUpperCase(),
      enabled: true,
      format,
      font_size: 32,
      atlas_size: 1024,
      bmfont_format: "text" as BmFontDescriptorFormat,
      texture_format: "png" as AtlasTextureFormat,
      charset: "thai_eng_plus_pua" as CharsetSelection,
      crisp_pixel: project.creation_mode === "pixel",
      sdf_spread: 6.0,
      effects: {
        stroke_width: 0,
        stroke_color: [0, 0, 0, 255] as [number, number, number, number],
        fill_color: [255, 255, 255, 255] as [number, number, number, number],
        shadow_offset_x: 0,
        shadow_offset_y: 0,
        shadow_blur: 0,
        shadow_color: [0, 0, 0, 200] as [number, number, number, number],
        padding: 2,
        extrude: 1,
      },
    };
    const meta = formatMeta(format);
    const next: ExportTarget = {
      ...base,
      id,
      label:
        format === "ttf" || format === "otf" || format === "pua_table_pack"
          ? meta.label
          : `${meta.label} (${base.font_size}px)`,
      enabled: true,
      format,
    };
    onChange({ ...project, export_targets: [...project.export_targets, next] });
    setSelectedId(id);
    const popEl = document.getElementById(addPopoverId) as HTMLElement & { hidePopover?: () => void };
    popEl?.hidePopover?.();
  };

  const handlePreviewAtlas = async () => {
    if (!selectedTarget) return;
    try {
      const res = await api.previewAtlas(project, selectedTarget);
      setAtlasPreview(res);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleExportAll = async () => {
    let dir = outDir;
    if (!dir) {
      const chosen = await pickExportDirectory();
      if (!chosen) return;
      dir = chosen;
      setOutDir(chosen);
    }
    setExporting(true);
    setSummary(null);
    try {
      const res = await api.exportBatch(project, dir);
      setSummary(res);
      onNotify(
        locale === "th"
          ? `ส่งออกสำเร็จ ${res.files.length} ไฟล์`
          : `Exported ${res.files.length} files.`
      );
    } catch (e) {
      onNotify(String(e), "error");
    } finally {
      setExporting(false);
    }
  };

  const handleOpenOutputFolder = async (dir: string) => {
    try {
      await api.openFolderInExplorer(dir);
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const isAtlasTarget =
    selectedTarget &&
    (selectedTarget.format === "bm_font" ||
      selectedTarget.format === "sdf_atlas" ||
      selectedTarget.format === "msdf_atlas");

  const addFormatOptions: Array<{ fmt: ExportFormatKind; label: string; icon: string }> = [
    { fmt: "ttf", label: locale === "th" ? "ฟอนต์ TrueType (.ttf)" : "TrueType Font (.ttf)", icon: "text_fields" },
    { fmt: "otf", label: locale === "th" ? "ฟอนต์ OpenType (.otf)" : "OpenType Font (.otf)", icon: "text_fields" },
    { fmt: "bm_font", label: locale === "th" ? "BMFont Atlas (.fnt + PNG)" : "BMFont Atlas (.fnt + PNG)", icon: "grid_view" },
    { fmt: "sdf_atlas", label: locale === "th" ? "SDF Atlas (.png + TMP)" : "SDF Atlas (.png + TMP)", icon: "blur_on" },
    { fmt: "msdf_atlas", label: locale === "th" ? "MSDF Atlas (.png + TMP)" : "MSDF Atlas (.png + TMP)", icon: "blur_on" },
    { fmt: "pua_table_pack", label: locale === "th" ? "ตาราง PUA (.json/.csv/C#/JS)" : "PUA Mapping Pack", icon: "code" },
  ];

  return (
    <div className="workspace-container">
      <div className="split-metrics">
        {/* Left: Target Checklist */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <MIcon name="output" size={18} style={{ color: "var(--accent-blue)" }} />
              <strong style={{ fontSize: "13.5px" }}>
                {locale === "th" ? "เป้าหมายการส่งออก (Batch)" : "Export Targets"}
              </strong>
            </span>

            <div>
              <button
                type="button"
                className="btn btn-sm btn-tinted add-target-trigger"
                popoverTarget={addPopoverId}
              >
                <MIcon name="add" size={15} />
                <span>{dict.actions.addTarget}</span>
              </button>
              <div
                id={addPopoverId}
                className="sf-popover-menu"
                {...({ popover: "auto" } as Record<string, string>)}
              >
                {addFormatOptions.map((opt) => (
                  <button
                    key={opt.fmt}
                    type="button"
                    className="btn btn-sm"
                    style={{ justifyContent: "flex-start", boxShadow: "none" }}
                    onClick={() => addNewTarget(opt.fmt)}
                  >
                    <MIcon name={opt.icon} size={15} />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {project.export_targets.map((t) => {
              const meta = formatMeta(t.format);
              const isSelected = selectedTarget?.id === t.id;
              return (
                <div
                  key={t.id}
                  className="panel-subtle"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    cursor: "pointer",
                    backgroundColor: isSelected ? "var(--tint-blue)" : undefined,
                    boxShadow: isSelected ? "0 0 0 1.5px var(--accent-blue)" : "var(--shadow-border)",
                  }}
                  onClick={() => setSelectedId(t.id)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flex: 1, minInlineSize: 0 }}>
                    <input
                      type="checkbox"
                      aria-label={`Enable ${t.label}`}
                      checked={t.enabled}
                      style={{ inlineSize: "15px", blockSize: "15px", margin: 0, cursor: "pointer" }}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateTarget(t.id, { enabled: e.target.checked })}
                    />
                    <span
                      style={{
                        fontWeight: 500,
                        fontSize: "13px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {t.label}
                    </span>
                  </div>

                  <span className="status-pill tnum" data-tone={meta.tone}>
                    <MIcon name={meta.icon} size={13} />
                    <span>{meta.label}</span>
                  </span>
                  {project.export_targets.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-icon btn-ghost-danger"
                      aria-label="Remove target"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChange({
                          ...project,
                          export_targets: project.export_targets.filter((x) => x.id !== t.id),
                        });
                      }}
                    >
                      <MIcon name="delete" size={15} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pre-Export Readiness Check */}
          {noVisibleGlyphs ? (
            <div className="alert-banner" data-tone="danger">
              <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--accent-red)", fontWeight: 600 }}>
                <MIcon name="warning" filled size={16} />
                <span>
                  {locale === "th"
                    ? "ยังไม่มีตัวอักษรในโปรเจกต์ (0 ตัว)"
                    : "No glyphs ready to export (0 glyphs)"}
                </span>
              </div>
              <p style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
                {locale === "th"
                  ? "กรุณานำเข้าหรือวาดตัวอักษรอย่างน้อย 1 ตัวก่อนส่งออก"
                  : "Import or draw at least 1 character before exporting."}
              </p>
              <button type="button" className="btn btn-sm" onClick={() => onGoStep(1)}>
                <MIcon name="arrow_back" size={15} />
                <span>{locale === "th" ? "ไป Step 2 เพื่อสร้างตัวอักษร" : "Go to Step 2"}</span>
              </button>
            </div>
          ) : (
            coverage && (
              <div className="alert-banner" data-tone="ok" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--accent-emerald)", fontWeight: 600 }}>
                  <MIcon name="check_circle" filled size={16} />
                  <span className="tnum">
                    {locale === "th"
                      ? `พร้อมส่งออก: ${readySlots.length} ตัวอักษร${
                          readySlots.length <= 12
                            ? ` (${readySlots.map((s) => s.display_char).join(" ")})`
                            : ""
                        }`
                      : `Ready: ${readySlots.length} glyph${readySlots.length === 1 ? "" : "s"}${
                          readySlots.length <= 12
                            ? ` (${readySlots.map((s) => s.display_char).join(" ")})`
                            : ""
                        }`}
                  </span>
                </span>
              </div>
            )
          )}

          {/* Output Directory & Export Button */}
          <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ display: "flex", gap: "6px" }}>
              <input
                className="input mono"
                aria-label={locale === "th" ? "โฟลเดอร์ปลายทาง" : "Output directory"}
                placeholder={locale === "th" ? "เลือกโฟลเดอร์ปลายทาง…" : "Choose output directory…"}
                value={outDir}
                onChange={(e) => setOutDir(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                aria-label={dict.actions.chooseFolder}
                onClick={async () => {
                  const d = await pickExportDirectory();
                  if (d) setOutDir(d);
                }}
              >
                <MIcon name="folder_open" size={16} />
              </button>
            </div>

            {exporting && progress && (
              <progress max={progress.total || 1} value={progress.done} style={{ width: "100%" }} />
            )}

            <button
              type="button"
              className="btn btn-blue"
              disabled={exporting || noVisibleGlyphs || !project.export_targets.some((t) => t.enabled)}
              onClick={handleExportAll}
            >
              <MIcon name="download" size={17} />
              <span>{exporting ? (locale === "th" ? "กำลังส่งออก…" : "Exporting…") : dict.actions.exportSelected}</span>
            </button>
          </div>
        </section>

        {/* Right: Target Options + Atlas Preview + Export Summary */}
        <section style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {selectedTarget && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                  <MIcon name={formatMeta(selectedTarget.format).icon} size={18} style={{ color: "var(--accent-blue)" }} />
                  <strong style={{ fontSize: "13.5px" }}>{selectedTarget.label}</strong>
                </span>
                {isAtlasTarget && (
                  <button type="button" className="btn btn-sm btn-tinted" onClick={handlePreviewAtlas}>
                    <MIcon name="visibility" size={15} />
                    <span>{dict.actions.previewAtlas}</span>
                  </button>
                )}
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="t-label">
                    {locale === "th" ? "ชื่อเป้าหมาย" : "Label"}
                  </label>
                  <input
                    id="t-label"
                    className="input"
                    value={selectedTarget.label}
                    onChange={(e) => updateTarget(selectedTarget.id, { label: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="t-fmt">
                    {locale === "th" ? "รูปแบบไฟล์" : "Format"}
                  </label>
                  <select
                    id="t-fmt"
                    className="select"
                    value={selectedTarget.format}
                    onChange={(e) =>
                      updateTarget(selectedTarget.id, { format: e.target.value as ExportFormatKind })
                    }
                  >
                    <option value="ttf">
                      {locale === "th" ? "ฟอนต์ TrueType (.ttf)" : "Patched TrueType (.ttf)"}
                    </option>
                    <option value="otf">
                      {locale === "th" ? "ฟอนต์ OpenType (.otf)" : "OpenType (.otf)"}
                    </option>
                    <option value="bm_font">
                      {locale === "th" ? "ภาพ Atlas BMFont (.fnt)" : "BMFont Bitmap Atlas (.fnt)"}
                    </option>
                    <option value="sdf_atlas">
                      {locale === "th" ? "SDF Atlas (.png + TMP JSON)" : "SDF Atlas (.png + TMP JSON)"}
                    </option>
                    <option value="msdf_atlas">
                      {locale === "th" ? "MSDF Atlas (.png + TMP JSON)" : "MSDF Atlas (.png + TMP JSON)"}
                    </option>
                    <option value="pua_table_pack">
                      {locale === "th"
                        ? "ตาราง PUA (.json/.csv/.tbl + C#/JS)"
                        : "PUA Mapping Pack (.json/.csv/.tbl + C#/JS)"}
                    </option>
                  </select>
                </div>
              </div>

              {isAtlasTarget && (
                <>
                  <div className="grid-3">
                    <div className="field">
                      <label className="field-label" htmlFor="t-size">
                        {locale === "th" ? "ขนาดฟอนต์ (px)" : "Font Size (px)"}
                      </label>
                      <input
                        id="t-size"
                        type="number"
                        className="input tnum"
                        min={8}
                        max={128}
                        value={selectedTarget.font_size}
                        onChange={(e) =>
                          updateTarget(selectedTarget.id, { font_size: Number(e.target.value) || 32 })
                        }
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="t-atlas">
                        {locale === "th" ? "ขนาดแผ่น Atlas (px)" : "Atlas Size (px)"}
                      </label>
                      <select
                        id="t-atlas"
                        className="select tnum"
                        value={selectedTarget.atlas_size}
                        onChange={(e) =>
                          updateTarget(selectedTarget.id, { atlas_size: Number(e.target.value) })
                        }
                      >
                        <option value={512}>512 × 512</option>
                        <option value={1024}>1024 × 1024</option>
                        <option value={2048}>2048 × 2048</option>
                        <option value={4096}>4096 × 4096</option>
                      </select>
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="t-tex">
                        {locale === "th" ? "ไฟล์รูปภาพ" : "Texture"}
                      </label>
                      <select
                        id="t-tex"
                        className="select"
                        value={selectedTarget.texture_format}
                        onChange={(e) =>
                          updateTarget(selectedTarget.id, {
                            texture_format: e.target.value as AtlasTextureFormat,
                          })
                        }
                      >
                        <option value="png">PNG</option>
                        <option value="tga">TGA</option>
                        <option value="dds">DDS (RGBA8)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid-3">
                    <div className="field">
                      <label className="field-label" htmlFor="t-charset">
                        {locale === "th" ? "ชุดตัวอักษร" : "Charset"}
                      </label>
                      <select
                        id="t-charset"
                        className="select"
                        value={selectedTarget.charset}
                        onChange={(e) =>
                          updateTarget(selectedTarget.id, {
                            charset: e.target.value as CharsetSelection,
                          })
                        }
                      >
                        <option value="thai_eng_plus_pua">
                          {locale === "th" ? "ไทย + อังกฤษ + PUA" : "Thai + Eng + PUA"}
                        </option>
                        <option value="thai_and_english">
                          {locale === "th" ? "ไทย + อังกฤษ" : "Thai + Eng"}
                        </option>
                        <option value="thai_only">
                          {locale === "th" ? "ไทยเท่านั้น" : "Thai Only"}
                        </option>
                        <option value="english_only">
                          {locale === "th" ? "อังกฤษเท่านั้น" : "English Only"}
                        </option>
                        <option value="project_used_only">
                          {locale === "th" ? "เฉพาะช่องที่มีในโปรเจกต์" : "Project Edited + Thai"}
                        </option>
                      </select>
                    </div>

                    {selectedTarget.format === "bm_font" ? (
                      <div className="field">
                        <label className="field-label" htmlFor="t-bmf">
                          {locale === "th" ? "รูปแบบไฟล์ .fnt" : ".fnt Encoding"}
                        </label>
                        <select
                          id="t-bmf"
                          className="select"
                          value={selectedTarget.bmfont_format}
                          onChange={(e) =>
                            updateTarget(selectedTarget.id, {
                              bmfont_format: e.target.value as BmFontDescriptorFormat,
                            })
                          }
                        >
                          <option value="text">BMFont Text</option>
                          <option value="xml">BMFont XML</option>
                          <option value="binary">BMFont Binary (BMF v3)</option>
                        </select>
                      </div>
                    ) : (
                      <div className="field">
                        <label className="field-label" htmlFor="t-spread">
                          {locale === "th" ? "ระยะกระจาย SDF (px)" : "SDF Spread (px)"}
                        </label>
                        <input
                          id="t-spread"
                          type="number"
                          className="input tnum"
                          min={2}
                          max={24}
                          value={selectedTarget.sdf_spread}
                          onChange={(e) =>
                            updateTarget(selectedTarget.id, { sdf_spread: Number(e.target.value) || 6 })
                          }
                        />
                      </div>
                    )}

                    <label className="check-row" style={{ alignSelf: "end", paddingBottom: "6px" }}>
                      <input
                        type="checkbox"
                        checked={selectedTarget.crisp_pixel}
                        onChange={(e) =>
                          updateTarget(selectedTarget.id, { crisp_pixel: e.target.checked })
                        }
                      />
                      <span>{locale === "th" ? "คมแบบ Pixel" : "Crisp Pixel"}</span>
                    </label>
                  </div>

                  {selectedTarget.format === "bm_font" && (
                    <div className="panel-subtle grid-3">
                      <div className="field">
                        <label className="field-label" htmlFor="fx-stroke">
                          {locale === "th" ? "ความหนาขอบเส้น (px)" : "Stroke Width (px)"}
                        </label>
                        <input
                          id="fx-stroke"
                          type="number"
                          className="input tnum"
                          min={0}
                          max={12}
                          step={0.5}
                          value={selectedTarget.effects.stroke_width}
                          onChange={(e) =>
                            updateTarget(selectedTarget.id, {
                              effects: {
                                ...selectedTarget.effects,
                                stroke_width: Number(e.target.value) || 0,
                              },
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="fx-shx">
                          {locale === "th" ? "ระยะเงา X / Y" : "Shadow Offset X / Y"}
                        </label>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <div className="input-prefix-wrap">
                            <span className="input-prefix-tag">X</span>
                            <input
                              id="fx-shx"
                              type="number"
                              className="input tnum"
                              value={selectedTarget.effects.shadow_offset_x}
                              onChange={(e) =>
                                updateTarget(selectedTarget.id, {
                                  effects: {
                                    ...selectedTarget.effects,
                                    shadow_offset_x: Number(e.target.value) || 0,
                                  },
                                })
                              }
                            />
                          </div>
                          <div className="input-prefix-wrap">
                            <span className="input-prefix-tag">Y</span>
                            <input
                              aria-label="Shadow Offset Y"
                              type="number"
                              className="input tnum"
                              value={selectedTarget.effects.shadow_offset_y}
                              onChange={(e) =>
                                updateTarget(selectedTarget.id, {
                                  effects: {
                                    ...selectedTarget.effects,
                                    shadow_offset_y: Number(e.target.value) || 0,
                                  },
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="fx-ext">
                          {locale === "th" ? "ระยะขอบ Padding / Extrude" : "Padding / Extrude"}
                        </label>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <div className="input-prefix-wrap">
                            <span className="input-prefix-tag">Pad</span>
                            <input
                              id="fx-ext"
                              type="number"
                              className="input tnum"
                              min={0}
                              max={16}
                              value={selectedTarget.effects.padding}
                              onChange={(e) =>
                                updateTarget(selectedTarget.id, {
                                  effects: {
                                    ...selectedTarget.effects,
                                    padding: Number(e.target.value) || 0,
                                  },
                                })
                              }
                            />
                          </div>
                          <div className="input-prefix-wrap">
                            <span className="input-prefix-tag">Ext</span>
                            <input
                              aria-label="Edge Extrude"
                              type="number"
                              className="input tnum"
                              min={0}
                              max={8}
                              value={selectedTarget.effects.extrude}
                              onChange={(e) =>
                                updateTarget(selectedTarget.id, {
                                  effects: {
                                    ...selectedTarget.effects,
                                    extrude: Number(e.target.value) || 0,
                                  },
                                })
                              }
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {atlasPreview && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "13px" }}>
                  {locale === "th" ? "พรีวิวแผ่น Atlas" : "Atlas Preview"} ({atlasPreview.page_width}×
                  {atlasPreview.page_height} · {atlasPreview.glyph_count} glyphs ·{" "}
                  {atlasPreview.page_count} {locale === "th" ? "หน้า" : atlasPreview.page_count > 1 ? "pages" : "page"})
                </strong>
              </div>
              <div className="preview-stage" data-backdrop="checker" style={{ maxBlockSize: "340px", overflowY: "auto" }}>
                {atlasPreview.pages_base64[0] && (
                  <img
                    src={`data:image/png;base64,${atlasPreview.pages_base64[0]}`}
                    alt="Packed font atlas page 0"
                    style={{ maxInlineSize: "100%", blockSize: "auto" }}
                  />
                )}
              </div>
            </div>
          )}

          {summary && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <strong style={{ fontSize: "13px" }}>
                  {locale === "th"
                    ? `ส่งออกสำเร็จ (${summary.files.length} ไฟล์ · ${
                        summary.visible_glyph_count ?? summary.glyph_count
                      } ตัวอักษร)`
                    : `Export Complete (${summary.files.length} files · ${
                        summary.visible_glyph_count ?? summary.glyph_count
                      } glyphs)`}
                </strong>
                <button
                  type="button"
                  className="btn btn-blue btn-sm"
                  onClick={() => {
                    void handleOpenOutputFolder(summary.output_dir);
                  }}
                >
                  <MIcon name="folder_open" size={15} />
                  <span>{locale === "th" ? "เปิดโฟลเดอร์ที่ส่งออก" : "Open Output Folder"}</span>
                </button>
              </div>
              <ul style={{ paddingInlineStart: "18px", fontSize: "12px", display: "flex", flexDirection: "column", gap: "4px" }}>
                {summary.files.map((f) => (
                  <li key={f.path} className="mono">
                    {f.path} ({(f.bytes / 1024).toFixed(1)} KB)
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
