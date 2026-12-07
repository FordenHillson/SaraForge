use base64::Engine;
use image::{ImageFormat, Rgba, RgbaImage};
use rustybuzz::{Face as BuzzFace, UnicodeBuffer};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use swash::scale::{Render, ScaleContext, Source, StrikeWith};
use swash::zeno::{Format, Vector};
use swash::FontRef as SwashFontRef;
use ttf_parser::Face;

use crate::error::{Result, SaraForgeError};
use crate::project::ThaiFixConfig;
use crate::thai::pua::convert_thai_to_pua;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreviewRenderMode {
    OpenTypeShaped,
    RawUnshaped,
    PuaShifted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewRenderResult {
    pub image_base64: String,
    pub width: u32,
    pub height: u32,
    pub baseline_y: f32,
    pub ascender_y: f32,
    pub descender_y: f32,
    pub actual_min_y: f32,
    pub actual_max_y: f32,
    pub is_clipped: bool,
    pub pua_preview_text: String,
}

struct PositionedGlyph {
    gid: u16,
    x: f32,
    y: f32,
}

pub fn render_font_preview(
    ttf_bytes: &[u8],
    text: &str,
    font_size_px: f32,
    mode: PreviewRenderMode,
    thai_cfg: &ThaiFixConfig,
    text_color: [u8; 4],
) -> Result<PreviewRenderResult> {
    let swash_font = SwashFontRef::from_index(ttf_bytes, 0)
        .ok_or_else(|| SaraForgeError::InvalidFont("compiled.ttf".into(), "Invalid swash font".into()))?;
    let parser_face = Face::parse(ttf_bytes, 0)
        .map_err(|e| SaraForgeError::InvalidFont("compiled.ttf".into(), e.to_string()))?;

    let upem = parser_face.units_per_em().max(1) as f32;
    let scale = font_size_px / upem;
    let ascender_px = parser_face.ascender() as f32 * scale;
    let descender_px = parser_face.descender() as f32 * scale; // negative
    let line_height = (ascender_px - descender_px).max(font_size_px) * 1.35;

    let effective_text = match mode {
        PreviewRenderMode::PuaShifted => convert_thai_to_pua(text, thai_cfg),
        _ => text.to_string(),
    };

    let lines: Vec<&str> = effective_text.split('\n').collect();
    let pad_x = 20.0f32;
    let pad_top = (ascender_px * 0.45).max(18.0);
    let pad_bot = ((-descender_px) * 0.45).max(16.0);

    let mut positioned: Vec<PositionedGlyph> = Vec::new();
    let mut max_line_w = 180.0f32;

    for (line_idx, line) in lines.iter().enumerate() {
        let line_base_y = pad_top + ascender_px + (line_idx as f32) * line_height;
        let mut cursor_x = pad_x;

        match mode {
            PreviewRenderMode::OpenTypeShaped => {
                if let Some(buzz_face) = BuzzFace::from_slice(ttf_bytes, 0) {
                    let mut buf = UnicodeBuffer::new();
                    buf.push_str(line);
                    let shaped = rustybuzz::shape(&buzz_face, &[], buf);
                    for (info, pos) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
                        positioned.push(PositionedGlyph {
                            gid: info.glyph_id as u16,
                            x: cursor_x + pos.x_offset as f32 * scale,
                            y: line_base_y - pos.y_offset as f32 * scale,
                        });
                        cursor_x += pos.x_advance as f32 * scale;
                    }
                }
            }
            PreviewRenderMode::RawUnshaped | PreviewRenderMode::PuaShifted => {
                for ch in line.chars() {
                    let gid = parser_face.glyph_index(ch).map(|g| g.0).unwrap_or(0);
                    let adv = parser_face
                        .glyph_hor_advance(ttf_parser::GlyphId(gid))
                        .unwrap_or(0) as f32
                        * scale;
                    positioned.push(PositionedGlyph {
                        gid,
                        x: cursor_x,
                        y: line_base_y,
                    });
                    cursor_x += adv;
                }
            }
        }
        max_line_w = max_line_w.max(cursor_x + pad_x);
    }

    let img_w = (max_line_w.ceil() as u32).clamp(240, 2200);
    let total_h = pad_top + ascender_px + ((lines.len().saturating_sub(1)) as f32) * line_height + (-descender_px) + pad_bot;
    let img_h = (total_h.ceil() as u32).clamp(80, 1400);

    let mut canvas = RgbaImage::from_pixel(img_w, img_h, Rgba([0, 0, 0, 0]));
    let mut ctx = ScaleContext::new();
    let mut scaler = ctx.builder(swash_font).size(font_size_px).hint(false).build();

    let mut actual_min_y = f32::INFINITY;
    let mut actual_max_y = f32::NEG_INFINITY;

    for pg in &positioned {
        let Some(image) = Render::new(&[Source::Outline])
            .format(Format::Alpha)
            .offset(Vector::new(pg.x.fract(), 0.0))
            .render(&mut scaler, pg.gid)
        else {
            continue;
        };

        let dst_x0 = pg.x.floor() as i32 + image.placement.left;
        let dst_y0 = pg.y.round() as i32 - image.placement.top;
        let gw = image.placement.width as i32;
        let gh = image.placement.height as i32;

        if gw > 0 && gh > 0 {
            actual_min_y = actual_min_y.min(dst_y0 as f32);
            actual_max_y = actual_max_y.max((dst_y0 + gh) as f32);
        }

        for py in 0..gh {
            let cy = dst_y0 + py;
            if cy < 0 || cy >= img_h as i32 {
                continue;
            }
            for px in 0..gw {
                let cx = dst_x0 + px;
                if cx < 0 || cx >= img_w as i32 {
                    continue;
                }
                let cov = image.data[(py * gw + px) as usize];
                if cov == 0 {
                    continue;
                }
                let src_a = (cov as f32 / 255.0) * (text_color[3] as f32 / 255.0);
                let dst = canvas.get_pixel_mut(cx as u32, cy as u32);
                let dst_a = dst.0[3] as f32 / 255.0;
                let out_a = src_a + dst_a * (1.0 - src_a);
                if out_a > 0.0 {
                    for c in 0..3 {
                        let blended = (text_color[c] as f32 * src_a
                            + dst.0[c] as f32 * dst_a * (1.0 - src_a))
                            / out_a;
                        dst.0[c] = blended.round().clamp(0.0, 255.0) as u8;
                    }
                    dst.0[3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
                }
            }
        }
    }

    let first_base_y = pad_top + ascender_px;
    let ascender_y = first_base_y - ascender_px;
    let descender_y = first_base_y - descender_px;
    if !actual_min_y.is_finite() {
        actual_min_y = ascender_y;
        actual_max_y = first_base_y;
    }
    let is_clipped = actual_min_y < ascender_y - 1.5 || actual_max_y > descender_y + 1.5;

    let mut png_bytes = Vec::new();
    canvas
        .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Convert(format!("Preview PNG encode failed: {e}")))?;

    let _ = StrikeWith::BestFit;
    Ok(PreviewRenderResult {
        image_base64: base64::engine::general_purpose::STANDARD.encode(png_bytes),
        width: img_w,
        height: img_h,
        baseline_y: first_base_y,
        ascender_y,
        descender_y,
        actual_min_y,
        actual_max_y,
        is_clipped,
        pua_preview_text: effective_text,
    })
}
