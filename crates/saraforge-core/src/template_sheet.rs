use image::{ImageFormat, Rgba, RgbaImage};
use rustybuzz::{Face as BuzzFace, UnicodeBuffer};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::path::Path;
use swash::scale::{Render, ScaleContext, Source};
use swash::zeno::{Format, Vector};
use swash::FontRef as SwashFontRef;
use ttf_parser::Face;

use crate::error::{Result, SaraForgeError};
use crate::glyph_convert::trace_rgba_to_glyph;
use crate::project::{CreationMode, EditableGlyph, SaraForgeProject};
use crate::slots::{default_codepoint_list, PUA_SPECS, SlotCategory};
use crate::thai::classes::is_combining_mark;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TemplateSheetGroup {
    ThaiConsonants,
    ThaiVowelsTones,
    ThaiPua,
    EnglishAndDigits,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TemplateSheetLayout {
    pub group: TemplateSheetGroup,
    pub cols: u32,
    pub rows: u32,
    pub cell_size: u32,
    pub header_height: u32,
    pub margin: u32,
    pub gap: u32,
    pub codepoints: Vec<u32>,
}

pub fn codepoints_for_template_group(group: TemplateSheetGroup, pua_base: u32) -> Vec<u32> {
    let all = default_codepoint_list(pua_base);
    match group {
        TemplateSheetGroup::ThaiConsonants => all
            .into_iter()
            .filter(|(_, c)| *c == SlotCategory::ThaiConsonants)
            .map(|(cp, _)| cp)
            .collect(),
        TemplateSheetGroup::ThaiVowelsTones => all
            .into_iter()
            .filter(|(_, c)| matches!(c, SlotCategory::ThaiVowelsTones | SlotCategory::ThaiDigits))
            .map(|(cp, _)| cp)
            .collect(),
        TemplateSheetGroup::ThaiPua => all
            .into_iter()
            .filter(|(_, c)| *c == SlotCategory::ThaiPua)
            .map(|(cp, _)| cp)
            .collect(),
        TemplateSheetGroup::EnglishAndDigits => all
            .into_iter()
            .filter(|(_, c)| {
                matches!(
                    c,
                    SlotCategory::LatinUpper | SlotCategory::LatinLower | SlotCategory::Digits
                )
            })
            .map(|(cp, _)| cp)
            .collect(),
    }
}

pub fn layout_for_group(group: TemplateSheetGroup, pua_base: u32) -> TemplateSheetLayout {
    let codepoints = codepoints_for_template_group(group, pua_base);
    let cols = 8u32;
    let rows = ((codepoints.len() as u32) + cols - 1) / cols;
    TemplateSheetLayout {
        group,
        cols,
        rows,
        cell_size: 220,
        header_height: 44,
        margin: 48,
        gap: 20,
        codepoints,
    }
}

fn load_template_reference_font(project: &SaraForgeProject) -> Option<(Vec<u8>, u32)> {
    let mut candidates: Vec<(String, u32)> = Vec::new();
    if let Some(ref thai) = project.sources.thai_font {
        if !thai.path.is_empty() {
            candidates.push((thai.path.clone(), thai.face_index));
        }
    }
    if let Some(ref base) = project.sources.base_font {
        if !base.path.is_empty() {
            candidates.push((base.path.clone(), base.face_index));
        }
    }
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into());
    for fname in [
        "LeelawUI.ttf",
        "tahoma.ttf",
        "leelawad.ttf",
        "angsana.ttc",
        "cordia.ttc",
        "segoeui.ttf",
        "arial.ttf",
    ] {
        candidates.push((Path::new(&windir).join("Fonts").join(fname).display().to_string(), 0));
    }

    for (path, face_idx) in candidates {
        if let Ok(bytes) = std::fs::read(&path) {
            if let Ok(face) = Face::parse(&bytes, face_idx) {
                if face.glyph_index('ก').is_some() && face.glyph_index('A').is_some() {
                    return Some((bytes, face_idx));
                }
            }
        }
    }
    None
}

