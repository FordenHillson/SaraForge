use kurbo::{BezPath, CubicBez, PathEl, Point, Shape};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

use crate::error::{Result, SaraForgeError};
use crate::project::{
    EditableGlyph, GlyphContour, GlyphOrigin, PathPoint, PixelBitmap, PixelGridConfig,
    SaraForgeProject,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TraceOptions {
    pub pixel_mode: bool,
    pub threshold: u8,
    pub smoothness: f64,
    #[serde(default = "default_scale")]
    pub scale: f64,
    #[serde(default)]
    pub offset_x: f64,
    #[serde(default)]
    pub offset_y: f64,
}

fn default_scale() -> f64 {
    1.0
}

impl Default for TraceOptions {
    fn default() -> Self {
        Self {
            pixel_mode: false,
            threshold: 145,
            smoothness: 0.45,
            scale: 1.0,
            offset_x: 0.0,
            offset_y: 0.0,
        }
    }
}

/// Convert a pixel bitmap into crisp 1:1 orthogonal TrueType contours with proper winding.
pub fn pixel_bitmap_to_contours(
    bitmap: &PixelBitmap,
    grid: &PixelGridConfig,
    units_per_em: u16,
) -> (Vec<GlyphContour>, i32, i32) {
    let w = bitmap.width as i32;
    let h = bitmap.height as i32;
    if w == 0 || h == 0 || bitmap.cells.len() != (w * h) as usize {
        return (Vec::new(), (units_per_em / 2) as i32, 0);
    }

    let cell_size = (units_per_em as f64) / (grid.height.max(1) as f64);
    let is_filled = |gx: i32, gy: i32| -> bool {
        if gx < 0 || gy < 0 || gx >= w || gy >= h {
            return false;
        }
        bitmap.cells[(gy * w + gx) as usize]
    };

    let mut edges: HashMap<(i32, i32), Vec<(i32, i32)>> = HashMap::new();
    let mut min_col = w;
    let mut max_col = -1;

    for y in 0..h {
        for x in 0..w {
            if !is_filled(x, y) {
                continue;
            }
            min_col = min_col.min(x);
            max_col = max_col.max(x);
            if !is_filled(x, y - 1) {
                edges.entry((x + 1, y)).or_default().push((x, y));
            }
            if !is_filled(x - 1, y) {
                edges.entry((x, y)).or_default().push((x, y + 1));
            }
            if !is_filled(x, y + 1) {
                edges.entry((x, y + 1)).or_default().push((x + 1, y + 1));
            }
            if !is_filled(x + 1, y) {
                edges.entry((x + 1, y + 1)).or_default().push((x + 1, y));
            }
        }
    }

    let mut contours = Vec::new();
    while let Some(&start) = edges.keys().min() {
        let Some(nexts) = edges.get_mut(&start) else {
            break;
        };
        if nexts.is_empty() {
            edges.remove(&start);
            continue;
        }
        let mut curr = start;
        let mut next = nexts.pop().unwrap();
        if nexts.is_empty() {
            edges.remove(&start);
        }

        let mut poly: Vec<(i32, i32)> = vec![start];
        let mut prev_dir = (next.0 - curr.0, next.1 - curr.1);
        curr = next;

        for _ in 0..100_000 {
            if curr == start {
                break;
            }
            let Some(candidates) = edges.get_mut(&curr) else {
                break;
            };
            if candidates.is_empty() {
                edges.remove(&curr);
                break;
            }
            let pick_idx = if candidates.len() == 1 {
                0
            } else {
                candidates
                    .iter()
                    .enumerate()
                    .max_by_key(|(_, &(nx, ny))| {
                        let d = (nx - curr.0, ny - curr.1);
                        if d == prev_dir {
                            2
                        } else if d == (-prev_dir.1, prev_dir.0) {
                            3
                        } else {
                            1
                        }
                    })
                    .map(|(i, _)| i)
                    .unwrap_or(0)
            };
            next = candidates.remove(pick_idx);
            if candidates.is_empty() {
                edges.remove(&curr);
            }
            let dir = (next.0 - curr.0, next.1 - curr.1);
            if dir != prev_dir {
                poly.push(curr);
            }
            prev_dir = dir;
            curr = next;
        }

        if poly.len() >= 3 {
            let n = poly.len();
            let a = poly[n - 1];
            let b = poly[0];
            let c = poly[1];
            if (a.0 == b.0 && b.0 == c.0) || (a.1 == b.1 && b.1 == c.1) {
                poly.remove(0);
            }
        }

        if poly.len() >= 4 {
            let points = poly
                .into_iter()
                .map(|(px, py)| PathPoint {
                    x: (px as f64) * cell_size,
                    y: ((grid.baseline_row as i32 - py) as f64) * cell_size,
                    on_curve: true,
                })
                .collect();
            contours.push(GlyphContour { points });
        }
    }

    let (adv, lsb) = if max_col >= min_col {
        let width_cells = (max_col - min_col + 2).max(2) as f64;
        (
            (width_cells * cell_size).round() as i32,
            ((min_col as f64) * cell_size).round() as i32,
        )
    } else {
        ((units_per_em as f64 * 0.35).round() as i32, 0)
    };

    (contours, adv, lsb)
}

/// Convert SVG path `d` attribute (or `<svg>` markup containing `<path>` elements) into TrueType quadratic contours.
pub fn svg_to_contours(
    svg_or_path: &str,
    units_per_em: u16,
    baseline_y: f64,
) -> Result<(Vec<GlyphContour>, i32)> {
    let mut path_strings = Vec::new();
    let trimmed = svg_or_path.trim();
    if trimmed.contains("<svg") || trimmed.contains("<path") {
        let mut rest = trimmed;
        while let Some(pos) = rest.find(" d=") {
            let after = &rest[pos + 3..];
            let quote = after.chars().next().unwrap_or('"');
            if quote == '"' || quote == '\'' {
                if let Some(end) = after[1..].find(quote) {
                    path_strings.push(after[1..1 + end].to_string());
                    rest = &after[1 + end + 1..];
                    continue;
                }
            }
            break;
        }
    } else {
        path_strings.push(trimmed.to_string());
    }

    if path_strings.is_empty() {
        return Err(SaraForgeError::Convert(
            "No SVG path data (`d=...`) found in input.".into(),
        ));
    }

    let mut raw_paths: Vec<BezPath> = Vec::new();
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
                svgtypes::SimplePathSegment::CurveTo { x1, y1, x2, y2, x, y } => {
                    bp.curve_to(Point::new(x1, y1), Point::new(x2, y2), Point::new(x, y))
                }
                svgtypes::SimplePathSegment::ClosePath => bp.close_path(),
            }
        }
        raw_paths.push(bp);
    }

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for bp in &raw_paths {
        let bb = bp.bounding_box();
        if bb.width() > 0.0 || bb.height() > 0.0 {
            min_x = min_x.min(bb.x0);
            min_y = min_y.min(bb.y0);
            max_x = max_x.max(bb.x1);
            max_y = max_y.max(bb.y1);
        }
    }
    if !min_x.is_finite() {
        return Err(SaraForgeError::Convert("SVG path has empty bounds.".into()));
    }

    let src_h = (max_y - min_y).max(1.0);
    let target_h = (units_per_em as f64) * 0.72;
    let scale = target_h / src_h;
    let pad_x = (units_per_em as f64) * 0.06;

    let mut contours = Vec::new();
    for bp in &raw_paths {
        let mut pts: Vec<PathPoint> = Vec::new();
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
                    let mp = map_svg_pt(p, min_x, max_y, scale, pad_x, baseline_y);
                    pts.push(PathPoint {
                        x: mp.x,
                        y: mp.y,
                        on_curve: true,
                    });
                    last = mp;
                }
                PathEl::LineTo(p) => {
                    let mp = map_svg_pt(p, min_x, max_y, scale, pad_x, baseline_y);
                    pts.push(PathPoint {
                        x: mp.x,
                        y: mp.y,
                        on_curve: true,
                    });
                    last = mp;
                }
                PathEl::QuadTo(p1, p2) => {
                    let m1 = map_svg_pt(p1, min_x, max_y, scale, pad_x, baseline_y);
                    let m2 = map_svg_pt(p2, min_x, max_y, scale, pad_x, baseline_y);
                    pts.push(PathPoint {
                        x: m1.x,
                        y: m1.y,
                        on_curve: false,
                    });
                    pts.push(PathPoint {
                        x: m2.x,
                        y: m2.y,
                        on_curve: true,
                    });
                    last = m2;
                }
                PathEl::CurveTo(p1, p2, p3) => {
                    let m1 = map_svg_pt(p1, min_x, max_y, scale, pad_x, baseline_y);
                    let m2 = map_svg_pt(p2, min_x, max_y, scale, pad_x, baseline_y);
                    let m3 = map_svg_pt(p3, min_x, max_y, scale, pad_x, baseline_y);
                    let cubic = CubicBez::new(last, m1, m2, m3);
                    for (_, _, q) in cubic.to_quads(0.6) {
                        pts.push(PathPoint {
                            x: q.p1.x,
                            y: q.p1.y,
                            on_curve: false,
                        });
                        pts.push(PathPoint {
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
    let adv = ((max_x - min_x) * scale + pad_x * 2.0).round() as i32;
    Ok((contours, adv.max(120)))
}

fn map_svg_pt(p: Point, min_x: f64, max_y: f64, scale: f64, pad_x: f64, baseline_y: f64) -> Point {
    Point::new(
        (p.x - min_x) * scale + pad_x,
        (max_y - p.y) * scale + baseline_y,
    )
}

pub fn apply_glyph_transform(
    glyph: &mut EditableGlyph,
    scale: f64,
    offset_x: f64,
    offset_y: f64,
) {
    let s = scale.clamp(0.1, 4.0);
    if (s - 1.0).abs() < 1e-4 && offset_x.abs() < 1e-4 && offset_y.abs() < 1e-4 {
        return;
    }
    // Contours are transformed directly; clear stale unscaled bitmap so save cannot overwrite them.
    glyph.pixel_bitmap = None;
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    for c in &glyph.contours {
        for p in &c.points {
            min_x = min_x.min(p.x);
            max_x = max_x.max(p.x);
        }
    }
    let pivot_x = if min_x.is_finite() {
        (min_x + max_x) * 0.5
    } else {
        glyph.advance_width as f64 * 0.5
    };
    for c in &mut glyph.contours {
        for p in &mut c.points {
            p.x = (p.x - pivot_x) * s + pivot_x + offset_x;
            p.y = p.y * s + offset_y;
        }
    }
    if !crate::thai::classes::is_combining_mark(glyph.codepoint) {
        glyph.advance_width = ((glyph.advance_width as f64) * s).round().max(120.0) as i32;
    }
}

/// Compute recommended `(advance_width, lsb)` fitted to the glyph's drawn pixels or contours.
pub fn compute_glyph_auto_advance(
    glyph: &EditableGlyph,
    grid: &PixelGridConfig,
    units_per_em: u16,
) -> (i32, i32) {
    if crate::thai::classes::is_combining_mark(glyph.codepoint) {
        return (0, 0);
    }
    if glyph.origin == GlyphOrigin::PixelDrawn {
        if let Some(ref bm) = glyph.pixel_bitmap {
            if !bm.is_empty() {
                let (_, adv, lsb) = pixel_bitmap_to_contours(bm, grid, units_per_em);
                return (adv, lsb);
            }
        }
    }
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    for c in &glyph.contours {
        for p in &c.points {
            min_x = min_x.min(p.x);
            max_x = max_x.max(p.x);
        }
    }
    if min_x.is_finite() {
        let adv = ((max_x - min_x) + (units_per_em as f64 * 0.12))
            .round()
            .max(120.0) as i32;
        return (adv, min_x.round() as i32);
    }
    ((units_per_em as f64 * 0.52).round() as i32, 40)
}

pub fn import_svg_with_options(
    cp: u32,
    svg_content: &str,
    units_per_em: u16,
    scale: f64,
    offset_x: f64,
    offset_y: f64,
) -> Result<EditableGlyph> {
    let (contours, adv) = svg_to_contours(svg_content, units_per_em, 0.0)?;
    let mut g = EditableGlyph {
        codepoint: cp,
        advance_width: if crate::thai::classes::is_combining_mark(cp) {
            0
        } else {
            adv
        },
        lsb: 40,
        pixel_bitmap: None,
        contours,
        anchors: Vec::new(),
        origin: GlyphOrigin::SvgImported,
    };
    apply_glyph_transform(&mut g, scale, offset_x, offset_y);
    Ok(g)
}

/// Trace an image (PNG/JPG/WEBP) into either PixelBitmap or smooth VectorContours with scale & offset.
pub fn trace_image_bytes_with_options(
    cp: u32,
    image_bytes: &[u8],
    grid: &PixelGridConfig,
    units_per_em: u16,
    opts: &TraceOptions,
) -> Result<EditableGlyph> {
    let mut g = trace_image_bytes_to_glyph(
        cp,
        image_bytes,
        opts.pixel_mode,
        grid,
        units_per_em,
        opts.threshold,
        opts.smoothness,
    )?;
    apply_glyph_transform(&mut g, opts.scale, opts.offset_x, opts.offset_y);
    Ok(g)
}

/// Trace a raster image (PNG/JPG/WEBP) into either PixelBitmap or smooth VectorContours.
pub fn trace_image_bytes_to_glyph(
    cp: u32,
    image_bytes: &[u8],
    pixel_mode: bool,
    grid: &PixelGridConfig,
    units_per_em: u16,
    threshold: u8,
    smoothness: f64,
) -> Result<EditableGlyph> {
    let img = image::load_from_memory(image_bytes)
        .map_err(|e| SaraForgeError::Convert(format!("Could not decode image: {e}")))?
        .to_rgba8();
    trace_rgba_to_glyph(
        cp,
        img.width(),
        img.height(),
        img.as_raw(),
        pixel_mode,
        grid,
        units_per_em,
        threshold,
        smoothness,
    )
}

pub fn trace_rgba_to_glyph(
    cp: u32,
    w: u32,
    h: u32,
    rgba: &[u8],
    pixel_mode: bool,
    grid: &PixelGridConfig,
    units_per_em: u16,
    threshold: u8,
    smoothness: f64,
) -> Result<EditableGlyph> {
    if w == 0 || h == 0 {
        return Err(SaraForgeError::Convert("Empty image dimensions.".into()));
    }

    // Determine ink darkness: dark pixels on light bg, OR opaque pixels on transparent bg.
    let is_ink = |x: u32, y: u32| -> bool {
        let idx = ((y * w + x) * 4) as usize;
        let r = rgba[idx] as u32;
        let g = rgba[idx + 1] as u32;
        let b = rgba[idx + 2] as u32;
        let a = rgba[idx + 3] as u32;
        if a < 32 {
            return false;
        }
        // Ignore template cyan guides & cyan ghost characters (high B & G, lower R)
        if b > 180 && g > 155 && r < 145 {
            return false;
        }
        let luma = (r * 299 + g * 587 + b * 114) / 1000;
        let eff_darkness = (255 - luma) * a / 255;
        eff_darkness >= (255 - threshold as u32).max(16)
    };

    if pixel_mode {
        let gw = grid.width.max(1);
        let gh = grid.height.max(1);
        let mut cells = vec![false; (gw * gh) as usize];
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
                        if is_ink(xx, yy) {
                            hits += 1;
                        }
                    }
                }
                cells[(gy * gw + gx) as usize] = hits * 2 >= total.max(1);
            }
        }
        let bitmap = PixelBitmap {
            width: gw,
            height: gh,
            cells,
        };
        let (contours, adv, lsb) = pixel_bitmap_to_contours(&bitmap, grid, units_per_em);
        return Ok(EditableGlyph {
            codepoint: cp,
            advance_width: if crate::thai::classes::is_combining_mark(cp) {
                0
            } else {
                adv
            },
            lsb,
            pixel_bitmap: Some(bitmap),
            contours,
            anchors: Vec::new(),
            origin: GlyphOrigin::TracedPng,
        });
    }

    let mut mask = vec![false; (w * h) as usize];
    let mut any = false;
    for y in 0..h {
        for x in 0..w {
            if is_ink(x, y) {
                mask[(y * w + x) as usize] = true;
                any = true;
            }
        }
    }

    if !any {
        return Ok(EditableGlyph {
            codepoint: cp,
            advance_width: if crate::thai::classes::is_combining_mark(cp) {
                0
            } else {
                (units_per_em as f64 * 0.4).round() as i32
            },
            lsb: 0,
            pixel_bitmap: None,
            contours: Vec::new(),
            anchors: Vec::new(),
            origin: GlyphOrigin::TracedPng,
        });
    }

    let raw_grid = PixelGridConfig {
        width: w,
        height: h,
        baseline_row: (h as f64 * (grid.baseline_row as f64 / grid.height.max(1) as f64)).round()
            as u32,
        consonant_top_row: 0,
        upper_vowel_row: 0,
        tone_row: 0,
        descender_row: h,
    };
    let bitmap = PixelBitmap {
        width: w,
        height: h,
        cells: mask,
    };
    let (mut contours, adv, lsb) = pixel_bitmap_to_contours(&bitmap, &raw_grid, units_per_em);

    let eps = 1.5 + smoothness.clamp(0.0, 1.0) * 14.0;
    for contour in &mut contours {
        let pts: Vec<(f64, f64)> = contour.points.iter().map(|p| (p.x, p.y)).collect();
        let simplified = rdp_closed(&pts, eps);
        if simplified.len() >= 3 {
            if smoothness > 0.15 {
                contour.points = fit_smooth_quadratic(&simplified, smoothness);
            } else {
                contour.points = simplified
                    .into_iter()
                    .map(|(x, y)| PathPoint {
                        x,
                        y,
                        on_curve: true,
                    })
                    .collect();
            }
        }
    }
    contours.retain(|c| c.points.len() >= 3);
    ensure_truetype_winding(&mut contours);

    Ok(EditableGlyph {
        codepoint: cp,
        advance_width: if crate::thai::classes::is_combining_mark(cp) {
            0
        } else {
            adv
        },
        lsb,
        pixel_bitmap: None,
        contours,
        anchors: Vec::new(),
        origin: GlyphOrigin::TracedPng,
    })
}

