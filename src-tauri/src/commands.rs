use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeSet, HashMap};
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

use crate::bridge_watch::{
    launch_external_file, start_folder_watch, start_single_watch, BridgeWatchStatus,
    BridgeWatcherController,
};
use saraforge_core::atlas::bitmap::{preview_bmfont_atlas, AtlasPreviewOutput};
use saraforge_core::atlas::sdf::preview_sdf_atlas;
use saraforge_core::batch::{run_batch_export, BatchExportSummary};
use saraforge_core::bridge::{export_bridge_file, import_bridge_file, BridgeFormat, BridgeGhostSpec};
use saraforge_core::coverage::{compute_coverage_report, CoverageReport};
use saraforge_core::font_io::{
    collect_supported_codepoints_from_bytes, enumerate_system_fonts, extract_glyph_from_bytes,
    inspect_font_bytes, list_ttc_faces, read_font_bytes, FontFaceSummary, SystemFontItem,
};
use saraforge_core::glyph_convert::{
    compute_glyph_auto_advance, import_bulk_glyph_folder, import_svg_with_options,
    pixel_bitmap_to_contours, svg_to_contours, trace_image_bytes_to_glyph,
    trace_image_bytes_with_options, TraceOptions,
};
use saraforge_core::merge::{compile_project_ttf, CompiledFontOutput, FontSourceBytes};
use saraforge_core::metrics::{
    apply_safe_zone_to_project, auto_match_thai_to_english,
    MetricMatchSuggestion, SafeZoneReport,
};
use saraforge_core::preview::{render_font_preview, PreviewRenderMode, PreviewRenderResult};
use saraforge_core::project::{
    CreationMode, EditableGlyph, EnginePreset, ExportFormatKind, ExportTarget, GlyphOrigin,
    PixelBitmap, SafeZoneMode, SaraForgeProject,
};
use saraforge_core::slots::PUA_SPECS;
use saraforge_core::template_sheet::{
    export_template_png, export_template_svg, import_template_png, TemplateSheetGroup,
};
use saraforge_core::thai::classes::is_combining_mark;
use saraforge_core::thai::pua::{convert_thai_to_pua, shift_glyph, strip_lower_tail};

pub struct CachedCompile {
    pub hash: u64,
    pub bytes: Vec<u8>,
    pub safe_zone: SafeZoneReport,
}

#[derive(Default)]
pub struct AppState {
    pub system_fonts: Mutex<Option<Vec<SystemFontItem>>>,
    pub font_bytes_cache: Mutex<HashMap<String, Vec<u8>>>,
    pub compiled_cache: Mutex<Option<CachedCompile>>,
    pub bridge_watcher: Mutex<Option<BridgeWatcherController>>,
}

impl AppState {
    fn get_or_read_font(&self, path: &str) -> Result<Vec<u8>, String> {
        {
            let guard = self.font_bytes_cache.lock().map_err(|e| e.to_string())?;
            if let Some(bytes) = guard.get(path) {
                return Ok(bytes.clone());
            }
        }
        let bytes = read_font_bytes(Path::new(path)).map_err(|e| e.to_string())?;
        let mut guard = self.font_bytes_cache.lock().map_err(|e| e.to_string())?;
        guard.insert(path.to_string(), bytes.clone());
        Ok(bytes)
    }