fn draw_text_on_image(
    img: &mut RgbaImage,
    font_bytes: &[u8],
    face_index: u32,
    text: &str,
    font_size_px: f32,
    origin_x: f32,
    baseline_y: f32,
    color: Rgba<u8>,
    center_x_in_box: Option<f32>,
) {
    let Some(swash_font) = SwashFontRef::from_index(font_bytes, face_index as usize) else {
        return;
    };
    let Ok(parser_face) = Face::parse(font_bytes, face_index) else {
        return;
    };
    let Some(buzz_face) = BuzzFace::from_slice(font_bytes, face_index) else {
        return;
    };

    let upem = parser_face.units_per_em().max(1) as f32;
    let scale = font_size_px / upem;

    let mut buf = UnicodeBuffer::new();
    buf.push_str(text);
    let shaped = rustybuzz::shape(&buzz_face, &[], buf);

    let total_adv: f32 = shaped
        .glyph_positions()
        .iter()
        .map(|p| p.x_advance as f32 * scale)
        .sum();

    let mut ctx = ScaleContext::new();
    let mut scaler = ctx.builder(swash_font).size(font_size_px).hint(false).build();

    // If center_x_in_box is provided, measure inked bounding box horizontally to center visually
    let mut start_x = origin_x;
    if let Some(box_center_x) = center_x_in_box {
        let mut cur_x = 0.0f32;
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        for (info, pos) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
            let gx = cur_x + pos.x_offset as f32 * scale;
            if let Some(rendered) = Render::new(&[Source::Outline])
                .format(Format::Alpha)
                .render(&mut scaler, info.glyph_id as u16)
            {
                if rendered.placement.width > 0 {
                    let l = gx.floor() + rendered.placement.left as f32;
                    let r = l + rendered.placement.width as f32;
                    min_x = min_x.min(l);
                    max_x = max_x.max(r);
                }
            }
            cur_x += pos.x_advance as f32 * scale;
        }
        if min_x.is_finite() {
            start_x = box_center_x - (min_x + max_x) * 0.5;
        } else {
            start_x = box_center_x - total_adv * 0.5;
        }
    }

    let mut cursor_x = start_x;
    let img_w = img.width() as i32;
    let img_h = img.height() as i32;

    for (info, pos) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
        let gx = cursor_x + pos.x_offset as f32 * scale;
        let gy = baseline_y - pos.y_offset as f32 * scale;
        if let Some(rendered) = Render::new(&[Source::Outline])
            .format(Format::Alpha)
            .offset(Vector::new(gx.fract(), 0.0))
            .render(&mut scaler, info.glyph_id as u16)
        {
            let x0 = gx.floor() as i32 + rendered.placement.left;
            let y0 = gy.round() as i32 - rendered.placement.top;
            let gw = rendered.placement.width as i32;
            let gh = rendered.placement.height as i32;
            for py in 0..gh {
                let cy = y0 + py;
                if cy < 0 || cy >= img_h {
                    continue;
                }
                for px in 0..gw {
                    let cx = x0 + px;
                    if cx < 0 || cx >= img_w {
                        continue;
                    }
                    let cov = rendered.data[(py * gw + px) as usize];
                    if cov == 0 {
                        continue;
                    }
                    let a = cov as f32 / 255.0;
                    let dst = img.get_pixel_mut(cx as u32, cy as u32);
                    for c in 0..3 {
                        dst.0[c] = (color.0[c] as f32 * a + dst.0[c] as f32 * (1.0 - a))
                            .round()
                            .clamp(0.0, 255.0) as u8;
                    }
                    dst.0[3] = 255;
                }
            }
        }
        cursor_x += pos.x_advance as f32 * scale;
    }
}

