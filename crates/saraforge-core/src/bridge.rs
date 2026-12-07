use image::{ImageFormat, Rgba, RgbaImage};
use kurbo::{BezPath, CubicBez, PathEl, Point};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::path::{Path, PathBuf};

use crate::error::{Result, SaraForgeError};
use crate::font_io::{extract_glyph_from_bytes, read_font_bytes};
use crate::glyph_convert::{
    compute_glyph_auto_advance, ensure_truetype_winding, pixel_bitmap_to_contours,
    svg_to_contours, trace_image_bytes_with_options, trace_rgba_to_glyph, TraceOptions,
};
use crate::project::{
    EditableGlyph, GlyphContour, GlyphOrigin, PixelBitmap, SaraForgeProject,
};
use crate::thai::classes::is_combining_mark;

const ORIGIN_X_RATIO: f64 = 0.16;
const BASELINE_Y_RATIO: f64 = 0.78;
const BRIDGE_PNG_DIM: u32 = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BridgeFormat {
    Svg,
    Png512,
    PngPixel,
}

impl BridgeFormat {
    pub fn extension(self) -> &'static str {
        match self {
            BridgeFormat::Svg => "svg",
            BridgeFormat::Png512 | BridgeFormat::PngPixel => "png",
        }
    }
}

#[derive(Debug, Clone)]
pub struct BridgeGhostSpec {
    pub glyph: Option<EditableGlyph>,
    pub show: bool,
    pub scale: f64,
    pub offset_x: f64,
    pub offset_y: f64,
}

impl Default for BridgeGhostSpec {
    fn default() -> Self {
        Self {
            glyph: None,
            show: true,
            scale: 1.0,
            offset_x: 0.0,
            offset_y: 0.0,
        }
    }
}

impl BridgeGhostSpec {
    pub fn hidden() -> Self {
        Self {
            glyph: None,
            show: false,
            scale: 1.0,
            offset_x: 0.0,
            offset_y: 0.0,
        }
    }
}

/// Pure ASCII hex filename that always maps back via `parse_codepoint_from_filename`
/// and avoids Windows forbidden characters or combining marks on disk.
pub fn bridge_filename(codepoint: u32, format: BridgeFormat) -> String {
    format!("{codepoint:04X}.{}", format.extension())
}

fn ensure_contours_for_export(glyph: &EditableGlyph, project: &SaraForgeProject) -> Vec<GlyphContour> {
    if !glyph.contours.is_empty() {
        return glyph.contours.clone();
    }
    if let Some(ref bm) = glyph.pixel_bitmap {
        if !bm.is_empty() {
            let (contours, _, _) =
                pixel_bitmap_to_contours(bm, &project.pixel_grid, project.units_per_em);
            return contours;
        }
    }
    Vec::new()
}

fn fallback_ghost_glyph_from_system(codepoint: u32, units_per_em: u16) -> Option<EditableGlyph> {
    let candidates = [
        r"C:\Windows\Fonts\LeelawUI.ttf",
        r"C:\Windows\Fonts\tahoma.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        r"/usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf",
    ];
    for p in candidates {
        let path = Path::new(p);
        if path.exists() {
            if let Ok(bytes) = read_font_bytes(path) {
                if let Ok(Some(g)) =
                    extract_glyph_from_bytes(&bytes, 0, codepoint, units_per_em, 1.0, 0.0, 0.0, 1.0)
                {
                    if !g.contours.is_empty() {
                        return Some(g);
                    }
                }
            }
        }
    }
    None
}

fn align_ghost_contours(
    ghost_contours: &[GlyphContour],
    upem: f64,
    spec: &BridgeGhostSpec,
    origin_x_units: f64,
) -> Vec<GlyphContour> {
    if ghost_contours.is_empty() {
        return Vec::new();
    }
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    for c in ghost_contours {
        for p in &c.points {
            min_x = min_x.min(p.x);
            max_x = max_x.max(p.x);
        }
    }
    let g_scale = if spec.scale > 0.05 { spec.scale } else { 1.0 };
    let active_box_w = upem * 0.72;
    let center_shift = if min_x.is_finite() {
        active_box_w * 0.5 - ((min_x + max_x) * 0.5) * g_scale
    } else {
        active_box_w * 0.25
    };
    let shift_x = origin_x_units + center_shift + spec.offset_x;
    ghost_contours
        .iter()
        .map(|c| GlyphContour {
            points: c
                .points
                .iter()
                .map(|p| crate::project::PathPoint {
                    x: p.x * g_scale + shift_x,
                    y: p.y * g_scale + spec.offset_y,
                    on_curve: p.on_curve,
                })
                .collect(),
        })
        .collect()
}

fn contours_to_svg_path(contours: &[GlyphContour], offset_x: f64, baseline_svg_y: f64) -> String {
    let mut d = String::new();
    for c in contours {
        let pts = &c.points;
        if pts.len() < 2 {
            continue;
        }
        let map_x = |fx: f64| fx + offset_x;
        let map_y = |fy: f64| baseline_svg_y - fy;
        use std::fmt::Write;
        let _ = write!(d, "M {:.2} {:.2} ", map_x(pts[0].x), map_y(pts[0].y));
        let mut i = 1usize;
        while i < pts.len() {
            let p = &pts[i];
            if p.on_curve {
                let _ = write!(d, "L {:.2} {:.2} ", map_x(p.x), map_y(p.y));
                i += 1;
            } else {
                let next = &pts[(i + 1) % pts.len()];
                if next.on_curve {
                    let _ = write!(
                        d,
                        "Q {:.2} {:.2} {:.2} {:.2} ",
                        map_x(p.x),
                        map_y(p.y),
                        map_x(next.x),
                        map_y(next.y)
                    );
                    i += 2;
                } else {
                    let mx = (p.x + next.x) * 0.5;
                    let my = (p.y + next.y) * 0.5;
                    let _ = write!(
                        d,
                        "Q {:.2} {:.2} {:.2} {:.2} ",
                        map_x(p.x),
                        map_y(p.y),
                        map_x(mx),
                        map_y(my)
                    );
                    i += 1;
                }
            }
        }
        d.push_str("Z ");
    }
    d.trim().to_string()
}

