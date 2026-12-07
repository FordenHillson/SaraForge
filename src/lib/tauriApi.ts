import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AtlasPreviewOutput,
  BatchExportSummary,
  CoverageReport,
  CreationMode,
  EditableGlyph,
  EnginePreset,
  ExportTarget,
  FontFaceSummary,
  GlyphEditPayload,
  MetricMatchSuggestion,
  PreviewRenderMode,
  PreviewRenderResult,
  SafeZoneMode,
  SafeZoneReport,
  SaraForgeProject,
  SystemFontItem,
  TemplateSheetGroup,
} from "../types/project";

export const api = {
  listSystemFonts: () => invoke<SystemFontItem[]>("list_system_fonts"),

  inspectFont: (path: string, faceIndex = 0) =>
    invoke<FontFaceSummary>("inspect_font", { path, faceIndex }),

  listTtcFaces: (path: string) =>
    invoke<FontFaceSummary[]>("list_ttc_faces_cmd", { path }),

  createBlankProject: (mode: CreationMode, familyName: string) =>
    invoke<SaraForgeProject>("create_blank_project", { mode, familyName }),

  applyEnginePreset: (project: SaraForgeProject, preset: EnginePreset) =>
    invoke<SaraForgeProject>("apply_engine_preset", { project, preset }),

  loadProject: (path: string) => invoke<SaraForgeProject>("load_project", { path }),

  saveProject: (project: SaraForgeProject, path: string) =>
    invoke<void>("save_project", { project, path }),

  getCoverageAndSlots: (project: SaraForgeProject) =>
    invoke<CoverageReport>("get_coverage_and_slots", { project }),

  getGlyphForEdit: (
    project: SaraForgeProject,
    codepoint: number,
    ghostFontPath: string | null = null
  ) => invoke<GlyphEditPayload>("get_glyph_for_edit", { project, codepoint, ghostFontPath }),

  saveGlyphEdit: (project: SaraForgeProject, glyph: EditableGlyph) =>
    invoke<SaraForgeProject>("save_glyph_edit", { project, glyph }),

  importSvgGlyph: (project: SaraForgeProject, codepoint: number, svgContent: string) =>
    invoke<EditableGlyph>("import_svg_glyph", { project, codepoint, svgContent }),

  tracePngGlyph: (
    project: SaraForgeProject,
    codepoint: number,
    pngPath: string,
    pixelMode: boolean,
    threshold: number,
    smoothness: number
  ) =>
    invoke<EditableGlyph>("trace_png_glyph", {
      project,
      codepoint,
      pngPath,
      pixelMode,
      threshold,
      smoothness,
    }),

  cloneStripTail: (glyph: EditableGlyph) =>
    invoke<EditableGlyph>("clone_strip_tail_cmd", { glyph }),

  syncPuaSlots: (project: SaraForgeProject) =>
    invoke<SaraForgeProject>("sync_pua_slots_cmd", { project }),

  exportTemplateSheet: (
    project: SaraForgeProject,
    group: TemplateSheetGroup,
    format: "png" | "svg",
    outPath: string
  ) => invoke<string>("export_template_sheet_cmd", { project, group, format, outPath }),

  importTemplateSheet: (
    project: SaraForgeProject,
    group: TemplateSheetGroup,
    pngPath: string,
    threshold: number,
    smoothness: number
  ) =>
    invoke<[SaraForgeProject, number]>("import_template_sheet_cmd", {
      project,
      group,
      pngPath,
      threshold,
      smoothness,
    }),

  autoMatchMetrics: (project: SaraForgeProject) =>
    invoke<MetricMatchSuggestion>("auto_match_metrics_cmd", { project }),

  analyzeSafeZone: (project: SaraForgeProject) =>
    invoke<SafeZoneReport>("analyze_safe_zone_cmd", { project }),

  applySafeZone: (project: SaraForgeProject, mode: SafeZoneMode) =>
    invoke<SaraForgeProject>("apply_safe_zone_cmd", { project, mode }),

  renderPreview: (
    project: SaraForgeProject,
    text: string,
    fontSize: number,
    mode: PreviewRenderMode,
    textColor: [number, number, number, number]
  ) =>
    invoke<PreviewRenderResult>("render_preview_cmd", {
      project,
      text,
      fontSize,
      mode,
      textColor,
    }),

  renderComboStrip: (project: SaraForgeProject, codepoint: number) =>
    invoke<PreviewRenderResult>("render_combo_strip_cmd", { project, codepoint }),

  convertThaiPua: (project: SaraForgeProject, text: string) =>
    invoke<string>("convert_thai_pua_cmd", { project, text }),

  previewAtlas: (project: SaraForgeProject, target: ExportTarget) =>
    invoke<AtlasPreviewOutput>("preview_atlas_cmd", { project, target }),

  exportBatch: (project: SaraForgeProject, outDir: string) =>
    invoke<BatchExportSummary>("export_batch_cmd", { project, outDir }),

  onExportProgress: (
    cb: (payload: { label: string; done: number; total: number }) => void
  ): Promise<UnlistenFn> =>
    listen<{ label: string; done: number; total: number }>("export-progress", (e) =>
      cb(e.payload)
    ),
};

export async function pickFontFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "Fonts", extensions: ["ttf", "otf", "ttc"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "PNG Image", extensions: ["png"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickSvgFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "SVG Vector", extensions: ["svg"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickProjectOpen(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "SaraForge Project", extensions: ["json", "gfont.json"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickProjectSave(defaultName: string): Promise<string | null> {
  return save({
    defaultPath: `${defaultName}.gfont.json`,
    filters: [{ name: "SaraForge Project", extensions: ["json"] }],
  });
}

export async function pickSaveFile(defaultPath: string, ext: string): Promise<string | null> {
  return save({
    defaultPath,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
}

export async function pickExportDirectory(): Promise<string | null> {
  const res = await open({
    directory: true,
    multiple: false,
  });
  return typeof res === "string" ? res : null;
}
