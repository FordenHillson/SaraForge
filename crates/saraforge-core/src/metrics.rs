use serde::{Deserialize, Serialize};
use ttf_parser::Face;

use crate::project::{MetricConfig, SafeZoneMode, SaraForgeProject};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetricMatchSuggestion {
    pub thai_scale: f64,
    pub thai_baseline_offset: i16,
    pub thai_advance_scale: f64,
    pub latin_cap_height: i16,
    pub thai_consonant_height: i16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SafeZoneReport {
    pub ascender: i16,
    pub descender: i16,
    pub worst_top_y: i16,
    pub worst_bottom_y: i16,
    pub top_clip_units: i16,
    pub bottom_clip_units: i16,
    pub is_clipped: bool,
    pub recommended_ascender: i16,
    pub recommended_descender: i16,
}

/// Compare Latin H / x height with Thai ก / บ height and recommend visual-balance scale & baseline shift.
pub fn auto_match_thai_to_english(
    base_bytes: Option<&[u8]>,
    base_face_idx: u32,
    thai_bytes: Option<&[u8]>,
    thai_face_idx: u32,
    target_upem: u16,
) -> MetricMatchSuggestion {
    let latin_cap = base_bytes
        .and_then(|b| Face::parse(b, base_face_idx).ok())
        .map(|f| measure_char_height(&f, 'H', target_upem).unwrap_or((target_upem as f64 * 0.7) as i16))
        .unwrap_or((target_upem as f64 * 0.7) as i16);

    let thai_h = thai_bytes
        .and_then(|b| Face::parse(b, thai_face_idx).ok())
        .map(|f| measure_char_height(&f, 'ก', target_upem).unwrap_or((target_upem as f64 * 0.56) as i16))
        .unwrap_or((target_upem as f64 * 0.56) as i16);

    // Thai consonant body typically reads visually balanced at ~78% of Latin Cap Height.
    let target_thai_h = (latin_cap as f64) * 0.78;
    let raw_scale = if thai_h > 50 {
        target_thai_h / (thai_h as f64)
    } else {
        1.0
    };
    let thai_scale = (raw_scale.clamp(0.65, 1.50) * 100.0).round() / 100.0;

    MetricMatchSuggestion {
        thai_scale,
        thai_baseline_offset: 0,
        thai_advance_scale: 1.0,
        latin_cap_height: latin_cap,
        thai_consonant_height: thai_h,
    }
}

fn measure_char_height(face: &Face<'_>, ch: char, target_upem: u16) -> Option<i16> {
    let gid = face.glyph_index(ch)?;
    let bb = face.glyph_bounding_box(gid)?;
    let scale = target_upem as f64 / face.units_per_em().max(1) as f64;
    Some(((bb.y_max - bb.y_min) as f64 * scale).round() as i16)
}

/// Compute worst-case Thai stacked Y bounds across the compiled glyphs and check clipping against ascender/descender.
pub fn analyze_safe_zone(
    metrics: &MetricConfig,
    worst_top_y: i16,
    worst_bottom_y: i16,
) -> SafeZoneReport {
    let top_clip = (worst_top_y - metrics.ascender).max(0);
    let bottom_clip = (metrics.descender - worst_bottom_y).max(0);
    let is_clipped = top_clip > 0 || bottom_clip > 0;
    let recommended_ascender = metrics.ascender.max(worst_top_y.saturating_add(40));
    let recommended_descender = metrics.descender.min(worst_bottom_y.saturating_sub(40));

    SafeZoneReport {
        ascender: metrics.ascender,
        descender: metrics.descender,
        worst_top_y,
        worst_bottom_y,
        top_clip_units: top_clip,
        bottom_clip_units: bottom_clip,
        is_clipped,
        recommended_ascender,
        recommended_descender,
    }
}

pub fn apply_safe_zone_to_project(project: &mut SaraForgeProject, report: &SafeZoneReport, mode: SafeZoneMode) {
    project.metrics.safe_zone_mode = mode;
    match mode {
        SafeZoneMode::ExpandMetrics => {
            project.metrics.ascender = report.recommended_ascender;
            project.metrics.descender = report.recommended_descender;
        }
        SafeZoneMode::CompressMarks => {
            if report.top_clip_units > 0 {
                project.thai_fix.upper_mark_dy -= (report.top_clip_units / 2).min(120);
                project.thai_fix.tone_high_dy -= report.top_clip_units.min(180);
            }
            if report.bottom_clip_units > 0 {
                project.thai_fix.lower_mark_dy += report.bottom_clip_units.min(140);
            }
        }
        SafeZoneMode::None => {}
    }
}