/// Export an editable glyph into a 1:1 SaraForge SVG artboard matching app guides, left margin, and Ghost.
pub fn export_bridge_svg(
    glyph: &EditableGlyph,
    project: &SaraForgeProject,
    ghost: Option<&BridgeGhostSpec>,
) -> String {
    let upem = project.units_per_em.max(64) as f64;
    let origin_x = (upem * ORIGIN_X_RATIO).round();
    let baseline_svg_y = (upem * BASELINE_Y_RATIO).round();
    let gh = project.pixel_grid.height.max(1) as f64;
    let row_to_svg_y = |row: u32| -> f64 {
        baseline_svg_y - ((project.pixel_grid.baseline_row as f64 - row as f64) / gh) * upem
    };

    let tone_y = row_to_svg_y(project.pixel_grid.tone_row);
    let vowel_top_y = row_to_svg_y(project.pixel_grid.upper_vowel_row);
    let cap_y = row_to_svg_y(project.pixel_grid.consonant_top_row);
    let vowel_bot_y = row_to_svg_y(project.pixel_grid.descender_row);
    let adv_x = origin_x + glyph.advance_width.max(0) as f64;

    let ch_display = char::from_u32(glyph.codepoint)
        .filter(|c| !c.is_control() && *c != '<' && *c != '>' && *c != '&')
        .map(|c| c.to_string())
        .unwrap_or_else(|| format!("U+{:04X}", glyph.codepoint));

    let ghost_spec = ghost.cloned().unwrap_or_default();
    let ghost_svg_elem = if ghost_spec.show {
        let g_glyph = ghost_spec
            .glyph
            .clone()
            .or_else(|| fallback_ghost_glyph_from_system(glyph.codepoint, project.units_per_em));
        if let Some(gg) = g_glyph {
            let aligned = align_ghost_contours(&gg.contours, upem, &ghost_spec, origin_x);
            let gd = contours_to_svg_path(&aligned, 0.0, baseline_svg_y);
            if gd.is_empty() {
                String::new()
            } else {
                format!("    <path fill=\"#0a72ef\" fill-opacity=\"0.22\" fill-rule=\"nonzero\" d=\"{gd}\" />\n")
            }
        } else {
            let gx = origin_x + upem * 0.36 + ghost_spec.offset_x;
            let gy = baseline_svg_y - ghost_spec.offset_y;
            let fsize = (upem * 0.72 * ghost_spec.scale.max(0.2)).round();
            format!(
                "    <text x=\"{gx:.1}\" y=\"{gy:.1}\" text-anchor=\"middle\" font-family=\"IBM Plex Sans Thai, Leelawadee UI, sans-serif\" font-size=\"{fsize}\" fill=\"#0a72ef\" fill-opacity=\"0.22\">{ch_display}</text>\n"
            )
        }
    } else {
        String::new()
    };

    let contours = ensure_contours_for_export(glyph, project);
    let d_attr = contours_to_svg_path(&contours, origin_x, baseline_svg_y);
    let path_elem = if d_attr.is_empty() {
        String::new()
    } else {
        format!("    <path id=\"glyph-shape\" fill=\"#111111\" fill-rule=\"nonzero\" d=\"{d_attr}\" />\n")
    };

    format!(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{upem}" height="{upem}" viewBox="0 0 {upem} {upem}" data-saraforge-upem="{upem}" data-saraforge-baseline="{baseline_svg_y}" data-saraforge-origin-x="{origin_x}" data-saraforge-cp="{cp:04X}">
  <g id="saraforge-guides" opacity="0.82" pointer-events="none">
    <line x1="0" y1="{tone_y:.2}" x2="{upem}" y2="{tone_y:.2}" stroke="#eb82bc" stroke-width="2" stroke-dasharray="10 8" />
    <line x1="0" y1="{vowel_top_y:.2}" x2="{upem}" y2="{vowel_top_y:.2}" stroke="#eb82bc" stroke-width="1.5" stroke-dasharray="4 7" />
    <line x1="0" y1="{cap_y:.2}" x2="{upem}" y2="{cap_y:.2}" stroke="#ced6e0" stroke-width="1.5" />
    <line x1="0" y1="{baseline_svg_y:.2}" x2="{upem}" y2="{baseline_svg_y:.2}" stroke="#0a72ef" stroke-width="2.5" />
    <line x1="0" y1="{vowel_bot_y:.2}" x2="{upem}" y2="{vowel_bot_y:.2}" stroke="#eb82bc" stroke-width="2" stroke-dasharray="10 8" />
    <line x1="{origin_x:.2}" y1="0" x2="{origin_x:.2}" y2="{upem}" stroke="#ced6e0" stroke-width="1.5" />
    <line x1="{adv_x:.2}" y1="0" x2="{adv_x:.2}" y2="{upem}" stroke="#58aef5" stroke-width="1.5" stroke-dasharray="8 8" />
    <text x="14" y="{tone_lbl:.2}" font-family="sans-serif" font-size="22" fill="#eb82bc">Tone</text>
    <text x="14" y="{vt_lbl:.2}" font-family="sans-serif" font-size="22" fill="#eb82bc">Vowel+</text>
    <text x="14" y="{cap_lbl:.2}" font-family="sans-serif" font-size="22" fill="#9ca3af">Cap</text>
    <text x="14" y="{base_lbl:.2}" font-family="sans-serif" font-size="22" fill="#0a72ef">Base</text>
    <text x="14" y="{vb_lbl:.2}" font-family="sans-serif" font-size="22" fill="#eb82bc">Vowel-</text>
{ghost_svg_elem}  </g>
  <g id="saraforge-glyph">
{path_elem}  </g>
</svg>
"##,
        upem = upem,
        baseline_svg_y = baseline_svg_y,
        origin_x = origin_x,
        cp = glyph.codepoint,
        tone_y = tone_y,
        vowel_top_y = vowel_top_y,
        cap_y = cap_y,
        vowel_bot_y = vowel_bot_y,
        adv_x = adv_x,
        tone_lbl = (tone_y - 6.0).max(24.0),
        vt_lbl = (vowel_top_y - 6.0).max(24.0),
        cap_lbl = (cap_y - 6.0).max(24.0),
        base_lbl = (baseline_svg_y - 6.0).max(24.0),
        vb_lbl = (vowel_bot_y - 6.0).max(24.0),
        ghost_svg_elem = ghost_svg_elem,
        path_elem = path_elem,
    )
}