fn cell_labels_for_cp(cp: u32, pua_base: u32) -> (String, String) {
    if let Some(spec) = PUA_SPECS.iter().find(|s| pua_base + s.offset == cp) {
        let ch = char::from_u32(spec.source_cp).unwrap_or('?');
        let display = if spec.is_mark {
            format!("อ{ch}")
        } else {
            ch.to_string()
        };
        let short_tag = match spec.offset {
            0x00 => "ฐ-ไร้เชิง",
            0x0F => "ญ-ไร้เชิง",
            0x01..=0x04 | 0x10..=0x12 => "ซ้าย",
            0x05..=0x09 => "ต่ำซ้าย",
            0x0A..=0x0E => "ต่ำ",
            0x13..=0x17 => "บนซ้าย",
            0x18..=0x1A => "ล่างลึก",
            _ => "PUA",
        };
        return (
            format!("{display} {short_tag} {cp:04X}"),
            ch.to_string(),
        );
    }

    let ch = char::from_u32(cp).unwrap_or('?');
    let header_char = if is_combining_mark(cp) {
        format!("อ{ch}")
    } else {
        ch.to_string()
    };
    (format!("{header_char}  U+{cp:04X}"), ch.to_string())
}

/// Generate a crisp PNG template sheet with character + Unicode header labels in every cell,
/// cyan 5-line Thai guides, and optional faint cyan ghost letters (ignored by `import_template_png`).
pub fn export_template_png(
    group: TemplateSheetGroup,
    project: &SaraForgeProject,
    show_ghost_glyph: bool,
) -> Result<(Vec<u8>, TemplateSheetLayout)> {
    let layout = layout_for_group(group, project.thai_fix.pua_base);
    let cell_w = layout.cell_size;
    let cell_h = layout.cell_size + layout.header_height;
    let img_w = layout.margin * 2 + layout.cols * cell_w + (layout.cols - 1) * layout.gap;
    let img_h = layout.margin * 2 + layout.rows * cell_h + (layout.rows - 1) * layout.gap;

    let mut img = RgbaImage::from_pixel(img_w, img_h, Rgba([255, 255, 255, 255]));
    let frame_color = Rgba([206, 210, 218, 255]);
    // Cyan guide ink (specifically ignored by `is_ink` during import!)
    let guide_color = Rgba([100, 200, 240, 255]);
    let ghost_cyan = Rgba([125, 208, 244, 255]);
    let header_bg = Rgba([242, 244, 248, 255]);
    let header_ink = Rgba([23, 23, 26, 255]);

    let ref_font = load_template_reference_font(project);

    for (idx, &cp) in layout.codepoints.iter().enumerate() {
        let col = (idx as u32) % layout.cols;
        let row = (idx as u32) / layout.cols;
        let x0 = layout.margin + col * (cell_w + layout.gap);
        let y0 = layout.margin + row * (cell_h + layout.gap);

        // Header fill
        for y in y0..(y0 + layout.header_height) {
            for x in x0..(x0 + cell_w) {
                img.put_pixel(x, y, header_bg);
            }
        }
        // Cell border
        for x in x0..(x0 + cell_w) {
            img.put_pixel(x, y0, frame_color);
            img.put_pixel(x, y0 + cell_h - 1, frame_color);
            img.put_pixel(x, y0 + layout.header_height, frame_color);
        }
        for y in y0..(y0 + cell_h) {
            img.put_pixel(x0, y, frame_color);
            img.put_pixel(x0 + cell_w - 1, y, frame_color);
        }

        // 5 Thai guide lines in cyan inside drawing box
        let draw_top = y0 + layout.header_height;
        let gh = project.pixel_grid.height.max(1) as f64;
        for row_val in [
            project.pixel_grid.tone_row,
            project.pixel_grid.upper_vowel_row,
            project.pixel_grid.consonant_top_row,
            project.pixel_grid.baseline_row,
            project.pixel_grid.descender_row,
        ] {
            let gy = draw_top
                + (((row_val as f64 / gh) * layout.cell_size as f64).round() as u32)
                    .min(layout.cell_size - 1);
            for x in (x0 + 4)..(x0 + cell_w - 4) {
                if x % 6 < 4 {
                    img.put_pixel(x, gy, guide_color);
                }
            }
        }

        // Render cell header text + optional cyan ghost letter
        let (header_label, ghost_char) = cell_labels_for_cp(cp, project.thai_fix.pua_base);
        if let Some((ref font_bytes, face_idx)) = ref_font {
            if show_ghost_glyph {
                let base_y = draw_top as f32
                    + (project.pixel_grid.baseline_row as f32 / gh as f32) * cell_w as f32;
                let ghost_text = if is_combining_mark(cp)
                    || PUA_SPECS
                        .iter()
                        .any(|s| project.thai_fix.pua_base + s.offset == cp && s.is_mark)
                {
                    format!("อ{ghost_char}")
                } else {
                    ghost_char
                };
                draw_text_on_image(
                    &mut img,
                    font_bytes,
                    face_idx,
                    &ghost_text,
                    132.0,
                    x0 as f32,
                    base_y,
                    ghost_cyan,
                    Some(x0 as f32 + cell_w as f32 * 0.5),
                );
            }

            draw_text_on_image(
                &mut img,
                font_bytes,
                face_idx,
                &header_label,
                21.0,
                (x0 + 12) as f32,
                (y0 + 30) as f32,
                header_ink,
                None,
            );
        }
    }

    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Template(format!("Failed to encode template PNG: {e}")))?;
    Ok((out, layout))
}