/// Parse a Unicode codepoint from a filename stem such as `ก`, `A`, `0E01`, `U+0E01`, `0xF701`, or `uni0E01`.
pub fn parse_codepoint_from_filename(stem: &str) -> Option<u32> {
    let trimmed = stem.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut chars = trimmed.chars();
    if let (Some(first), None) = (chars.next(), chars.next()) {
        return Some(first as u32);
    }

    let cleaned = trimmed
        .strip_prefix("U+")
        .or_else(|| trimmed.strip_prefix("u+"))
        .or_else(|| trimmed.strip_prefix("0x"))
        .or_else(|| trimmed.strip_prefix("0X"))
        .or_else(|| trimmed.strip_prefix("uni"))
        .or_else(|| trimmed.strip_prefix("UNI"))
        .unwrap_or(trimmed);

    if cleaned.len() >= 4 && cleaned.len() <= 6 && cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        if let Ok(cp) = u32::from_str_radix(cleaned, 16) {
            if char::from_u32(cp).is_some() {
                return Some(cp);
            }
        }
    }

    // Also allow prefix like `0E01_ko_kai` or `U+0E01-ก`
    if let Some(tok) = trimmed.split(['_', '-', ' ']).next() {
        if tok != trimmed {
            return parse_codepoint_from_filename(tok);
        }
    }

    None
}