fn strip_saraforge_guides_group(svg: &str) -> String {
    let lower = svg.to_ascii_lowercase();
    let needle_dq = "id=\"saraforge-guides\"";
    let needle_sq = "id='saraforge-guides'";
    let pos_id = lower.find(needle_dq).or_else(|| lower.find(needle_sq));
    let Some(id_idx) = pos_id else {
        return svg.to_string();
    };
    let Some(g_open) = lower[..id_idx].rfind("<g") else {
        return svg.to_string();
    };
    let mut depth = 0usize;
    let mut scan = g_open;
    let bytes = lower.as_bytes();
    while scan < bytes.len() {
        if bytes[scan..].starts_with(b"<g") {
            let next_ch = bytes.get(scan + 2).copied().unwrap_or(b' ');
            if next_ch.is_ascii_whitespace() || next_ch == b'>' {
                depth += 1;
                scan += 2;
                continue;
            }
        }
        if bytes[scan..].starts_with(b"</g>") {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                let end = scan + 4;
                let mut out = String::with_capacity(svg.len());
                out.push_str(&svg[..g_open]);
                out.push_str(&svg[end..]);
                return out;
            }
            scan += 4;
            continue;
        }
        scan += 1;
    }
    svg.to_string()
}

fn extract_attr_value(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for quote in ['"', '\''] {
        let needle = format!("{attr_name}={quote}");
        let mut start = 0usize;
        while let Some(rel) = lower[start..].find(&needle) {
            let pos = start + rel;
            let boundary_ok = pos == 0 || bytes[pos - 1].is_ascii_whitespace();
            if boundary_ok {
                let rest = &tag[pos + needle.len()..];
                if let Some(end) = rest.find(quote) {
                    return Some(rest[..end].to_string());
                }
            }
            start = pos + needle.len();
        }
    }
    None
}

fn extract_svg_shapes_as_paths(cleaned: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = cleaned;
    while let Some(lt) = rest.find('<') {
        rest = &rest[lt + 1..];
        let Some(gt) = rest.find('>') else {
            break;
        };
        let tag = &rest[..gt];
        rest = &rest[gt + 1..];
        let trimmed = tag.trim_start();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("path")
            && trimmed
                .as_bytes()
                .get(4)
                .map(|c| c.is_ascii_whitespace())
                .unwrap_or(false)
        {
            if let Some(d) = extract_attr_value(trimmed, "d") {
                if !d.trim().is_empty() {
                    out.push(d);
                }
            }
        } else if lower.starts_with("rect") {
            let x = extract_attr_value(trimmed, "x")
                .and_then(|s| s.trim_end_matches("px").parse::<f64>().ok())
                .unwrap_or(0.0);
            let y = extract_attr_value(trimmed, "y")
                .and_then(|s| s.trim_end_matches("px").parse::<f64>().ok())
                .unwrap_or(0.0);
            let w = extract_attr_value(trimmed, "width")
                .and_then(|s| s.trim_end_matches("px").parse::<f64>().ok())
                .unwrap_or(0.0);
            let h = extract_attr_value(trimmed, "height")
                .and_then(|s| s.trim_end_matches("px").parse::<f64>().ok())
                .unwrap_or(0.0);
            if w > 0.0 && h > 0.0 {
                out.push(format!("M {x} {y} L {} {y} L {} {} L {x} {} Z", x + w, x + w, y + h, y + h));
            }
        } else if lower.starts_with("circle") {
            let cx = extract_attr_value(trimmed, "cx")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let cy = extract_attr_value(trimmed, "cy")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let r = extract_attr_value(trimmed, "r")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            if r > 0.0 {
                out.push(ellipse_to_path_d(cx, cy, r, r));
            }
        } else if lower.starts_with("ellipse") {
            let cx = extract_attr_value(trimmed, "cx")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let cy = extract_attr_value(trimmed, "cy")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let rx = extract_attr_value(trimmed, "rx")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            let ry = extract_attr_value(trimmed, "ry")
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            if rx > 0.0 && ry > 0.0 {
                out.push(ellipse_to_path_d(cx, cy, rx, ry));
            }
        } else if lower.starts_with("polygon") {
            if let Some(pts_str) = extract_attr_value(trimmed, "points") {
                let nums: Vec<f64> = pts_str
                    .split(|c: char| c == ',' || c.is_ascii_whitespace())
                    .filter(|s| !s.is_empty())
                    .filter_map(|s| s.parse::<f64>().ok())
                    .collect();
                if nums.len() >= 6 {
                    let mut d = format!("M {} {} ", nums[0], nums[1]);
                    let mut i = 2usize;
                    while i + 1 < nums.len() {
                        use std::fmt::Write;
                        let _ = write!(d, "L {} {} ", nums[i], nums[i + 1]);
                        i += 2;
                    }
                    d.push('Z');
                    out.push(d);
                }
            }
        }
    }
    out
}