    fn compile_cached(&self, project: &SaraForgeProject) -> Result<(Vec<u8>, SafeZoneReport), String> {
        let json = serde_json::to_string(project).map_err(|e| e.to_string())?;
        let mut hasher = DefaultHasher::new();
        json.hash(&mut hasher);
        let h = hasher.finish();

        {
            let guard = self.compiled_cache.lock().map_err(|e| e.to_string())?;
            if let Some(ref c) = *guard {
                if c.hash == h {
                    return Ok((c.bytes.clone(), c.safe_zone.clone()));
                }
            }
        }

        let base_b = match project.sources.base_font {
            Some(ref s) if !s.path.is_empty() => Some((self.get_or_read_font(&s.path)?, s.face_index)),
            _ => None,
        };
        let thai_b = match project.sources.thai_font {
            Some(ref s) if !s.path.is_empty() => Some((self.get_or_read_font(&s.path)?, s.face_index)),
            _ => None,
        };
        let fb_b = match project.sources.fallback_font {
            Some(ref s) if !s.path.is_empty() => Some((self.get_or_read_font(&s.path)?, s.face_index)),
            _ => None,
        };

        let CompiledFontOutput {
            bytes, safe_zone, ..
        } = compile_project_ttf(
            project,
            FontSourceBytes {
                base: base_b.as_ref().map(|(b, idx)| (b.as_slice(), *idx)),
                thai: thai_b.as_ref().map(|(b, idx)| (b.as_slice(), *idx)),
                fallback: fb_b.as_ref().map(|(b, idx)| (b.as_slice(), *idx)),
            },
        )
        .map_err(|e| e.to_string())?;

        let mut guard = self.compiled_cache.lock().map_err(|e| e.to_string())?;
        *guard = Some(CachedCompile {
            hash: h,
            bytes: bytes.clone(),
            safe_zone: safe_zone.clone(),
        });
        Ok((bytes, safe_zone))
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ExportProgressEvent {
    pub label: String,
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GlyphEditPayload {
    pub glyph: EditableGlyph,
    pub ghost_glyph: Option<EditableGlyph>,
    pub anchor_preview_glyphs: HashMap<u32, EditableGlyph>,
}

#[tauri::command]
pub fn list_system_fonts(state: State<'_, AppState>) -> Result<Vec<SystemFontItem>, String> {
    {
        let guard = state.system_fonts.lock().map_err(|e| e.to_string())?;
        if let Some(ref list) = *guard {
            return Ok(list.clone());
        }
    }
    let list = enumerate_system_fonts();
    let mut guard = state.system_fonts.lock().map_err(|e| e.to_string())?;
    *guard = Some(list.clone());
    Ok(list)
}

#[tauri::command]
pub fn inspect_font(
    path: String,
    face_index: Option<u32>,
    state: State<'_, AppState>,
) -> Result<FontFaceSummary, String> {
    let bytes = state.get_or_read_font(&path)?;
    inspect_font_bytes(&path, &bytes, face_index.unwrap_or(0)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_ttc_faces_cmd(path: String) -> Result<Vec<FontFaceSummary>, String> {
    list_ttc_faces(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_blank_project(mode: CreationMode, family_name: String) -> SaraForgeProject {
    SaraForgeProject::new_blank(mode, &family_name)
}

#[tauri::command]
pub fn apply_engine_preset(
    mut project: SaraForgeProject,
    preset: EnginePreset,
) -> SaraForgeProject {
    project.apply_preset(preset);
    project
}

#[tauri::command]
pub fn load_project(path: String) -> Result<SaraForgeProject, String> {
    SaraForgeProject::load_file(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_project(project: SaraForgeProject, path: String) -> Result<(), String> {
    project
        .save_file(Path::new(&path))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_coverage_and_slots(
    project: SaraForgeProject,
    state: State<'_, AppState>,
) -> Result<CoverageReport, String> {
    let base_cps = collect_source_cps(&state, project.sources.base_font.as_ref())?;
    let thai_cps = collect_source_cps(&state, project.sources.thai_font.as_ref())?;
    let fb_cps = collect_source_cps(&state, project.sources.fallback_font.as_ref())?;
    Ok(compute_coverage_report(&project, &base_cps, &thai_cps, &fb_cps))
}

fn collect_source_cps(
    state: &AppState,
    src: Option<&saraforge_core::project::FontSourceRef>,
) -> Result<BTreeSet<u32>, String> {
    let Some(s) = src else {
        return Ok(BTreeSet::new());
    };
    if s.path.is_empty() {
        return Ok(BTreeSet::new());
    }
    let bytes = state.get_or_read_font(&s.path)?;
    collect_supported_codepoints_from_bytes(&bytes, s.face_index).map_err(|e| e.to_string())
}

fn extract_ghost_glyph(
    state: &AppState,
    project: &SaraForgeProject,
    ghost_font_path: Option<&str>,
    ghost_face_index: u32,
    codepoint: u32,
) -> Option<EditableGlyph> {
    let gpath = ghost_font_path?.trim();
    if gpath.is_empty() {
        return None;
    }
    let gbytes = state.get_or_read_font(gpath).ok()?;
    let target_cp = PUA_SPECS
        .iter()
        .find(|s| project.thai_fix.pua_base + s.offset == codepoint)
        .map(|s| s.source_cp)
        .unwrap_or(codepoint);
    extract_glyph_from_bytes(
        &gbytes,
        ghost_face_index,
        target_cp,
        project.units_per_em,
        1.0,
        0.0,
        0.0,
        1.0,
    )
    .ok()
    .flatten()
}

#[tauri::command]
pub fn get_glyph_for_edit(
    project: SaraForgeProject,
    codepoint: u32,
    ghost_font_path: Option<String>,
    ghost_face_index: Option<u32>,
    state: State<'_, AppState>,
) -> Result<GlyphEditPayload, String> {
    let glyph = resolve_editable_glyph(&project, codepoint, &state)?;
    let face_idx = ghost_face_index.unwrap_or(0);
    let ghost_glyph = extract_ghost_glyph(
        &state,
        &project,
        ghost_font_path.as_deref(),
        face_idx,
        codepoint,
    );

    let mut anchor_preview_glyphs = HashMap::new();
    let sample_cps = [0x0E34u32, 0x0E35, 0x0E49, 0x0E38, 0x0E39, 0x0E01, 0x0E1B, 0x0E0E];
    for scp in sample_cps {
        if let Ok(mut proj_g) = resolve_editable_glyph(&project, scp, &state) {
            if proj_g.contours.is_empty() {
                if let Some(ref bm) = proj_g.pixel_bitmap {
                    if !bm.is_empty() {
                        let (contours, _, _) =
                            pixel_bitmap_to_contours(bm, &project.pixel_grid, project.units_per_em);
                        proj_g.contours = contours;
                    }
                }
            }
            if !proj_g.contours.is_empty() {
                anchor_preview_glyphs.insert(scp, proj_g);
                continue;
            }
        }
        if let Some(gg) =
            extract_ghost_glyph(&state, &project, ghost_font_path.as_deref(), face_idx, scp)
        {
            if !gg.contours.is_empty() {
                anchor_preview_glyphs.insert(scp, gg);
            }
        }
    }

    Ok(GlyphEditPayload {
        glyph,
        ghost_glyph,
        anchor_preview_glyphs,
    })
}

fn resolve_editable_glyph(
    project: &SaraForgeProject,
    codepoint: u32,
    state: &AppState,
) -> Result<EditableGlyph, String> {
    if let Some(over) = project.glyph_overrides.get(&codepoint) {
        return Ok(over.clone());
    }

    // If PUA codepoint, try deriving from its source Thai glyph
    if let Some(spec) = PUA_SPECS
        .iter()
        .find(|s| project.thai_fix.pua_base + s.offset == codepoint)
    {
        if let Ok(mut src) = resolve_editable_glyph(project, spec.source_cp, state) {
            src.codepoint = codepoint;
            src.origin = GlyphOrigin::PuaGenerated;
            return Ok(src);
        }
    }

    let is_thai = (0x0E00..=0x0E7F).contains(&codepoint);
    let try_source = |src: Option<&saraforge_core::project::FontSourceRef>, is_t: bool| -> Result<Option<EditableGlyph>, String> {
        let Some(s) = src else { return Ok(None) };
        if s.path.is_empty() {
            return Ok(None);
        }
        let bytes = state.get_or_read_font(&s.path)?;
        extract_glyph_from_bytes(
            &bytes,
            s.face_index,
            codepoint,
            project.units_per_em,
            if is_t { project.metrics.thai_scale } else { 1.0 },
            0.0,
            if is_t { project.metrics.thai_baseline_offset as f64 } else { 0.0 },
            if is_t { project.metrics.thai_advance_scale } else { 1.0 },
        )
        .map_err(|e| e.to_string())
    };

    if is_thai {
        if let Some(g) = try_source(project.sources.thai_font.as_ref(), true)? {
            return Ok(g);
        }
        if let Some(g) = try_source(project.sources.base_font.as_ref(), true)? {
            return Ok(g);
        }
    } else {
        if let Some(g) = try_source(project.sources.base_font.as_ref(), false)? {
            return Ok(g);
        }
        if let Some(g) = try_source(project.sources.thai_font.as_ref(), true)? {
            return Ok(g);
        }
    }
    if let Some(g) = try_source(project.sources.fallback_font.as_ref(), false)? {
        return Ok(g);
    }

    let empty_bm = if project.creation_mode == CreationMode::Pixel {
        Some(PixelBitmap::empty(project.pixel_grid.width, project.pixel_grid.height))
    } else {
        None
    };

    Ok(EditableGlyph {
        codepoint,
        advance_width: if is_combining_mark(codepoint) {
            0
        } else {
            (project.units_per_em as f64 * 0.52).round() as i32
        },
        lsb: 40,
        pixel_bitmap: empty_bm,
        contours: Vec::new(),
        anchors: Vec::new(),
        origin: GlyphOrigin::VectorDrawn,
    })
}

#[tauri::command]
pub fn save_glyph_edit(
    mut project: SaraForgeProject,
    mut glyph: EditableGlyph,
    auto_fit_width: Option<bool>,
) -> SaraForgeProject {
    if glyph.origin == GlyphOrigin::PixelDrawn {
        if let Some(ref bm) = glyph.pixel_bitmap {
            if !bm.is_empty() {
                let (contours, adv, lsb) =
                    pixel_bitmap_to_contours(bm, &project.pixel_grid, project.units_per_em);
                glyph.contours = contours;
                if (auto_fit_width.unwrap_or(false) || glyph.advance_width <= 0)
                    && !is_combining_mark(glyph.codepoint)
                {
                    glyph.advance_width = adv;
                    glyph.lsb = lsb;
                }
            } else {
                glyph.contours.clear();
            }
        }
    }
    if is_combining_mark(glyph.codepoint) {
        glyph.advance_width = 0;
    }
    let has_bitmap = glyph
        .pixel_bitmap
        .as_ref()
        .map(|bm| !bm.is_empty())
        .unwrap_or(false);
    if glyph.contours.is_empty()
        && !has_bitmap
        && glyph.anchors.is_empty()
        && glyph.codepoint != 0x0020
    {
        project.glyph_overrides.remove(&glyph.codepoint);
    } else {
        project.glyph_overrides.insert(glyph.codepoint, glyph);
    }
    project
}

#[tauri::command]
pub fn auto_fit_glyph_width_cmd(
    project: SaraForgeProject,
    mut glyph: EditableGlyph,
) -> EditableGlyph {
    if glyph.origin == GlyphOrigin::PixelDrawn {
        if let Some(ref bm) = glyph.pixel_bitmap {
            if !bm.is_empty() {
                let (contours, _, _) =
                    pixel_bitmap_to_contours(bm, &project.pixel_grid, project.units_per_em);
                glyph.contours = contours;
            }
        }
    }
    let (adv, lsb) = compute_glyph_auto_advance(&glyph, &project.pixel_grid, project.units_per_em);
    glyph.advance_width = adv;
    glyph.lsb = lsb;
    glyph
}

#[tauri::command]
pub fn import_svg_glyph(
    project: SaraForgeProject,
    codepoint: u32,
    svg_content: String,
) -> Result<EditableGlyph, String> {
    let (contours, adv) =
        svg_to_contours(&svg_content, project.units_per_em, 0.0).map_err(|e| e.to_string())?;
    Ok(EditableGlyph {
        codepoint,
        advance_width: if is_combining_mark(codepoint) { 0 } else { adv },
        lsb: 40,
        pixel_bitmap: None,
        contours,
        anchors: Vec::new(),
        origin: GlyphOrigin::SvgImported,
    })
}

#[tauri::command]
pub fn trace_png_glyph(
    project: SaraForgeProject,
    codepoint: u32,
    png_path: String,
    pixel_mode: bool,
    threshold: u8,
    smoothness: f64,
) -> Result<EditableGlyph, String> {
    let bytes = std::fs::read(&png_path).map_err(|e| e.to_string())?;
    trace_image_bytes_to_glyph(
        codepoint,
        &bytes,
        pixel_mode,
        &project.pixel_grid,
        project.units_per_em,
        threshold,
        smoothness,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clone_strip_tail_cmd(glyph: EditableGlyph) -> EditableGlyph {
    let mut g = strip_lower_tail(&glyph, -18.0);
    g.origin = GlyphOrigin::PuaGenerated;
    g
}

#[tauri::command]
pub fn sync_pua_slots_cmd(
    mut project: SaraForgeProject,
    state: State<'_, AppState>,
) -> Result<SaraForgeProject, String> {
    let cfg = &project.thai_fix;
    let base = cfg.pua_base;
    for spec in PUA_SPECS {
        let pua_cp = base + spec.offset;
        if let Ok(src) = resolve_editable_glyph(&project, spec.source_cp, &state) {
            let mut cloned = src;
            cloned.codepoint = pua_cp;
            cloned.origin = GlyphOrigin::PuaGenerated;
            match spec.offset {
                0x00 | 0x0F => cloned = strip_lower_tail(&cloned, -18.0),
                0x01..=0x04 | 0x10..=0x12 => {
                    shift_glyph(&mut cloned, cfg.tall_shift_dx as f64, cfg.upper_mark_dy as f64);
                }
                0x05..=0x09 => {
                    shift_glyph(&mut cloned, cfg.tall_shift_dx as f64, cfg.tone_low_dy as f64);
                }
                0x0A..=0x0E => {
                    shift_glyph(&mut cloned, 0.0, cfg.tone_low_dy as f64);
                }
                0x13..=0x17 => {
                    shift_glyph(&mut cloned, cfg.tall_shift_dx as f64, cfg.tone_high_dy as f64);
                }
                0x18..=0x1A => {
                    shift_glyph(&mut cloned, 0.0, cfg.lower_mark_dy as f64);
                }
                _ => {}
            }
            if spec.is_mark {
                cloned.advance_width = 0;
            }
            project.glyph_overrides.insert(pua_cp, cloned);
        }
    }
    Ok(project)
}

#[tauri::command]
pub fn trace_image_glyph_cmd(
    project: SaraForgeProject,
    codepoint: u32,
    image_path: Option<String>,
    image_base64: Option<String>,
    opts: TraceOptions,
) -> Result<EditableGlyph, String> {
    let bytes = if let Some(b64) = image_base64 {
        let stripped = b64.split(',').last().unwrap_or(&b64);
        base64::engine::general_purpose::STANDARD
            .decode(stripped)
            .map_err(|e| format!("Invalid pasted image data: {e}"))?
    } else if let Some(path) = image_path {
        std::fs::read(&path).map_err(|e| e.to_string())?
    } else {
        return Err("Provide an image file or pasted image.".into());
    };
    trace_image_bytes_with_options(codepoint, &bytes, &project.pixel_grid, project.units_per_em, &opts)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_svg_glyph_options_cmd(
    project: SaraForgeProject,
    codepoint: u32,
    svg_content: String,
    scale: f64,
    offset_x: f64,
    offset_y: f64,
) -> Result<EditableGlyph, String> {
    import_svg_with_options(
        codepoint,
        &svg_content,
        project.units_per_em,
        scale,
        offset_x,
        offset_y,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_bulk_folder_cmd(
    mut project: SaraForgeProject,
    dir_path: String,
    opts: TraceOptions,
) -> Result<(SaraForgeProject, usize, Vec<String>), String> {
    let (glyphs, labels) =
        import_bulk_glyph_folder(Path::new(&dir_path), &project, &opts).map_err(|e| e.to_string())?;
    let count = glyphs.len();
    for g in glyphs {
        project.glyph_overrides.insert(g.codepoint, g);
    }
    Ok((project, count, labels))
}

#[tauri::command]
pub fn copy_single_glyph_from_font_cmd(
    project: SaraForgeProject,
    codepoint: u32,
    font_path: String,
    face_index: Option<u32>,
    state: State<'_, AppState>,
) -> Result<EditableGlyph, String> {
    let bytes = state.get_or_read_font(&font_path)?;
    let glyph = extract_glyph_from_bytes(
        &bytes,
        face_index.unwrap_or(0),
        codepoint,
        project.units_per_em,
        1.0,
        0.0,
        0.0,
        1.0,
    )
    .map_err(|e| e.to_string())?
    .ok_or_else(|| format!("Character U+{codepoint:04X} not found in selected font."))?;
    Ok(glyph)
}

#[tauri::command]
pub fn export_template_sheet_cmd(
    project: SaraForgeProject,
    group: TemplateSheetGroup,
    format: String,
    out_path: String,
    show_ghost_glyph: Option<bool>,
) -> Result<String, String> {
    let ghost = show_ghost_glyph.unwrap_or(true);
    if format.eq_ignore_ascii_case("svg") {
        let svg = export_template_svg(group, &project, ghost);
        std::fs::write(&out_path, svg).map_err(|e| e.to_string())?;
    } else {
        let (png, _) = export_template_png(group, &project, ghost).map_err(|e| e.to_string())?;
        std::fs::write(&out_path, png).map_err(|e| e.to_string())?;
    }
    Ok(out_path)
}

#[tauri::command]
pub fn import_template_sheet_cmd(
    mut project: SaraForgeProject,
    group: TemplateSheetGroup,
    png_path: String,
    threshold: u8,
    smoothness: f64,
) -> Result<(SaraForgeProject, usize), String> {
    let bytes = std::fs::read(&png_path).map_err(|e| e.to_string())?;
    let glyphs = import_template_png(&bytes, group, &project, threshold, smoothness)
        .map_err(|e| e.to_string())?;
    let count = glyphs.len();
    for g in glyphs {
        project.glyph_overrides.insert(g.codepoint, g);
    }
    Ok((project, count))
}

#[tauri::command]
pub fn auto_match_metrics_cmd(
    project: SaraForgeProject,
    state: State<'_, AppState>,
) -> Result<MetricMatchSuggestion, String> {
    let base_b = match project.sources.base_font {
        Some(ref s) if !s.path.is_empty() => Some((state.get_or_read_font(&s.path)?, s.face_index)),
        _ => None,
    };
    let thai_b = match project.sources.thai_font {
        Some(ref s) if !s.path.is_empty() => Some((state.get_or_read_font(&s.path)?, s.face_index)),
        _ => None,
    };
    Ok(auto_match_thai_to_english(
        base_b.as_ref().map(|(b, _)| b.as_slice()),
        base_b.as_ref().map(|(_, i)| *i).unwrap_or(0),
        thai_b.as_ref().map(|(b, _)| b.as_slice()),
        thai_b.as_ref().map(|(_, i)| *i).unwrap_or(0),
        project.units_per_em,
    ))
}

#[tauri::command]
pub fn analyze_safe_zone_cmd(
    project: SaraForgeProject,
    state: State<'_, AppState>,
) -> Result<SafeZoneReport, String> {
    let (_bytes, sz) = state.compile_cached(&project)?;
    Ok(sz)
}

#[tauri::command]
pub fn apply_safe_zone_cmd(
    mut project: SaraForgeProject,
    mode: SafeZoneMode,
    state: State<'_, AppState>,
) -> Result<SaraForgeProject, String> {
    let (_bytes, sz) = state.compile_cached(&project)?;
    apply_safe_zone_to_project(&mut project, &sz, mode);
    Ok(project)
}

#[tauri::command]
pub fn render_preview_cmd(
    project: SaraForgeProject,
    text: String,
    font_size: f32,
    mode: PreviewRenderMode,
    text_color: [u8; 4],
    state: State<'_, AppState>,
) -> Result<PreviewRenderResult, String> {
    let (bytes, _) = state.compile_cached(&project)?;
    render_font_preview(&bytes, &text, font_size, mode, &project.thai_fix, text_color)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn render_combo_strip_cmd(
    mut project: SaraForgeProject,
    codepoint: u32,
    draft_glyph: Option<EditableGlyph>,
    state: State<'_, AppState>,
) -> Result<PreviewRenderResult, String> {
    if let Some(mut dg) = draft_glyph {
        if dg.origin == GlyphOrigin::PixelDrawn {
            if let Some(ref bm) = dg.pixel_bitmap {
                if !bm.is_empty() {
                    let (contours, adv, lsb) =
                        pixel_bitmap_to_contours(bm, &project.pixel_grid, project.units_per_em);
                    dg.contours = contours;
                    if dg.advance_width <= 0 && !is_combining_mark(dg.codepoint) {
                        dg.advance_width = adv;
                        dg.lsb = lsb;
                    }
                } else {
                    dg.contours.clear();
                }
            }
        }
        if is_combining_mark(dg.codepoint) {
            dg.advance_width = 0;
        }
        project.glyph_overrides.insert(dg.codepoint, dg);
    }

    let (bytes, _) = state.compile_cached(&project)?;
    let supported_cps = collect_supported_codepoints_from_bytes(&bytes, 0).unwrap_or_default();
    let has_cp = |c: char| -> bool { supported_cps.contains(&(c as u32)) };

    let ch = char::from_u32(codepoint).unwrap_or('ก');
    let text = if is_combining_mark(codepoint) {
        let mut parts = Vec::new();
        for base in ['ก', 'ป', 'ฟ', 'ญ', 'ฎ'] {
            if has_cp(base) {
                parts.push(format!("{base}{ch}"));
            }
        }
        if parts.is_empty() {
            format!("{ch}")
        } else {
            parts.join("  ")
        }
    } else {
        let combos = [
            ("\u{0E34}", vec!['\u{0E34}']),
            ("\u{0E35}", vec!['\u{0E35}']),
            ("\u{0E35}\u{0E48}", vec!['\u{0E35}', '\u{0E48}']),
            ("\u{0E38}", vec!['\u{0E38}']),
            ("\u{0E39}", vec!['\u{0E39}']),
            ("\u{0E49}", vec!['\u{0E49}']),
        ];
        let mut parts = Vec::new();
        for (suffix, marks) in combos {
            if marks.into_iter().all(&has_cp) {
                parts.push(format!("{ch}{suffix}"));
            }
        }
        if parts.is_empty() {
            format!("{ch}  {ch}{ch}{ch}")
        } else {
            parts.join("  ")
        }
    };

    render_font_preview(
        &bytes,
        &text,
        38.0,
        PreviewRenderMode::OpenTypeShaped,
        &project.thai_fix,
        [240, 240, 240, 255],
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn convert_thai_pua_cmd(project: SaraForgeProject, text: String) -> String {
    convert_thai_to_pua(&text, &project.thai_fix)
}

#[tauri::command]
pub fn preview_atlas_cmd(
    project: SaraForgeProject,
    target: ExportTarget,
    state: State<'_, AppState>,
) -> Result<AtlasPreviewOutput, String> {
    let (bytes, _) = state.compile_cached(&project)?;
    match target.format {
        ExportFormatKind::SdfAtlas => {
            preview_sdf_atlas(&bytes, &project, &target, false).map_err(|e| e.to_string())
        }
        ExportFormatKind::MsdfAtlas => {
            preview_sdf_atlas(&bytes, &project, &target, true).map_err(|e| e.to_string())
        }
        _ => preview_bmfont_atlas(&bytes, &project, &target).map_err(|e| e.to_string()),
    }
}

#[tauri::command]
pub fn export_batch_cmd(
    app: AppHandle,
    project: SaraForgeProject,
    out_dir: String,
) -> Result<BatchExportSummary, String> {
    run_batch_export(&project, Path::new(&out_dir), |label, done, total| {
        let _ = app.emit(
            "export-progress",
            ExportProgressEvent {
                label: label.to_string(),
                done,
                total,
            },
        );
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn render_bytes_png_base64(bytes: Vec<u8>) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[tauri::command]
pub fn open_folder_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err(format!("Folder not found: {path}"));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn read_image_data_url_cmd(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Failed to read image: {e}"))?;
    let ext = Path::new(&path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

fn sanitize_bridge_stem(name: &str) -> String {
    let s: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "SaraForge".into()
    } else {
        s
    }
}

#[tauri::command]
pub fn export_and_open_bridge_glyph_cmd(
    app: AppHandle,
    project: SaraForgeProject,
    codepoint: u32,
    format: BridgeFormat,
    custom_exe: Option<String>,
    out_dir: Option<String>,
    ghost_font_path: Option<String>,
    ghost_face_index: Option<u32>,
    show_ghost: Option<bool>,
    ghost_scale: Option<f64>,
    ghost_offset_x: Option<f64>,
    ghost_offset_y: Option<f64>,
    state: State<'_, AppState>,
) -> Result<BridgeWatchStatus, String> {
    let glyph = resolve_editable_glyph(&project, codepoint, &state)?;
    let bridge_dir = match out_dir.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(d) => std::path::PathBuf::from(d),
        None => std::env::temp_dir()
            .join("saraforge_bridge")
            .join(sanitize_bridge_stem(&project.family_name)),
    };

    let ghost_spec = BridgeGhostSpec {
        glyph: if show_ghost.unwrap_or(true) {
            extract_ghost_glyph(
                &state,
                &project,
                ghost_font_path.as_deref(),
                ghost_face_index.unwrap_or(0),
                codepoint,
            )
        } else {
            None
        },
        show: show_ghost.unwrap_or(true),
        scale: ghost_scale.unwrap_or(1.0),
        offset_x: ghost_offset_x.unwrap_or(0.0),
        offset_y: ghost_offset_y.unwrap_or(0.0),
    };

    let file_path = export_bridge_file(&bridge_dir, &glyph, &project, format, Some(&ghost_spec))
        .map_err(|e| e.to_string())?;

    {
        let mut guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
        if let Some(prev) = guard.take() {
            prev.stop();
        }
        let ctrl = start_single_watch(app, file_path.clone(), codepoint, format);
        *guard = Some(ctrl);
    }

    launch_external_file(&file_path, custom_exe.as_deref())?;

    let guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
    Ok(guard
        .as_ref()
        .map(|c| c.status.clone())
        .unwrap_or_default())
}

#[tauri::command]
pub fn export_and_watch_bridge_folder_cmd(
    app: AppHandle,
    project: SaraForgeProject,
    dir_path: String,
    format: BridgeFormat,
    codepoints: Vec<u32>,
    ghost_font_path: Option<String>,
    ghost_face_index: Option<u32>,
    show_ghost: Option<bool>,
    ghost_scale: Option<f64>,
    ghost_offset_x: Option<f64>,
    ghost_offset_y: Option<f64>,
    state: State<'_, AppState>,
) -> Result<BridgeWatchStatus, String> {
    let dir = Path::new(&dir_path);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;

    let mut target_cps = codepoints;
    if target_cps.is_empty() {
        for &cp in project.glyph_overrides.keys() {
            target_cps.push(cp);
        }
        if target_cps.is_empty() {
            target_cps.push(0x0E01);
        }
    }

    let show_g = show_ghost.unwrap_or(true);
    let g_idx = ghost_face_index.unwrap_or(0);
    let g_scale = ghost_scale.unwrap_or(1.0);
    let g_ox = ghost_offset_x.unwrap_or(0.0);
    let g_oy = ghost_offset_y.unwrap_or(0.0);

    for cp in target_cps {
        let g = resolve_editable_glyph(&project, cp, &state)?;
        let ghost_spec = BridgeGhostSpec {
            glyph: if show_g {
                extract_ghost_glyph(&state, &project, ghost_font_path.as_deref(), g_idx, cp)
            } else {
                None
            },
            show: show_g,
            scale: g_scale,
            offset_x: g_ox,
            offset_y: g_oy,
        };
        export_bridge_file(dir, &g, &project, format, Some(&ghost_spec)).map_err(|e| e.to_string())?;
    }

    {
        let mut guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
        if let Some(prev) = guard.take() {
            prev.stop();
        }
        let ctrl = start_folder_watch(app, dir.to_path_buf(), format);
        *guard = Some(ctrl);
    }

    let _ = open_folder_in_explorer(dir_path);

    let guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
    Ok(guard
        .as_ref()
        .map(|c| c.status.clone())
        .unwrap_or_default())
}

#[tauri::command]
pub fn reload_bridge_file_cmd(
    project: SaraForgeProject,
    codepoint: u32,
    file_path: String,
    format: BridgeFormat,
) -> Result<EditableGlyph, String> {
    import_bridge_file(codepoint, Path::new(&file_path), &project, format).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stop_bridge_watch_cmd(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
    if let Some(prev) = guard.take() {
        prev.stop();
    }
    Ok(())
}

#[tauri::command]
pub fn get_bridge_status_cmd(state: State<'_, AppState>) -> Result<BridgeWatchStatus, String> {
    let guard = state.bridge_watcher.lock().map_err(|e| e.to_string())?;
    Ok(guard
        .as_ref()
        .map(|c| c.status.clone())
        .unwrap_or_default())
}