/// Generate a crisp SVG template sheet with codepoint labels and Thai guide lines.
pub fn export_template_svg(
    group: TemplateSheetGroup,
    project: &SaraForgeProject,
    show_ghost_glyph: bool,
) -> String {
    let layout = layout_for_group(group, project.thai_fix.pua_base);
    let cell_w = layout.cell_size;
    let cell_h = layout.cell_size + layout.header_height;
    let img_w = layout.margin * 2 + layout.cols * cell_w + (layout.cols - 1) * layout.gap;
    let img_h = layout.margin * 2 + layout.rows * cell_h + (layout.rows - 1) * layout.gap;

    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{img_w}\" height=\"{img_h}\" viewBox=\"0 0 {img_w} {img_h}\">\n\
         <rect width=\"100%\" height=\"100%\" fill=\"#ffffff\"/>\n"
    );

    let gh = project.pixel_grid.height.max(1) as f64;
    for (idx, &cp) in layout.codepoints.iter().enumerate() {
        let col = (idx as u32) % layout.cols;
        let row = (idx as u32) / layout.cols;
        let x0 = layout.margin + col * (cell_w + layout.gap);
        let y0 = layout.margin + row * (cell_h + layout.gap);
        let draw_top = y0 + layout.header_height;
        let (header_label, ghost_char) = cell_labels_for_cp(cp, project.thai_fix.pua_base);
        let escaped_header = header_label
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let escaped_ghost = ghost_char
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");

        svg.push_str(&format!(
            "<g id=\"cell-U{cp:04X}\">\n\
             <rect x=\"{x0}\" y=\"{y0}\" width=\"{cell_w}\" height=\"{}\" fill=\"#f2f4f8\" stroke=\"#ced2da\"/>\n\
             <text x=\"{}\" y=\"{}\" font-family=\"IBM Plex Sans Thai, Leelawadee UI, sans-serif\" font-size=\"18\" fill=\"#17171a\">{escaped_header}</text>\n\
             <rect x=\"{x0}\" y=\"{draw_top}\" width=\"{cell_w}\" height=\"{cell_w}\" fill=\"none\" stroke=\"#ced2da\"/>\n",
            layout.header_height,
            x0 + 10,
            y0 + 29,
        ));

        for row_val in [
            project.pixel_grid.tone_row,
            project.pixel_grid.upper_vowel_row,
            project.pixel_grid.consonant_top_row,
            project.pixel_grid.baseline_row,
            project.pixel_grid.descender_row,
        ] {
            let gy = draw_top as f64 + (row_val as f64 / gh) * layout.cell_size as f64;
            svg.push_str(&format!(
                "<line x1=\"{}\" y1=\"{gy:.1}\" x2=\"{}\" y2=\"{gy:.1}\" stroke=\"#64c8f0\" stroke-dasharray=\"4 3\" stroke-width=\"1\"/>\n",
                x0 + 4,
                x0 + cell_w - 4
            ));
        }

        if show_ghost_glyph {
            let base_y =
                draw_top as f64 + (project.pixel_grid.baseline_row as f64 / gh) * layout.cell_size as f64;
            svg.push_str(&format!(
                "<text x=\"{}\" y=\"{base_y:.1}\" text-anchor=\"middle\" font-family=\"IBM Plex Sans Thai, Leelawadee UI, sans-serif\" font-size=\"132\" fill=\"#7dd0f4\" opacity=\"0.42\">{escaped_ghost}</text>\n",
                x0 + cell_w / 2
            ));
        }
        svg.push_str("</g>\n");
    }

    svg.push_str("</svg>\n");
    svg
}