fn ellipse_to_path_d(cx: f64, cy: f64, rx: f64, ry: f64) -> String {
    let k = 0.5522847498;
    let ox = rx * k;
    let oy = ry * k;
    format!(
        "M {x0:.2} {y0:.2} C {x1:.2} {y1:.2} {x2:.2} {y2:.2} {x3:.2} {y3:.2} C {x4:.2} {y4:.2} {x5:.2} {y5:.2} {x6:.2} {y6:.2} C {x7:.2} {y7:.2} {x8:.2} {y8:.2} {x9:.2} {y9:.2} C {x10:.2} {y10:.2} {x11:.2} {y11:.2} {x0:.2} {y0:.2} Z",
        x0 = cx,
        y0 = cy - ry,
        x1 = cx + ox,
        y1 = cy - ry,
        x2 = cx + rx,
        y2 = cy - oy,
        x3 = cx + rx,
        y3 = cy,
        x4 = cx + rx,
        y4 = cy + oy,
        x5 = cx + ox,
        y5 = cy + ry,
        x6 = cx,
        y6 = cy + ry,
        x7 = cx - ox,
        y7 = cy + ry,
        x8 = cx - rx,
        y8 = cy + oy,
        x9 = cx - rx,
        y9 = cy,
        x10 = cx - rx,
        y10 = cy - oy,
        x11 = cx - ox,
        y11 = cy - ry,
    )
}

/// Import an SVG edited in an external editor back into font contours.
/// Preserves exact 1:1 artboard baseline & origin_x coordinates when SaraForge metadata is present.
pub fn import_bridge_svg(
    codepoint: u32,
    svg_content: &str,
    project: &SaraForgeProject,
) -> Result<EditableGlyph> {
    let units_per_em = project.units_per_em;
    let cleaned = strip_saraforge_guides_group(svg_content);
    let src_upem = extract_attr_value(&cleaned, "data-saraforge-upem")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|&v| v > 1.0);
    let src_baseline = extract_attr_value(&cleaned, "data-saraforge-baseline")
        .and_then(|v| v.parse::<f64>().ok());
    let src_origin_x = extract_attr_value(&cleaned, "data-saraforge-origin-x")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);

    let path_strings = extract_svg_shapes_as_paths(&cleaned);
    if path_strings.is_empty() {
        return Err(SaraForgeError::Convert(
            "No editable vector shapes found in bridge SVG.".into(),
        ));
    }

    if let (Some(su), Some(sb)) = (src_upem, src_baseline) {
        let scale = (units_per_em.max(64) as f64) / su;
        let mut contours = Vec::new();
        for d in &path_strings {
            let mut bp = BezPath::new();
            for seg in svgtypes::SimplifyingPathParser::from(d.as_str()) {
                let seg = seg.map_err(|e| SaraForgeError::Convert(format!("SVG path error: {e}")))?;
                match seg {
                    svgtypes::SimplePathSegment::MoveTo { x, y } => bp.move_to(Point::new(x, y)),
                    svgtypes::SimplePathSegment::LineTo { x, y } => bp.line_to(Point::new(x, y)),
                    svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y } => {
                        bp.quad_to(Point::new(x1, y1), Point::new(x, y))
                    }
                    svgtypes::SimplePathSegment::CurveTo {
                        x1,
                        y1,
                        x2,
                        y2,
                        x,
                        y,
                    } => bp.curve_to(Point::new(x1, y1), Point::new(x2, y2), Point::new(x, y)),
                    svgtypes::SimplePathSegment::ClosePath => bp.close_path(),
                }
            }
            let map_pt = |p: Point| Point::new((p.x - src_origin_x) * scale, (sb - p.y) * scale);
            let mut pts = Vec::new();
            let mut last = Point::ZERO;
            for el in bp.elements() {
                match *el {
                    PathEl::MoveTo(p) => {
                        if pts.len() >= 3 {
                            contours.push(GlyphContour {
                                points: std::mem::take(&mut pts),
                            });
                        } else {
                            pts.clear();
                        }
                        let mp = map_pt(p);
                        pts.push(crate::project::PathPoint {
                            x: mp.x,
                            y: mp.y,
                            on_curve: true,
                        });
                        last = mp;
                    }
                    PathEl::LineTo(p) => {
                        let mp = map_pt(p);
                        pts.push(crate::project::PathPoint {
                            x: mp.x,
                            y: mp.y,
                            on_curve: true,
                        });
                        last = mp;
                    }
                    PathEl::QuadTo(p1, p2) => {
                        let m1 = map_pt(p1);
                        let m2 = map_pt(p2);
                        pts.push(crate::project::PathPoint {
                            x: m1.x,
                            y: m1.y,
                            on_curve: false,
                        });
                        pts.push(crate::project::PathPoint {
                            x: m2.x,
                            y: m2.y,
                            on_curve: true,
                        });
                        last = m2;
                    }
                    PathEl::CurveTo(p1, p2, p3) => {
                        let m1 = map_pt(p1);
                        let m2 = map_pt(p2);
                        let m3 = map_pt(p3);
                        let cubic = CubicBez::new(last, m1, m2, m3);
                        for (_, _, q) in cubic.to_quads(0.6) {
                            pts.push(crate::project::PathPoint {
                                x: q.p1.x,
                                y: q.p1.y,
                                on_curve: false,
                            });
                            pts.push(crate::project::PathPoint {
                                x: q.p2.x,
                                y: q.p2.y,
                                on_curve: true,
                            });
                        }
                        last = m3;
                    }
                    PathEl::ClosePath => {
                        if pts.len() >= 3 {
                            contours.push(GlyphContour {
                                points: std::mem::take(&mut pts),
                            });
                        } else {
                            pts.clear();
                        }
                    }
                }
            }
            if pts.len() >= 3 {
                contours.push(GlyphContour { points: pts });
            }
        }
        ensure_truetype_winding(&mut contours);
        let mut g = EditableGlyph {
            codepoint,
            advance_width: 0,
            lsb: 0,
            pixel_bitmap: None,
            contours,
            anchors: Vec::new(),
            origin: GlyphOrigin::SvgImported,
        };
        let (adv, lsb) = compute_glyph_auto_advance(&g, &project.pixel_grid, units_per_em);
        g.advance_width = adv;
        g.lsb = lsb;
        return Ok(g);
    }

    let joined_svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\">{}</svg>",
        path_strings
            .iter()
            .map(|d| format!("<path d=\"{d}\"/>"))
            .collect::<String>()
    );
    let (contours, adv) = svg_to_contours(&joined_svg, units_per_em, 0.0)?;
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

