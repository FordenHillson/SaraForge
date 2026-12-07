export type CreationMode = "hybrid" | "pixel" | "vector";
export type SafeZoneMode = "none" | "expand_metrics" | "compress_marks";
export type EnginePreset =
  | "custom"
  | "unity_tmp"
  | "godot4"
  | "rpg_maker_ren_py"
  | "bm_font_classic"
  | "unreal_engine";

export interface FontSourceRef {
  path: string;
  face_index: number;
  family_name: string;
}

export interface FontSources {
  base_font: FontSourceRef | null;
  thai_font: FontSourceRef | null;
  fallback_font: FontSourceRef | null;
}

export interface PixelGridConfig {
  width: number;
  height: number;
  baseline_row: number;
  consonant_top_row: number;
  upper_vowel_row: number;
  tone_row: number;
  descender_row: number;
}

export interface MetricConfig {
  thai_scale: number;
  thai_baseline_offset: number;
  thai_advance_scale: number;
  ascender: number;
  descender: number;
  line_gap: number;
  safe_zone_mode: SafeZoneMode;
}

export interface ThaiFixConfig {
  enable_opentype_gpos: boolean;
  enable_opentype_gsub: boolean;
  enable_pua: boolean;
  pua_base: number;
  tall_shift_dx: number;
  upper_mark_dy: number;
  tone_low_dy: number;
  tone_high_dy: number;
  lower_mark_dy: number;
  include_lo_chula_tall: boolean;
  custom_pua_offsets: Record<number, [number, number]>;
}

export interface PathPoint {
  x: number;
  y: number;
  on_curve: boolean;
}

export interface GlyphContour {
  points: PathPoint[];
}

export interface GlyphAnchor {
  name: string;
  x: number;
  y: number;
}

export type GlyphOrigin =
  | "imported"
  | "pixel_drawn"
  | "vector_drawn"
  | "svg_imported"
  | "traced_png"
  | "pua_generated";

export interface PixelBitmap {
  width: number;
  height: number;
  cells: boolean[];
}

export interface EditableGlyph {
  codepoint: number;
  advance_width: number;
  lsb: number;
  pixel_bitmap: PixelBitmap | null;
  contours: GlyphContour[];
  anchors: GlyphAnchor[];
  origin: GlyphOrigin;
}

export type ExportFormatKind =
  | "ttf"
  | "otf"
  | "bm_font"
  | "sdf_atlas"
  | "msdf_atlas"
  | "pua_table_pack";

export type BmFontDescriptorFormat = "text" | "xml" | "binary";
export type AtlasTextureFormat = "png" | "tga" | "dds";
export type CharsetSelection =
  | "thai_and_english"
  | "thai_only"
  | "english_only"
  | "thai_eng_plus_pua"
  | "project_used_only";

export interface AtlasEffectConfig {
  stroke_width: number;
  stroke_color: [number, number, number, number];
  fill_color: [number, number, number, number];
  shadow_offset_x: number;
  shadow_offset_y: number;
  shadow_blur: number;
  shadow_color: [number, number, number, number];
  padding: number;
  extrude: number;
}

export interface ExportTarget {
  id: string;
  label: string;
  enabled: boolean;
  format: ExportFormatKind;
  font_size: number;
  atlas_size: number;
  bmfont_format: BmFontDescriptorFormat;
  texture_format: AtlasTextureFormat;
  charset: CharsetSelection;
  crisp_pixel: boolean;
  sdf_spread: number;
  effects: AtlasEffectConfig;
}

export interface SaraForgeProject {
  schema_version: number;
  name: string;
  family_name: string;
  style_name: string;
  creation_mode: CreationMode;
  preset: EnginePreset;
  units_per_em: number;
  pixel_grid: PixelGridConfig;
  sources: FontSources;
  metrics: MetricConfig;
  thai_fix: ThaiFixConfig;
  glyph_overrides: Record<number, EditableGlyph>;
  custom_codepoints: number[];
  export_targets: ExportTarget[];
}

export interface FontFaceSummary {
  path: string;
  face_index: number;
  face_count: number;
  family_name: string;
  style_name: string;
  units_per_em: number;
  ascender: number;
  descender: number;
  line_gap: number;
  glyph_count: number;
  has_thai: boolean;
  has_latin: boolean;
  has_gpos: boolean;
  has_gsub: boolean;
  is_cff: boolean;
  thai_glyph_count: number;
  missing_thai_codepoints: number[];
  has_zero_width_space: boolean;
}