/// Import all matching `.png`, `.jpg`, `.jpeg`, `.webp`, and `.svg` files in `dir` into EditableGlyphs.
pub fn import_bulk_glyph_folder(
    dir: &Path,
    project: &SaraForgeProject,
    opts: &TraceOptions,
) -> Result<(Vec<EditableGlyph>, Vec<String>)> {
    let entries = std::fs::read_dir(dir).map_err(|e| SaraForgeError::Io {
        path: dir.display().to_string(),
        source: e,
    })?;

    let mut glyphs = Vec::new();
    let mut labels = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext_low = ext.to_ascii_lowercase();
        if !matches!(ext_low.as_str(), "png" | "jpg" | "jpeg" | "webp" | "svg") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(cp) = parse_codepoint_from_filename(stem) else {
            continue;
        };

        if ext_low == "svg" {
            let content = std::fs::read_to_string(&path).map_err(|e| SaraForgeError::Io {
                path: path.display().to_string(),
                source: e,
            })?;
            let g = import_svg_with_options(
                cp,
                &content,
                project.units_per_em,
                opts.scale,
                opts.offset_x,
                opts.offset_y,
            )?;
            glyphs.push(g);
        } else {
            let bytes = std::fs::read(&path).map_err(|e| SaraForgeError::Io {
                path: path.display().to_string(),
                source: e,
            })?;
            let g = trace_image_bytes_with_options(
                cp,
                &bytes,
                &project.pixel_grid,
                project.units_per_em,
                opts,
            )?;
            glyphs.push(g);
        }

        let ch = char::from_u32(cp).map(|c| c.to_string()).unwrap_or_default();
        labels.push(format!("{ch} (U+{cp:04X})"));
    }

    Ok((glyphs, labels))
}