fn flatten_contour_polygon(contour: &GlyphContour, scale: f64, baseline_px: f64) -> Vec<(f64, f64)> {
    let pts = &contour.points;
    if pts.len() < 3 {
        return Vec::new();
    }
    let map = |fx: f64, fy: f64| -> (f64, f64) { (fx * scale, baseline_px - fy * scale) };
    let mut poly = Vec::new();
    let mut prev = map(pts[0].x, pts[0].y);
    poly.push(prev);
    let mut i = 1usize;
    while i < pts.len() {
        let p = &pts[i];
        if p.on_curve {
            let cur = map(p.x, p.y);
            poly.push(cur);
            prev = cur;
            i += 1;
        } else {
            let next = &pts[(i + 1) % pts.len()];
            let c = map(p.x, p.y);
            let e = if next.on_curve {
                i += 2;
                map(next.x, next.y)
            } else {
                i += 1;
                map((p.x + next.x) * 0.5, (p.y + next.y) * 0.5)
            };
            for s in 1..=8 {
                let t = (s as f64) / 8.0;
                let u = 1.0 - t;
                let x = u * u * prev.0 + 2.0 * u * t * c.0 + t * t * e.0;
                let y = u * u * prev.1 + 2.0 * u * t * c.1 + t * t * e.1;
                poly.push((x, y));
            }
            prev = e;
        }
    }
    poly
}

fn rasterize_contours_with_color(
    img: &mut RgbaImage,
    contours: &[GlyphContour],
    scale: f64,
    baseline_px: f64,
    ink: Rgba<u8>,
) {
    let polys: Vec<Vec<(f64, f64)>> = contours
        .iter()
        .map(|c| flatten_contour_polygon(c, scale, baseline_px))
        .filter(|p| p.len() >= 3)
        .collect();
    if polys.is_empty() {
        return;
    }
    let w = img.width() as i32;
    let h = img.height() as i32;
    for y in 0..h {
        let sy = y as f64 + 0.5;
        let mut xs = Vec::new();
        for poly in &polys {
            let n = poly.len();
            for idx in 0..n {
                let (x0, y0) = poly[idx];
                let (x1, y1) = poly[(idx + 1) % n];
                if (y0 <= sy && y1 > sy) || (y1 <= sy && y0 > sy) {
                    let t = (sy - y0) / (y1 - y0);
                    xs.push(x0 + t * (x1 - x0));
                }
            }
        }
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        for pair in xs.chunks_exact(2) {
            let x_start = pair[0].floor().max(0.0) as i32;
            let x_end = pair[1].ceil().min((w - 1) as f64) as i32;
            for x in x_start..=x_end {
                img.put_pixel(x as u32, y as u32, ink);
            }
        }
    }
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch {
        'T' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
        'V' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
        'C' => [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
        'B' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
        'o' => [0b00000, 0b00000, 0b01110, 0b10001, 0b10001, 0b10001, 0b01110],
        'n' => [0b00000, 0b00000, 0b10110, 0b11001, 0b10001, 0b10001, 0b10001],
        'e' => [0b00000, 0b00000, 0b01110, 0b10001, 0b11111, 0b10000, 0b01110],
        'w' => [0b00000, 0b00000, 0b10001, 0b10001, 0b10101, 0b10101, 0b01010],
        'l' => [0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
        'a' => [0b00000, 0b00000, 0b01110, 0b00001, 0b01111, 0b10001, 0b01111],
        'p' => [0b00000, 0b00000, 0b11110, 0b10001, 0b11110, 0b10000, 0b10000],
        's' => [0b00000, 0b00000, 0b01111, 0b10000, 0b01110, 0b00001, 0b11110],
        '+' => [0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000],
        '-' => [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
        _ => [0; 7],
    }
}

fn draw_label_5x7(img: &mut RgbaImage, text: &str, x0: i32, y0: i32, px_scale: i32, color: Rgba<u8>) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    let mut cx = x0;
    for ch in text.chars() {
        let rows = glyph_5x7(ch);
        for (ry, bits) in rows.iter().enumerate() {
            for rx in 0..5 {
                if (bits >> (4 - rx)) & 1 == 1 {
                    for sy in 0..px_scale {
                        for sx in 0..px_scale {
                            let px = cx + rx * px_scale + sx;
                            let py = y0 + (ry as i32) * px_scale + sy;
                            if px >= 0 && py >= 0 && px < w && py < h {
                                img.put_pixel(px as u32, py as u32, color);
                            }
                        }
                    }
                }
            }
        }
        cx += 6 * px_scale;
    }
}

fn draw_hline_styled(
    img: &mut RgbaImage,
    y: i32,
    thickness: i32,
    dash_on: i32,
    dash_off: i32,
    color: Rgba<u8>,
) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    let period = (dash_on + dash_off).max(1);
    for dy in 0..thickness {
        let py = y + dy;
        if py < 0 || py >= h {
            continue;
        }
        for x in 0..w {
            if dash_off == 0 || (x % period) < dash_on {
                img.put_pixel(x as u32, py as u32, color);
            }
        }
    }
}

fn draw_vline_styled(img: &mut RgbaImage, x: i32, dash_on: i32, dash_off: i32, color: Rgba<u8>) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    if x < 0 || x >= w {
        return;
    }
    let period = (dash_on + dash_off).max(1);
    for y in 0..h {
        if dash_off == 0 || (y % period) < dash_on {
            img.put_pixel(x as u32, y as u32, color);
        }
    }
}

