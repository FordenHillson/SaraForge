import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AtlasPreviewOutput,
  BatchExportSummary,
  BridgeFileChangedEvent,
  BridgeFormat,
  BridgeWatchStatus,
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
  TraceOptions,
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
    ghostFontPath: string | null = null,
    ghostFaceIndex: number | null = 0
  ) =>
    invoke<GlyphEditPayload>("get_glyph_for_edit", {
      project,
      codepoint,
      ghostFontPath,
      ghostFaceIndex,
    }),

  saveGlyphEdit: (
    project: SaraForgeProject,
    glyph: EditableGlyph,
    autoFitWidth = false
  ) => invoke<SaraForgeProject>("save_glyph_edit", { project, glyph, autoFitWidth }),

  autoFitGlyphWidth: (project: SaraForgeProject, glyph: EditableGlyph) =>
    invoke<EditableGlyph>("auto_fit_glyph_width_cmd", { project, glyph }),

  importSvgGlyphOptions: (
    project: SaraForgeProject,
    codepoint: number,
    svgContent: string,
    scale: number,
    offsetX: number,
    offsetY: number
  ) =>
    invoke<EditableGlyph>("import_svg_glyph_options_cmd", {
      project,
      codepoint,
      svgContent,
      scale,
      offsetX,
      offsetY,
    }),

  traceImageGlyph: (
    project: SaraForgeProject,
    codepoint: number,
    opts: TraceOptions,
    imagePath: string | null,
    imageBase64: string | null = null
  ) =>
    invoke<EditableGlyph>("trace_image_glyph_cmd", {
      project,
      codepoint,
      imagePath,
      imageBase64,
      opts,
    }),

  importBulkFolder: (project: SaraForgeProject, dirPath: string, opts: TraceOptions) =>
    invoke<[SaraForgeProject, number, string[]]>("import_bulk_folder_cmd", {
      project,
      dirPath,
      opts,
    }),

  copySingleGlyphFromFont: (
    project: SaraForgeProject,
    codepoint: number,
    fontPath: string,
    faceIndex = 0
  ) =>
    invoke<EditableGlyph>("copy_single_glyph_from_font_cmd", {
      project,
      codepoint,
      fontPath,
      faceIndex,
    }),

  cloneStripTail: (glyph: EditableGlyph) =>
    invoke<EditableGlyph>("clone_strip_tail_cmd", { glyph }),

  syncPuaSlots: (project: SaraForgeProject) =>
    invoke<SaraForgeProject>("sync_pua_slots_cmd", { project }),

  exportTemplateSheet: (
    project: SaraForgeProject,
    group: TemplateSheetGroup,
    format: "png" | "svg",
    outPath: string,
    showGhostGlyph = true
  ) =>
    invoke<string>("export_template_sheet_cmd", {
      project,
      group,
      format,
      outPath,
      showGhostGlyph,
    }),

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

  renderComboStrip: (
    project: SaraForgeProject,
    codepoint: number,
    draftGlyph: EditableGlyph | null = null
  ) => invoke<PreviewRenderResult>("render_combo_strip_cmd", { project, codepoint, draftGlyph }),

  convertThaiPua: (project: SaraForgeProject, text: string) =>
    invoke<string>("convert_thai_pua_cmd", { project, text }),

  previewAtlas: (project: SaraForgeProject, target: ExportTarget) =>
    invoke<AtlasPreviewOutput>("preview_atlas_cmd", { project, target }),

  exportBatch: (project: SaraForgeProject, outDir: string) =>
    invoke<BatchExportSummary>("export_batch_cmd", { project, outDir }),

  openFolderInExplorer: (path: string) =>
    invoke<void>("open_folder_in_explorer", { path }),

  readImageDataUrl: (path: string) =>
    invoke<string>("read_image_data_url_cmd", { path }),

  exportAndOpenBridgeGlyph: (
    project: SaraForgeProject,
    codepoint: number,
    format: BridgeFormat,
    customExe: string | null = null,
    outDir: string | null = null,
    ghost?: {
      ghostFontPath?: string | null;
      ghostFaceIndex?: number | null;
      showGhost?: boolean;
      ghostScale?: number;
      ghostOffsetX?: number;
      ghostOffsetY?: number;
    }
  ) =>
    invoke<BridgeWatchStatus>("export_and_open_bridge_glyph_cmd", {
      project,
      codepoint,
      format,
      customExe,
      outDir,
      ghostFontPath: ghost?.ghostFontPath ?? null,
      ghostFaceIndex: ghost?.ghostFaceIndex ?? 0,
      showGhost: ghost?.showGhost ?? true,
      ghostScale: ghost?.ghostScale ?? 1.0,
      ghostOffsetX: ghost?.ghostOffsetX ?? 0.0,
      ghostOffsetY: ghost?.ghostOffsetY ?? 0.0,
    }),

  exportAndWatchBridgeFolder: (
    project: SaraForgeProject,
    dirPath: string,
    format: BridgeFormat,
    codepoints: number[] = [],
    ghost?: {
      ghostFontPath?: string | null;
      ghostFaceIndex?: number | null;
      showGhost?: boolean;
      ghostScale?: number;
      ghostOffsetX?: number;
      ghostOffsetY?: number;
    }
  ) =>
    invoke<BridgeWatchStatus>("export_and_watch_bridge_folder_cmd", {
      project,
      dirPath,
      format,
      codepoints,
      ghostFontPath: ghost?.ghostFontPath ?? null,
      ghostFaceIndex: ghost?.ghostFaceIndex ?? 0,
      showGhost: ghost?.showGhost ?? true,
      ghostScale: ghost?.ghostScale ?? 1.0,
      ghostOffsetX: ghost?.ghostOffsetX ?? 0.0,
      ghostOffsetY: ghost?.ghostOffsetY ?? 0.0,
    }),

  reloadBridgeFile: (
    project: SaraForgeProject,
    codepoint: number,
    filePath: string,
    format: BridgeFormat
  ) =>
    invoke<EditableGlyph>("reload_bridge_file_cmd", {
      project,
      codepoint,
      filePath,
      format,
    }),

  stopBridgeWatch: () => invoke<void>("stop_bridge_watch_cmd"),

  getBridgeStatus: () => invoke<BridgeWatchStatus>("get_bridge_status_cmd"),

  onBridgeFileChanged: (
    cb: (payload: BridgeFileChangedEvent) => void
  ): Promise<UnlistenFn> =>
    listen<BridgeFileChangedEvent>("bridge-file-changed", (e) => cb(e.payload)),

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

export async function pickGlyphImageOrSvg(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [
      { name: "Images & SVG", extensions: ["png", "jpg", "jpeg", "webp", "svg"] },
      { name: "PNG Image", extensions: ["png"] },
      { name: "SVG Vector", extensions: ["svg"] },
    ],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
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

export async function pickExecutableFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [{ name: "Executable / App", extensions: ["exe", "bat", "cmd", "lnk"] }],
  });
  return typeof res === "string" ? res : null;
}