fn rdp_closed(pts: &[(f64, f64)], eps: f64) -> Vec<(f64, f64)> {
    if pts.len() <= 4 {
        return pts.to_vec();
    }
    let mid = pts.len() / 2;
    let mut left = rdp_open(&pts[..=mid], eps);
    let mut right_slice = pts[mid..].to_vec();
    right_slice.push(pts[0]);
    let right = rdp_open(&right_slice, eps);
    left.pop();
    left.extend_from_slice(&right[..right.len().saturating_sub(1)]);
    left
}

fn rdp_open(pts: &[(f64, f64)], eps: f64) -> Vec<(f64, f64)> {
    if pts.len() <= 2 {
        return pts.to_vec();
    }
    let start = pts[0];
    let end = pts[pts.len() - 1];
    let mut max_d = 0.0;
    let mut max_idx = 0;
    for (i, &p) in pts.iter().enumerate().skip(1).take(pts.len() - 2) {
        let d = perp_dist(p, start, end);
        if d > max_d {
            max_d = d;
            max_idx = i;
        }
    }
    if max_d > eps {
        let mut left = rdp_open(&pts[..=max_idx], eps);
        let right = rdp_open(&pts[max_idx..], eps);
        left.pop();
        left.extend_from_slice(&right);
        left
    } else {
        vec![start, end]
    }
}