/// Export a 1024x1024 PNG artboard visually matching SaraForge Studio (guides, labels, X=0 margin, Ghost).
pub fn export_bridge_png_512(
    glyph: &EditableGlyph,
    project: &SaraForgeProject,
    ghost: Option<&BridgeGhostSpec>,
) -> Result<Vec<u8>> {
    let dim = BRIDGE_PNG_DIM;
    let mut img = RgbaImage::from_pixel(dim, dim, Rgba([255, 255, 255, 255]));
    let upem = project.units_per_em.max(64) as f64;
    let scale = (dim as f64) / upem;
    let origin_x_units = (upem * ORIGIN_X_RATIO).round();
    let origin_x_px = (origin_x_units * scale).round() as i32;
    let baseline_px = (dim as f64 * BASELINE_Y_RATIO).round();
    let gh = project.pixel_grid.height.max(1) as f64;
    let row_to_py = |row: u32| -> i32 {
        (baseline_px - ((project.pixel_grid.baseline_row as f64 - row as f64) / gh) * (dim as f64))
            .round() as i32
    };

    // Light Safe-Ignore Palette (all luma >= 155 + pastel hue, 100% ignored by `is_bridge_user_ink`)
    let pink_guide = Rgba([235, 130, 188, 255]);
    let gray_guide = Rgba([206, 214, 224, 255]);
    let label_gray = Rgba([168, 176, 188, 255]);
    let blue_guide = Rgba([88, 174, 245, 255]);
    let ghost_fill = Rgba([186, 218, 250, 255]);

    let tone_y = row_to_py(project.pixel_grid.tone_row);
    let vowel_top_y = row_to_py(project.pixel_grid.upper_vowel_row);
    let cap_y = row_to_py(project.pixel_grid.consonant_top_row);
    let base_y = baseline_px.round() as i32;
    let vowel_bot_y = row_to_py(project.pixel_grid.descender_row);

    draw_hline_styled(&mut img, tone_y, 2, 10, 8, pink_guide);
    draw_hline_styled(&mut img, vowel_top_y, 2, 4, 6, pink_guide);
    draw_hline_styled(&mut img, cap_y, 1, 1, 0, gray_guide);
    draw_hline_styled(&mut img, base_y, 2, 1, 0, blue_guide);
    draw_hline_styled(&mut img, vowel_bot_y, 2, 10, 8, pink_guide);

    draw_label_5x7(&mut img, "Tone", 14, (tone_y - 18).max(4), 2, pink_guide);
    draw_label_5x7(&mut img, "Vowel+", 14, (vowel_top_y - 18).max(4), 2, pink_guide);
    draw_label_5x7(&mut img, "Cap", 14, (cap_y - 18).max(4), 2, label_gray);
    draw_label_5x7(&mut img, "Base", 14, (base_y - 18).max(4), 2, blue_guide);
    draw_label_5x7(&mut img, "Vowel-", 14, (vowel_bot_y - 18).max(4), 2, pink_guide);

    draw_vline_styled(&mut img, origin_x_px, 1, 0, gray_guide);
    let adv_px = origin_x_px + ((glyph.advance_width.max(0) as f64) * scale).round() as i32;
    draw_vline_styled(&mut img, adv_px, 8, 8, blue_guide);

    // Draw Ghost glyph underneath user contours
    let ghost_spec = ghost.cloned().unwrap_or_default();
    if ghost_spec.show {
        let g_glyph = ghost_spec
            .glyph
            .clone()
            .or_else(|| fallback_ghost_glyph_from_system(glyph.codepoint, project.units_per_em));
        if let Some(gg) = g_glyph {
            let aligned = align_ghost_contours(&gg.contours, upem, &ghost_spec, origin_x_units);
            rasterize_contours_with_color(&mut img, &aligned, scale, baseline_px, ghost_fill);
        }
    }

    // Draw user's existing glyph contours in crisp black ink shifted by origin_x_units
    let contours: Vec<GlyphContour> = ensure_contours_for_export(glyph, project)
        .into_iter()
        .map(|c| GlyphContour {
            points: c
                .points
                .into_iter()
                .map(|p| crate::project::PathPoint {
                    x: p.x + origin_x_units,
                    y: p.y,
                    on_curve: p.on_curve,
                })
                .collect(),
        })
        .collect();
    rasterize_contours_with_color(&mut img, &contours, scale, baseline_px, Rgba([16, 16, 16, 255]));

    let mut bytes = Vec::new();
    img.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Convert(format!("Failed to encode bridge PNG: {e}")))?;
    Ok(bytes)
}

