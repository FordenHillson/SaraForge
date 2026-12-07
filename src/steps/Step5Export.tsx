import { useEffect, useState } from "react";
import { Download, Eye, FolderOpen, Plus, Trash2 } from "lucide-react";
import { api, pickExportDirectory } from "../lib/tauriApi";
import type { Dict, Locale } from "../i18n/useI18n";
import type {
  AtlasPreviewOutput,
  AtlasTextureFormat,
  BatchExportSummary,
  BmFontDescriptorFormat,
  CharsetSelection,
  ExportFormatKind,
  ExportTarget,
  SaraForgeProject,
} from "../types/project";

interface Step5ExportProps {
  project: SaraForgeProject;
  dict: Dict;
  locale: Locale;
  onChange: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}

export function Step5Export({
  project,
  dict,
  locale,
  onChange,
  onNotify,
}: Step5ExportProps) {
  const [outDir, setOutDir] = useState("");
  const [selectedId, setSelectedId] = useState<string>(project.export_targets[0]?.id || "");
  const [atlasPreview, setAtlasPreview] = useState<AtlasPreviewOutput | null>(null);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [summary, setSummary] = useState<BatchExportSummary | null>(null);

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
    const next: ExportTarget = {
      ...base,
      id,
      label: `${format.toUpperCase()} (${base.font_size}px)`,
      enabled: true,
      format,
    };
    onChange({ ...project, export_targets: [...project.export_targets, next] });
    setSelectedId(id);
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

  const isAtlasTarget =
    selectedTarget &&
    (selectedTarget.format === "bm_font" ||
      selectedTarget.format === "sdf_atlas" ||
      selectedTarget.format === "msdf_atlas");

  return (
    <div className="workspace-container">
      <div className="split-metrics">
        {/* Left: Target Checklist */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
            <strong style={{ fontSize: "13.5px" }}>
              {locale === "th" ? "เป้าหมายการส่งออก (Batch)" : "Export Targets"}
            </strong>
            <div style={{ display: "flex", gap: "4px" }}>
              <button type="button" className="btn btn-sm" onClick={() => addNewTarget("bm_font")}>
                <Plus size={12} aria-hidden="true" /> BMFont
              </button>
              <button type="button" className="btn btn-sm" onClick={() => addNewTarget("msdf_atlas")}>
                <Plus size={12} aria-hidden="true" /> MSDF
              </button>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {project.export_targets.map((t) => (
              <div
                key={t.id}
                className="panel-subtle"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  cursor: "pointer",
                  boxShadow:
                    selectedTarget?.id === t.id ? "0 0 0 2px var(--accent-blue)" : "var(--shadow-border)",
                }}
                onClick={() => setSelectedId(t.id)}
              >
                <label className="check-row" style={{ flex: 1 }} onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={t.enabled}
                    onChange={(e) => updateTarget(t.id, { enabled: e.target.checked })}
                  />
                  <span style={{ fontWeight: 500 }}>{t.label}</span>
                </label>

                <span className="status-pill tnum">{t.format}</span>
                {project.export_targets.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    aria-label="Remove target"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange({
                        ...project,
                        export_targets: project.export_targets.filter((x) => x.id !== t.id),
                      });
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Output Directory & Export Button */}
          <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ display: "flex", gap: "6px" }}>
              <input
                className="input mono"
                aria-label="Output directory"
                placeholder={locale === "th" ? "เลือกโฟลเดอร์ปลายทาง…" : "Choose output directory…"}
                value={outDir}
                onChange={(e) => setOutDir(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const d = await pickExportDirectory();
                  if (d) setOutDir(d);
                }}
              >
                <FolderOpen size={13} aria-hidden="true" />
              </button>
            </div>

            {exporting && progress && (
              <progress max={progress.total || 1} value={progress.done} style={{ width: "100%" }} />
            )}

            <button
              type="button"
              className="btn btn-blue"
              disabled={exporting || !project.export_targets.some((t) => t.enabled)}
              onClick={handleExportAll}
            >
              <Download size={14} aria-hidden="true" />
              <span>{exporting ? (locale === "th" ? "กำลังส่งออก…" : "Exporting…") : dict.actions.exportSelected}</span>
            </button>
          </div>
        </section>

        {/* Right: Target Options + Atlas Preview + Export Summary */}
        <section style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {selectedTarget && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                <strong style={{ fontSize: "13.5px" }}>{selectedTarget.label}</strong>
                {isAtlasTarget && (
                  <button type="button" className="btn btn-sm" onClick={handlePreviewAtlas}>
                    <Eye size={13} aria-hidden="true" />
                    <span>{dict.actions.previewAtlas}</span>
                  </button>
                )}
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="t-label">Label</label>
                  <input
                    id="t-label"
                    className="input"
                    value={selectedTarget.label}
                    onChange={(e) => updateTarget(selectedTarget.id, { label: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="t-fmt">Format</label>
                  <select
                    id="t-fmt"
                    className="select"
                    value={selectedTarget.format}
                    onChange={(e) =>
                      updateTarget(selectedTarget.id, { format: e.target.value as ExportFormatKind })
                    }
                  >
                    <option value="ttf">Patched TrueType (.ttf)</option>
                    <option value="otf">OpenType (.otf)</option>
                    <option value="bm_font">BMFont Bitmap Atlas (.fnt)</option>
                    <option value="sdf_atlas">SDF Atlas (.png + TMP JSON)</option>
                    <option value="msdf_atlas">MSDF Atlas (.png + TMP JSON)</option>
                    <option value="pua_table_pack">PUA Mapping Pack (.json/.csv/.tbl + C#/JS)</option>
                  </select>
                </div>
              </div>

              {isAtlasTarget && (
                <>
                  <div className="grid-3">
                    <div className="field">
                      <label className="field-label" htmlFor="t-size">Font Size (px)</label>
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
                      <label className="field-label" htmlFor="t-atlas">Atlas Size (px)</label>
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
                      <label className="field-label" htmlFor="t-tex">Texture</label>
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
                      <label className="field-label" htmlFor="t-charset">Charset</label>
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
                        <option value="thai_eng_plus_pua">Thai + Eng + PUA</option>
                        <option value="thai_and_english">Thai + Eng</option>
                        <option value="thai_only">Thai Only</option>
                        <option value="english_only">English Only</option>
                        <option value="project_used_only">Project Edited + Thai</option>
                      </select>
                    </div>

                    {selectedTarget.format === "bm_font" ? (
                      <div className="field">
                        <label className="field-label" htmlFor="t-bmf">.fnt Encoding</label>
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
                        <label className="field-label" htmlFor="t-spread">SDF Spread (px)</label>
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
                        <label className="field-label" htmlFor="fx-stroke">Stroke Width (px)</label>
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
                        <label className="field-label" htmlFor="fx-shx">Shadow Offset X / Y</label>
                        <div style={{ display: "flex", gap: "6px" }}>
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
                      <div className="field">
                        <label className="field-label" htmlFor="fx-ext">Padding / Extrude</label>
                        <div style={{ display: "flex", gap: "6px" }}>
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
                  )}
                </>
              )}
            </div>
          )}

          {atlasPreview && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "13px" }}>
                  Atlas Preview ({atlasPreview.page_width}×{atlasPreview.page_height} · {atlasPreview.glyph_count} glyphs ·{" "}
                  {atlasPreview.page_count} page{atlasPreview.page_count > 1 ? "s" : ""})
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
              <strong style={{ fontSize: "13px" }}>
                {locale === "th"
                  ? `ส่งออกสำเร็จ (${summary.files.length} ไฟล์, ${summary.glyph_count} glyphs)`
                  : `Export Complete (${summary.files.length} files, ${summary.glyph_count} glyphs)`}
              </strong>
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