export interface SystemFontItem {
  path: string;
  face_index: number;
  family_name: string;
  style_name: string;
  has_thai: boolean;
  has_latin: boolean;
}

export type SlotCategory =
  | "thai_consonants"
  | "thai_vowels_tones"
  | "thai_digits"
  | "thai_pua"
  | "latin_upper"
  | "latin_lower"
  | "digits"
  | "symbols"
  | "zero_width"
  | "custom";

export type SlotStatus =
  | "empty"
  | "from_base_font"
  | "from_thai_font"
  | "from_fallback_font"
  | "user_edited"
  | "pua_auto";

export type ThaiGlyphRole =
  | "consonant_normal"
  | "consonant_tall"
  | "consonant_removable_tail"
  | "consonant_deep_descender"
  | "upper_vowel"
  | "lower_vowel"
  | "tone_mark"
  | "nikhahit_or_sign"
  | "sara_am"
  | "leading_vowel"
  | "following_vowel"
  | "thai_digit"
  | "thai_punctuation"
  | "pua_adjusted"
  | "non_thai";

export interface CharacterSlotInfo {
  codepoint: number;
  codepoint_hex: string;
  display_char: string;
  label_th: string;
  label_en: string;
  category: SlotCategory;
  thai_role: ThaiGlyphRole;
  status: SlotStatus;
  is_combining: boolean;
}

export interface CategoryHealth {
  category: SlotCategory;
  total: number;
  covered: number;
  missing_codepoints: number[];
}

export interface CoverageReport {
  thai_consonants: CategoryHealth;
  thai_vowels_tones: CategoryHealth;
  thai_digits: CategoryHealth;
  thai_pua: CategoryHealth;
  latin_upper: CategoryHealth;
  latin_lower: CategoryHealth;
  digits: CategoryHealth;
  symbols: CategoryHealth;
  zero_width: CategoryHealth;
  total_ready: number;
  total_slots: number;
  has_zero_width_space: boolean;
  slots: CharacterSlotInfo[];
}

export interface GlyphEditPayload {
  glyph: EditableGlyph;
  ghost_glyph: EditableGlyph | null;
  anchor_preview_glyphs?: Record<number, EditableGlyph>;
}

export interface TraceOptions {
  pixel_mode: boolean;
  threshold: number;
  smoothness: number;
  scale: number;
  offset_x: number;
  offset_y: number;
}

export type TemplateSheetGroup =
  | "thai_consonants"
  | "thai_vowels_tones"
  | "thai_pua"
  | "english_and_digits";

export interface MetricMatchSuggestion {
  thai_scale: number;
  thai_baseline_offset: number;
  thai_advance_scale: number;
  latin_cap_height: number;
  thai_consonant_height: number;
}

export interface SafeZoneReport {
  ascender: number;
  descender: number;
  worst_top_y: number;
  worst_bottom_y: number;
  top_clip_units: number;
  bottom_clip_units: number;
  is_clipped: boolean;
  recommended_ascender: number;
  recommended_descender: number;
}

export type PreviewRenderMode = "open_type_shaped" | "raw_unshaped" | "pua_shifted";

export interface PreviewRenderResult {
  image_base64: string;
  width: number;
  height: number;
  baseline_y: number;
  ascender_y: number;
  descender_y: number;
  actual_min_y: number;
  actual_max_y: number;
  is_clipped: boolean;
  pua_preview_text: string;
}

export interface AtlasPreviewOutput {
  page_count: number;
  page_width: number;
  page_height: number;
  glyph_count: number;
  pages_base64: string[];
}

export interface ExportedFileEntry {
  target_id: string;
  path: string;
  bytes: number;
}

export interface BatchExportSummary {
  output_dir: string;
  glyph_count: number;
  visible_glyph_count?: number;
  files: ExportedFileEntry[];
}

export type BridgeFormat = "svg" | "png512" | "png_pixel";

export interface BridgeWatchStatus {
  active: boolean;
  kind: string;
  format: BridgeFormat;
  path: string;
  codepoint: number | null;
}

export interface BridgeFileChangedEvent {
  codepoint: number;
  path: string;
  format: BridgeFormat;
}