fn is_bridge_user_ink(r: u32, g: u32, b: u32, a: u32) -> bool {
    if a < 48 {
        return false;
    }
    let luma = (r * 299 + g * 587 + b * 114) / 1000;
    // Ignore white, light gray guides (206..214), label gray (176), and pastel ghosts (212)
    if luma >= 145 {
        return false;
    }
    // Ignore pastel / saturated blue-cyan guides & edge-antialiased ghost pixels
    if b > r + 35 && luma > 95 {
        return false;
    }
    // Ignore pastel pink/magenta guides
    if r > g + 35 && b > g + 20 && luma > 95 {
        return false;
    }
    true
}

/// Import a 1024x1024 (or legacy 512x512) bridge PNG ignoring all SaraForge guides & Ghost glyphs.
pub fn import_bridge_png_512(
    codepoint: u32,
    png_bytes: &[u8],
    project: &SaraForgeProject,
) -> Result<EditableGlyph> {
    let img = image::load_from_memory(png_bytes)
        .map_err(|e| SaraForgeError::Convert(format!("Could not decode bridge PNG: {e}")))?
        .to_rgba8();
    let (w, h) = img.dimensions();
    if (w == BRIDGE_PNG_DIM && h == BRIDGE_PNG_DIM) || (w == 512 && h == 512) {
        let upem = project.units_per_em.max(64) as f64;
        let rgba = img.as_raw();
        let mut clean_rgba = vec![255u8; (w * h * 4) as usize];
        let mut min_x = w;
        let mut min_y = h;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        let mut any = false;

        for py in 0..h {
            for px in 0..w {
                let idx = ((py * w + px) * 4) as usize;
                let (r, g, b, a) = (
                    rgba[idx] as u32,
                    rgba[idx + 1] as u32,
                    rgba[idx + 2] as u32,
                    rgba[idx + 3] as u32,
                );
                if is_bridge_user_ink(r, g, b, a) {
                    clean_rgba[idx] = 0;
                    clean_rgba[idx + 1] = 0;
                    clean_rgba[idx + 2] = 0;
                    clean_rgba[idx + 3] = 255;
                    min_x = min_x.min(px);
                    min_y = min_y.min(py);
                    max_x = max_x.max(px);
                    max_y = max_y.max(py);
                    any = true;
                }
            }
        }

        if !any {
            return Ok(EditableGlyph {
                codepoint,
                advance_width: if is_combining_mark(codepoint) {
                    0
                } else {
                    (upem * 0.52).round() as i32
                },
                lsb: 40,
                pixel_bitmap: None,
                contours: Vec::new(),
                anchors: Vec::new(),
                origin: GlyphOrigin::TracedPng,
            });
        }

        let mut traced = trace_rgba_to_glyph(
            codepoint,
            w,
            h,
            &clean_rgba,
            false,
            &project.pixel_grid,
            project.units_per_em,
            150,
            0.4,
        )?;

        if !traced.contours.is_empty() {
            let scale = upem / (w as f64);
            let origin_x_px = if w == 512 {
                0.0
            } else {
                (w as f64 * ORIGIN_X_RATIO).round()
            };
            let baseline_px = (h as f64 * BASELINE_Y_RATIO).round();

            let target_min_x = (min_x as f64 - origin_x_px) * scale;
            let target_max_x = ((max_x + 1) as f64 - origin_x_px) * scale;
            let target_min_y = (baseline_px - (max_y + 1) as f64) * scale;
            let target_max_y = (baseline_px - (min_y as f64)) * scale;

            let mut cur_min_x = f64::INFINITY;
            let mut cur_max_x = f64::NEG_INFINITY;
            let mut cur_min_y = f64::INFINITY;
            let mut cur_max_y = f64::NEG_INFINITY;
            for c in &traced.contours {
                for p in &c.points {
                    cur_min_x = cur_min_x.min(p.x);
                    cur_max_x = cur_max_x.max(p.x);
                    cur_min_y = cur_min_y.min(p.y);
                    cur_max_y = cur_max_y.max(p.y);
                }
            }
            if cur_max_x > cur_min_x && cur_max_y > cur_min_y {
                let sx = (target_max_x - target_min_x) / (cur_max_x - cur_min_x);
                let sy = (target_max_y - target_min_y) / (cur_max_y - cur_min_y);
                for c in &mut traced.contours {
                    for p in &mut c.points {
                        p.x = target_min_x + (p.x - cur_min_x) * sx;
                        p.y = target_min_y + (p.y - cur_min_y) * sy;
                    }
                }
                ensure_truetype_winding(&mut traced.contours);
                let (adv, lsb) =
                    compute_glyph_auto_advance(&traced, &project.pixel_grid, project.units_per_em);
                traced.advance_width = adv;
                traced.lsb = lsb;
            }
        }
        return Ok(traced);
    }

    trace_image_bytes_with_options(
        codepoint,
        png_bytes,
        &project.pixel_grid,
        project.units_per_em,
        &TraceOptions::default(),
    )
}

