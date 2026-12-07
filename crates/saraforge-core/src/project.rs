use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use crate::error::{Result, SaraForgeError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreationMode {
    Hybrid,
    Pixel,
    Vector,
}

impl Default for CreationMode {
    fn default() -> Self {
        Self::Hybrid
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SafeZoneMode {
    None,
    ExpandMetrics,
    CompressMarks,
}

impl Default for SafeZoneMode {
    fn default() -> Self {
        Self::ExpandMetrics
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnginePreset {
    Custom,
    UnityTmp,
    Godot4,
    RpgMakerRenPy,
    BmFontClassic,
    UnrealEngine,
}

impl Default for EnginePreset {
    fn default() -> Self {
        Self::UnityTmp
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontSourceRef {
    pub path: String,
    #[serde(default)]
    pub face_index: u32,
    #[serde(default)]
    pub family_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FontSources {
    pub base_font: Option<FontSourceRef>,
    pub thai_font: Option<FontSourceRef>,
    pub fallback_font: Option<FontSourceRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PixelGridConfig {
    pub width: u32,
    pub height: u32,
    /// Row index (from top, 0-based) representing the baseline (rows above baseline are y >= 0)
    pub baseline_row: u32,
    /// Row index (from top) representing Thai consonant cap height (e.g. ก)
    pub consonant_top_row: u32,
    /// Row index (from top) representing upper vowel height (ิ ี ึ ื)
    pub upper_vowel_row: u32,
    /// Row index (from top) representing tone mark height (่ ้ ๊ ๋)
    pub tone_row: u32,
    /// Row index (from top) representing lower vowel bottom (ุ ู)
    pub descender_row: u32,
}

impl Default for PixelGridConfig {
    fn default() -> Self {
        Self {
            width: 16,
            height: 24,
            baseline_row: 18,
            consonant_top_row: 9,
            upper_vowel_row: 5,
            tone_row: 2,
            descender_row: 22,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetricConfig {
    pub thai_scale: f64,
    pub thai_baseline_offset: i16,
    pub thai_advance_scale: f64,
    pub ascender: i16,
    pub descender: i16,
    pub line_gap: i16,
    #[serde(default)]
    pub safe_zone_mode: SafeZoneMode,
}

impl Default for MetricConfig {
    fn default() -> Self {
        Self {
            thai_scale: 1.0,
            thai_baseline_offset: 0,
            thai_advance_scale: 1.0,
            ascender: 950,
            descender: -280,
            line_gap: 0,
            safe_zone_mode: SafeZoneMode::ExpandMetrics,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThaiFixConfig {
    pub enable_opentype_gpos: bool,
    pub enable_opentype_gsub: bool,
    pub enable_pua: bool,
    /// Base codepoint for Thai PUA (default 0xF700 -> U+F700..=U+F71A)
    pub pua_base: u32,
    /// Horizontal shift left (negative font units) for marks above ป ฝ ฟ (and optional ฬ)
    pub tall_shift_dx: i16,
    /// Vertical offset for upper vowels when adjusted
    pub upper_mark_dy: i16,
    /// Vertical drop (negative font units) for tone marks directly over consonant (no upper vowel)
    pub tone_low_dy: i16,
    /// Vertical offset for tone marks stacked above upper vowel on tall consonants
    pub tone_high_dy: i16,
    /// Vertical drop (negative font units) for lower vowels below ฎ ฏ
    pub lower_mark_dy: i16,
    /// Treat ฬ (U+0E2C) as tall consonant for upper mark left shift
    pub include_lo_chula_tall: bool,
    /// Per-slot manual PUA dx/dy adjustments keyed by PUA codepoint
    #[serde(default)]
    pub custom_pua_offsets: HashMap<u32, [i16; 2]>,
}

impl Default for ThaiFixConfig {
    fn default() -> Self {
        Self {
            enable_opentype_gpos: true,
            enable_opentype_gsub: true,
            enable_pua: true,
            pua_base: 0xF700,
            tall_shift_dx: -160,
            upper_mark_dy: 0,
            tone_low_dy: -160,
            tone_high_dy: 0,
            lower_mark_dy: -180,
            include_lo_chula_tall: true,
            custom_pua_offsets: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathPoint {
    pub x: f64,
    pub y: f64,
    pub on_curve: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GlyphContour {
    pub points: Vec<PathPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphAnchor {
    pub name: String,
    pub x: i16,
    pub y: i16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GlyphOrigin {
    Imported,
    PixelDrawn,
    VectorDrawn,
    SvgImported,
    TracedPng,
    PuaGenerated,
}

impl Default for GlyphOrigin {
    fn default() -> Self {
        Self::VectorDrawn
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PixelBitmap {
    pub width: u32,
    pub height: u32,
    /// Row-major top-to-bottom pixels (length = width * height)
    pub cells: Vec<bool>,
}

impl PixelBitmap {
    pub fn empty(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            cells: vec![false; (width * height) as usize],
        }
    }

    pub fn is_empty(&self) -> bool {
        self.cells.iter().all(|&c| !c)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditableGlyph {
    pub codepoint: u32,
    pub advance_width: i32,
    pub lsb: i32,
    #[serde(default)]
    pub pixel_bitmap: Option<PixelBitmap>,
    #[serde(default)]
    pub contours: Vec<GlyphContour>,
    #[serde(default)]
    pub anchors: Vec<GlyphAnchor>,
    #[serde(default)]
    pub origin: GlyphOrigin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormatKind {
    Ttf,
    Otf,
    BmFont,
    SdfAtlas,
    MsdfAtlas,
    PuaTablePack,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BmFontDescriptorFormat {
    Text,
    Xml,
    Binary,
}

impl Default for BmFontDescriptorFormat {
    fn default() -> Self {
        Self::Text
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AtlasTextureFormat {
    Png,
    Tga,
    Dds,
}

impl Default for AtlasTextureFormat {
    fn default() -> Self {
        Self::Png
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CharsetSelection {
    ThaiAndEnglish,
    ThaiOnly,
    EnglishOnly,
    ThaiEngPlusPua,
    ProjectUsedOnly,
}

impl Default for CharsetSelection {
    fn default() -> Self {
        Self::ThaiEngPlusPua
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtlasEffectConfig {
    pub stroke_width: f32,
    /// RGBA [r, g, b, a] 0..255
    pub stroke_color: [u8; 4],
    pub fill_color: [u8; 4],
    pub shadow_offset_x: i32,
    pub shadow_offset_y: i32,
    pub shadow_blur: f32,
    pub shadow_color: [u8; 4],
    pub padding: u32,
    pub extrude: u32,
}

impl Default for AtlasEffectConfig {
    fn default() -> Self {
        Self {
            stroke_width: 0.0,
            stroke_color: [0, 0, 0, 255],
            fill_color: [255, 255, 255, 255],
            shadow_offset_x: 0,
            shadow_offset_y: 0,
            shadow_blur: 0.0,
            shadow_color: [0, 0, 0, 200],
            padding: 2,
            extrude: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportTarget {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub format: ExportFormatKind,
    pub font_size: u32,
    pub atlas_size: u32,
    pub bmfont_format: BmFontDescriptorFormat,
    pub texture_format: AtlasTextureFormat,
    pub charset: CharsetSelection,
    pub crisp_pixel: bool,
    pub sdf_spread: f32,
    pub effects: AtlasEffectConfig,
}

impl ExportTarget {
    pub fn ttf_default() -> Self {
        Self {
            id: "ttf-main".into(),
            label: "Patched TTF (OpenType + PUA)".into(),
            enabled: true,
            format: ExportFormatKind::Ttf,
            font_size: 32,
            atlas_size: 1024,
            bmfont_format: BmFontDescriptorFormat::Text,
            texture_format: AtlasTextureFormat::Png,
            charset: CharsetSelection::ThaiEngPlusPua,
            crisp_pixel: false,
            sdf_spread: 6.0,
            effects: AtlasEffectConfig::default(),
        }
    }

    pub fn bmfont_default() -> Self {
        Self {
            id: "bmfont-ui".into(),
            label: "BMFont Atlas (.fnt + .png)".into(),
            enabled: true,
            format: ExportFormatKind::BmFont,
            font_size: 32,
            atlas_size: 1024,
            bmfont_format: BmFontDescriptorFormat::Text,
            texture_format: AtlasTextureFormat::Png,
            charset: CharsetSelection::ThaiEngPlusPua,
            crisp_pixel: false,
            sdf_spread: 6.0,
            effects: AtlasEffectConfig::default(),
        }
    }

    pub fn msdf_default() -> Self {
        Self {
            id: "msdf-tmp".into(),
            label: "MSDF Atlas (Unity TMP / Shader)".into(),
            enabled: false,
            format: ExportFormatKind::MsdfAtlas,
            font_size: 48,
            atlas_size: 1024,
            bmfont_format: BmFontDescriptorFormat::Text,
            texture_format: AtlasTextureFormat::Png,
            charset: CharsetSelection::ThaiEngPlusPua,
            crisp_pixel: false,
            sdf_spread: 6.0,
            effects: AtlasEffectConfig::default(),
        }
    }

    pub fn pua_pack_default() -> Self {
        Self {
            id: "pua-pack".into(),
            label: "PUA Mapping Pack (.json/.csv/.tbl + Helpers)".into(),
            enabled: true,
            format: ExportFormatKind::PuaTablePack,
            font_size: 32,
            atlas_size: 1024,
            bmfont_format: BmFontDescriptorFormat::Text,
            texture_format: AtlasTextureFormat::Png,
            charset: CharsetSelection::ThaiEngPlusPua,
            crisp_pixel: false,
            sdf_spread: 6.0,
            effects: AtlasEffectConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaraForgeProject {
    pub schema_version: u32,
    pub name: String,
    pub family_name: String,
    pub style_name: String,
    pub creation_mode: CreationMode,
    pub preset: EnginePreset,
    pub units_per_em: u16,
    pub pixel_grid: PixelGridConfig,
    pub sources: FontSources,
    pub metrics: MetricConfig,
    pub thai_fix: ThaiFixConfig,
    #[serde(default)]
    pub glyph_overrides: BTreeMap<u32, EditableGlyph>,
    #[serde(default)]
    pub custom_codepoints: Vec<u32>,
    #[serde(default)]
    pub export_targets: Vec<ExportTarget>,
}

impl Default for SaraForgeProject {
    fn default() -> Self {
        Self {
            schema_version: 1,
            name: "Untitled Game Font".into(),
            family_name: "SaraForge Game".into(),
            style_name: "Regular".into(),
            creation_mode: CreationMode::Hybrid,
            preset: EnginePreset::UnityTmp,
            units_per_em: 1000,
            pixel_grid: PixelGridConfig::default(),
            sources: FontSources::default(),
            metrics: MetricConfig::default(),
            thai_fix: ThaiFixConfig::default(),
            glyph_overrides: BTreeMap::new(),
            custom_codepoints: Vec::new(),
            export_targets: vec![
                ExportTarget::ttf_default(),
                ExportTarget::bmfont_default(),
                ExportTarget::msdf_default(),
                ExportTarget::pua_pack_default(),
            ],
        }
    }
}

impl SaraForgeProject {
    pub fn new_blank(mode: CreationMode, family_name: &str) -> Self {
        let mut p = Self::default();
        p.creation_mode = mode;
        p.family_name = family_name.to_string();
        p.name = family_name.to_string();
        if mode == CreationMode::Pixel {
            p.units_per_em = 1024;
            for target in &mut p.export_targets {
                target.crisp_pixel = true;
            }
        }
        if matches!(mode, CreationMode::Pixel | CreationMode::Vector) {
            for target in &mut p.export_targets {
                target.enabled = target.format == ExportFormatKind::Ttf;
            }
        }
        p
    }

    pub fn apply_preset(&mut self, preset: EnginePreset) {
        self.preset = preset;
        match preset {
            EnginePreset::UnityTmp => {
                self.thai_fix.enable_opentype_gpos = true;
                self.thai_fix.enable_opentype_gsub = true;
                self.thai_fix.enable_pua = true;
                self.thai_fix.pua_base = 0xF700;
                self.metrics.safe_zone_mode = SafeZoneMode::ExpandMetrics;
                for t in &mut self.export_targets {
                    t.enabled = matches!(
                        t.format,
                        ExportFormatKind::Ttf
                            | ExportFormatKind::MsdfAtlas
                            | ExportFormatKind::PuaTablePack
                    );
                }
            }
            EnginePreset::Godot4 | EnginePreset::UnrealEngine => {
                self.thai_fix.enable_opentype_gpos = true;
                self.thai_fix.enable_opentype_gsub = true;
                self.thai_fix.enable_pua = false;
                self.metrics.safe_zone_mode = SafeZoneMode::ExpandMetrics;
                for t in &mut self.export_targets {
                    t.enabled = matches!(
                        t.format,
                        ExportFormatKind::Ttf | ExportFormatKind::MsdfAtlas
                    );
                }
            }
            EnginePreset::RpgMakerRenPy => {
                self.thai_fix.enable_opentype_gpos = true;
                self.thai_fix.enable_opentype_gsub = true;
                self.thai_fix.enable_pua = true;
                self.metrics.safe_zone_mode = SafeZoneMode::CompressMarks;
                for t in &mut self.export_targets {
                    t.enabled = matches!(
                        t.format,
                        ExportFormatKind::Ttf | ExportFormatKind::PuaTablePack
                    );
                }
            }
            EnginePreset::BmFontClassic => {
                self.thai_fix.enable_opentype_gpos = false;
                self.thai_fix.enable_opentype_gsub = false;
                self.thai_fix.enable_pua = true;
                self.thai_fix.pua_base = 0xF700;
                self.metrics.safe_zone_mode = SafeZoneMode::CompressMarks;
                for t in &mut self.export_targets {
                    t.enabled = matches!(
                        t.format,
                        ExportFormatKind::BmFont | ExportFormatKind::PuaTablePack
                    );
                }
            }
            EnginePreset::Custom => {}
        }
    }

    pub fn load_file(path: &Path) -> Result<Self> {
        let content = std::fs::read_to_string(path).map_err(|e| SaraForgeError::Io {
            path: path.display().to_string(),
            source: e,
        })?;
        Ok(serde_json::from_str(&content)?)
    }

    pub fn save_file(&self, path: &Path) -> Result<()> {
        let json = serde_json::to_string_pretty(self)?;
        std::fs::write(path, json).map_err(|e| SaraForgeError::Io {
            path: path.display().to_string(),
            source: e,
        })
    }
}