/// Slice an uploaded template PNG back into individual EditableGlyphs.
pub fn import_template_png(
    png_bytes: &[u8],
    group: TemplateSheetGroup,
    project: &SaraForgeProject,
    threshold: u8,
    smoothness: f64,
) -> Result<Vec<EditableGlyph>> {
    let img = image::load_from_memory(png_bytes)
        .map_err(|e| SaraForgeError::Template(format!("Failed to decode template PNG: {e}")))?
        .to_rgba8();

    let layout = layout_for_group(group, project.thai_fix.pua_base);
    let cell_w = layout.cell_size;
    let cell_h = layout.cell_size + layout.header_height;
    let expected_w = layout.margin * 2 + layout.cols * cell_w + (layout.cols - 1) * layout.gap;
    let expected_h = layout.margin * 2 + layout.rows * cell_h + (layout.rows - 1) * layout.gap;

    let sx = img.width() as f64 / expected_w as f64;
    let sy = img.height() as f64 / expected_h as f64;
    let pixel_mode = project.creation_mode == CreationMode::Pixel;

    let mut imported = Vec::new();
    for (idx, &cp) in layout.codepoints.iter().enumerate() {
        let col = (idx as u32) % layout.cols;
        let row = (idx as u32) / layout.cols;
        let x0 = ((layout.margin + col * (cell_w + layout.gap)) as f64 * sx).round() as u32 + 4;
        let y0 = ((layout.margin + row * (cell_h + layout.gap) + layout.header_height) as f64 * sy)
            .round() as u32
            + 4;
        let cw = ((cell_w as f64 * sx).round() as u32).saturating_sub(8);
        let ch = ((cell_w as f64 * sy).round() as u32).saturating_sub(8);
        if x0 + cw > img.width() || y0 + ch > img.height() || cw < 4 || ch < 4 {
            continue;
        }

        let mut cell_rgba = Vec::with_capacity((cw * ch * 4) as usize);
        for y in y0..(y0 + ch) {
            for x in x0..(x0 + cw) {
                let p = img.get_pixel(x, y);
                cell_rgba.extend_from_slice(&p.0);
            }
        }

        let glyph = trace_rgba_to_glyph(
            cp,
            cw,
            ch,
            &cell_rgba,
            pixel_mode,
            &project.pixel_grid,
            project.units_per_em,
            threshold,
            smoothness,
        )?;
        let non_empty = if let Some(ref bm) = glyph.pixel_bitmap {
            !bm.is_empty()
        } else {
            !glyph.contours.is_empty()
        };
        if non_empty {
            imported.push(glyph);
        }
    }

    Ok(imported)
}