/// Export a 1:1 native pixel grid PNG (`grid.width × grid.height`, transparent background).
pub fn export_bridge_png_pixel(glyph: &EditableGlyph, project: &SaraForgeProject) -> Result<Vec<u8>> {
    let gw = project.pixel_grid.width.max(1);
    let gh = project.pixel_grid.height.max(1);
    let mut img = RgbaImage::from_pixel(gw, gh, Rgba([0, 0, 0, 0]));
    if let Some(ref bm) = glyph.pixel_bitmap {
        for r in 0..bm.height.min(gh) {
            for c in 0..bm.width.min(gw) {
                if bm.cells[(r * bm.width + c) as usize] {
                    img.put_pixel(c, r, Rgba([17, 17, 17, 255]));
                }
            }
        }
    } else if !glyph.contours.is_empty() {
        let upem = project.units_per_em.max(64) as f64;
        let scale = (gh as f64) / upem;
        rasterize_contours_with_color(
            &mut img,
            &glyph.contours,
            scale,
            project.pixel_grid.baseline_row as f64,
            Rgba([17, 17, 17, 255]),
        );
    }
    let mut bytes = Vec::new();
    img.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Convert(format!("Failed to encode 1:1 pixel bridge PNG: {e}")))?;
    Ok(bytes)
}

/// Import a 1:1 native pixel PNG back into a `PixelBitmap` + crisp contours.
pub fn import_bridge_png_pixel(
    codepoint: u32,
    png_bytes: &[u8],
    project: &SaraForgeProject,
) -> Result<EditableGlyph> {
    let img = image::load_from_memory(png_bytes)
        .map_err(|e| SaraForgeError::Convert(format!("Could not decode pixel bridge PNG: {e}")))?
        .to_rgba8();
    let (w, h) = img.dimensions();
    let gw = project.pixel_grid.width.max(1);
    let gh = project.pixel_grid.height.max(1);
    let mut cells = vec![false; (gw * gh) as usize];

    let is_filled_px = |x: u32, y: u32| -> bool {
        let p = img.get_pixel(x, y).0;
        let (r, g, b, a) = (p[0] as u32, p[1] as u32, p[2] as u32, p[3] as u32);
        if a < 32 {
            return false;
        }
        if b > 180 && g > 155 && r < 145 {
            return false;
        }
        let luma = (r * 299 + g * 587 + b * 114) / 1000;
        luma < 235
    };

    for gy in 0..gh {
        let y0 = (gy * h) / gh;
        let y1 = (((gy + 1) * h) / gh).max(y0 + 1).min(h);
        for gx in 0..gw {
            let x0 = (gx * w) / gw;
            let x1 = (((gx + 1) * w) / gw).max(x0 + 1).min(w);
            let mut hits = 0usize;
            let mut total = 0usize;
            for yy in y0..y1 {
                for xx in x0..x1 {
                    total += 1;
                    if is_filled_px(xx, yy) {
                        hits += 1;
                    }
                }
            }
            cells[(gy * gw + gx) as usize] = hits * 2 >= total.max(1);
        }
    }

    let bm = PixelBitmap {
        width: gw,
        height: gh,
        cells,
    };
    let (contours, adv, lsb) = pixel_bitmap_to_contours(&bm, &project.pixel_grid, project.units_per_em);
    Ok(EditableGlyph {
        codepoint,
        advance_width: if is_combining_mark(codepoint) { 0 } else { adv },
        lsb: if is_combining_mark(codepoint) { 0 } else { lsb },
        pixel_bitmap: Some(bm),
        contours,
        anchors: Vec::new(),
        origin: GlyphOrigin::PixelDrawn,
    })
}

pub fn export_bridge_file(
    dir: &Path,
    glyph: &EditableGlyph,
    project: &SaraForgeProject,
    format: BridgeFormat,
    ghost: Option<&BridgeGhostSpec>,
) -> Result<PathBuf> {
    std::fs::create_dir_all(dir).map_err(|e| SaraForgeError::Io {
        path: dir.display().to_string(),
        source: e,
    })?;
    let file_path = dir.join(bridge_filename(glyph.codepoint, format));
    match format {
        BridgeFormat::Svg => {
            let svg = export_bridge_svg(glyph, project, ghost);
            std::fs::write(&file_path, svg).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
        }
        BridgeFormat::Png512 => {
            let bytes = export_bridge_png_512(glyph, project, ghost)?;
            std::fs::write(&file_path, bytes).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
        }
        BridgeFormat::PngPixel => {
            let bytes = export_bridge_png_pixel(glyph, project)?;
            std::fs::write(&file_path, bytes).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
        }
    }
    Ok(file_path)
}

pub fn import_bridge_file(
    codepoint: u32,
    file_path: &Path,
    project: &SaraForgeProject,
    format: BridgeFormat,
) -> Result<EditableGlyph> {
    let ext = file_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let effective_fmt = if ext == "svg" { BridgeFormat::Svg } else { format };
    match effective_fmt {
        BridgeFormat::Svg => {
            let content = std::fs::read_to_string(file_path).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
            import_bridge_svg(codepoint, &content, project)
        }
        BridgeFormat::Png512 => {
            let bytes = std::fs::read(file_path).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
            import_bridge_png_512(codepoint, &bytes, project)
        }
        BridgeFormat::PngPixel => {
            let bytes = std::fs::read(file_path).map_err(|e| SaraForgeError::Io {
                path: file_path.display().to_string(),
                source: e,
            })?;
            import_bridge_png_pixel(codepoint, &bytes, project)
        }
    }
}
