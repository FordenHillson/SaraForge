use image::{ImageFormat, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::io::Cursor;

use crate::error::{Result, SaraForgeError};
use crate::glyph_convert::trace_rgba_to_glyph;
use crate::project::{CreationMode, EditableGlyph, SaraForgeProject};
use crate::slots::{default_codepoint_list, SlotCategory};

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
        header_height: 36,
        margin: 48,
        gap: 20,
        codepoints,
    }
}

/// Generate a crisp PNG template sheet with cyan 5-line Thai guides inside each cell
/// (ignored by the auto-slicer!) and dark border frames so users can draw in Procreate/Photoshop.
pub fn export_template_png(group: TemplateSheetGroup, project: &SaraForgeProject) -> Result<(Vec<u8>, TemplateSheetLayout)> {
    let layout = layout_for_group(group, project.thai_fix.pua_base);
    let cell_w = layout.cell_size;
    let cell_h = layout.cell_size + layout.header_height;
    let img_w = layout.margin * 2 + layout.cols * cell_w + (layout.cols - 1) * layout.gap;
    let img_h = layout.margin * 2 + layout.rows * cell_h + (layout.rows - 1) * layout.gap;

    let mut img = RgbaImage::from_pixel(img_w, img_h, Rgba([255, 255, 255, 255]));
    let frame_color = Rgba([210, 214, 220, 255]);
    // Cyan guide ink (specifically ignored by `is_ink` during import!)
    let guide_color = Rgba([100, 200, 240, 255]);
    let header_bg = Rgba([244, 245, 248, 255]);

    for (idx, _cp) in layout.codepoints.iter().enumerate() {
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
            let gy = draw_top + (((row_val as f64 / gh) * layout.cell_size as f64).round() as u32).min(layout.cell_size - 1);
            for x in (x0 + 4)..(x0 + cell_w - 4) {
                if x % 6 < 4 {
                    img.put_pixel(x, gy, guide_color);
                }
            }
        }
    }

    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Template(format!("Failed to encode template PNG: {e}")))?;
    Ok((out, layout))
}

/// Generate a crisp SVG template sheet with codepoint labels and Thai guide lines,
/// ready to open in Illustrator/Inkscape/Procreate.
pub fn export_template_svg(group: TemplateSheetGroup, project: &SaraForgeProject) -> String {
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
        let ch = char::from_u32(cp)
            .map(|c| c.to_string())
            .unwrap_or_else(|| "?".into());
        let escaped = ch
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");

        svg.push_str(&format!(
            "<g id=\"cell-U{cp:04X}\">\n\
             <rect x=\"{x0}\" y=\"{y0}\" width=\"{cell_w}\" height=\"{}\" fill=\"#f4f5f8\" stroke=\"#d2d6dc\"/>\n\
             <text x=\"{}\" y=\"{}\" font-family=\"IBM Plex Sans Thai, sans-serif\" font-size=\"18\" fill=\"#171717\">{escaped}  U+{cp:04X}</text>\n\
             <rect x=\"{x0}\" y=\"{draw_top}\" width=\"{cell_w}\" height=\"{cell_w}\" fill=\"none\" stroke=\"#d2d6dc\"/>\n",
            layout.header_height,
            x0 + 10,
            y0 + 24,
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

        // Ghost reference glyph inside drawing box
        let base_y = draw_top as f64 + (project.pixel_grid.baseline_row as f64 / gh) * layout.cell_size as f64;
        svg.push_str(&format!(
            "<text x=\"{}\" y=\"{base_y:.1}\" text-anchor=\"middle\" font-family=\"IBM Plex Sans Thai, sans-serif\" font-size=\"120\" fill=\"#64c8f0\" opacity=\"0.28\">{escaped}</text>\n</g>\n",
            x0 + cell_w / 2
        ));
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
        let x0 = ((layout.margin + col * (cell_w + layout.gap)) as f64 * sx).round() as u32 + 3;
        let y0 = ((layout.margin + row * (cell_h + layout.gap) + layout.header_height) as f64 * sy)
            .round() as u32
            + 3;
        let cw = ((cell_w as f64 * sx).round() as u32).saturating_sub(6);
        let ch = ((cell_w as f64 * sy).round() as u32).saturating_sub(6);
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