fn perp_dist(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    let len2 = dx * dx + dy * dy;
    if len2 < 1e-9 {
        return ((p.0 - a.0).powi(2) + (p.1 - a.1).powi(2)).sqrt();
    }
    ((dy * p.0 - dx * p.1 + b.0 * a.1 - b.1 * a.0).abs()) / len2.sqrt()
}

fn fit_smooth_quadratic(pts: &[(f64, f64)], smoothness: f64) -> Vec<PathPoint> {
    let n = pts.len();
    let mut out = Vec::with_capacity(n * 2);
    let blend = smoothness.clamp(0.15, 0.9);
    for i in 0..n {
        let prev = pts[(i + n - 1) % n];
        let curr = pts[i];
        let next = pts[(i + 1) % n];
        let len_in = ((curr.0 - prev.0).powi(2) + (curr.1 - prev.1).powi(2)).sqrt();
        let len_out = ((next.0 - curr.0).powi(2) + (next.1 - curr.1).powi(2)).sqrt();
        if len_in < 8.0 && len_out < 8.0 {
            out.push(PathPoint {
                x: curr.0,
                y: curr.1,
                on_curve: false,
            });
            let mid_x = (curr.0 + next.0) * 0.5;
            let mid_y = (curr.1 + next.1) * 0.5;
            out.push(PathPoint {
                x: mid_x,
                y: mid_y,
                on_curve: true,
            });
        } else if blend > 0.35 {
            let p_in = (
                curr.0 + (prev.0 - curr.0) * 0.25,
                curr.1 + (prev.1 - curr.1) * 0.25,
            );
            let p_out = (
                curr.0 + (next.0 - curr.0) * 0.25,
                curr.1 + (next.1 - curr.1) * 0.25,
            );
            out.push(PathPoint {
                x: p_in.0,
                y: p_in.1,
                on_curve: true,
            });
            out.push(PathPoint {
                x: curr.0,
                y: curr.1,
                on_curve: false,
            });
            out.push(PathPoint {
                x: p_out.0,
                y: p_out.1,
                on_curve: true,
            });
        } else {
            out.push(PathPoint {
                x: curr.0,
                y: curr.1,
                on_curve: true,
            });
        }
    }
    out
}

/// Ensure outer contours are CW (negative signed area in Y-up) and holes are CCW (positive signed area).
pub fn ensure_truetype_winding(contours: &mut [GlyphContour]) {
    let areas: Vec<f64> = contours.iter().map(signed_area_yup).collect();
    let bboxes: Vec<(f64, f64, f64, f64)> = contours.iter().map(contour_bbox).collect();

    for i in 0..contours.len() {
        let mut nesting = 0usize;
        let sample = contours[i].points.first().map(|p| (p.x, p.y)).unwrap_or((0.0, 0.0));
        for j in 0..contours.len() {
            if i == j {
                continue;
            }
            let (min_x, min_y, max_x, max_y) = bboxes[j];
            if sample.0 >= min_x
                && sample.0 <= max_x
                && sample.1 >= min_y
                && sample.1 <= max_y
                && areas[j].abs() > areas[i].abs()
                && point_in_contour(sample, &contours[j])
            {
                nesting += 1;
            }
        }
        let should_be_cw = nesting % 2 == 0;
        let is_cw = areas[i] < 0.0;
        if should_be_cw != is_cw {
            contours[i].points.reverse();
        }
    }
}

fn signed_area_yup(c: &GlyphContour) -> f64 {
    let pts = &c.points;
    if pts.len() < 3 {
        return 0.0;
    }
    let mut sum = 0.0;
    for i in 0..pts.len() {
        let a = &pts[i];
        let b = &pts[(i + 1) % pts.len()];
        sum += a.x * b.y - b.x * a.y;
    }
    0.5 * sum
}

fn contour_bbox(c: &GlyphContour) -> (f64, f64, f64, f64) {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for p in &c.points {
        min_x = min_x.min(p.x);
        min_y = min_y.min(p.y);
        max_x = max_x.max(p.x);
        max_y = max_y.max(p.y);
    }
    (min_x, min_y, max_x, max_y)
}

fn point_in_contour(pt: (f64, f64), c: &GlyphContour) -> bool {
    let pts = &c.points;
    let mut inside = false;
    let mut j = pts.len().saturating_sub(1);
    for i in 0..pts.len() {
        let xi = pts[i].x;
        let yi = pts[i].y;
        let xj = pts[j].x;
        let yj = pts[j].y;
        let intersect = ((yi > pt.1) != (yj > pt.1))
            && (pt.0 < (xj - xi) * (pt.1 - yi) / (yj - yi + 1e-12) + xi);
        if intersect {
            inside = !inside;
        }
        j = i;
    }
    inside
}
