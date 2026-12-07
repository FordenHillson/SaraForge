use base64::Engine;
use fdsm::bezier::scanline::FillRule;
use fdsm::bezier::{Point as FdsmPoint, Segment as FdsmSegment};
use fdsm::generate::{generate_msdf, generate_sdf};
use fdsm::render::{correct_sign_msdf, correct_sign_sdf};
use fdsm::shape::{Contour as FdsmContour, Shape};
use fdsm::transform::Transform;
use image::{GrayImage, ImageFormat, RgbImage, Rgba, RgbaImage};
use nalgebra::{Affine2, Similarity2, Vector2};
use rect_packer::{Config as PackerConfig, Packer};
use serde::Serialize;
use std::io::Cursor;
use std::path::Path;
use ttf_parser::{Face, OutlineBuilder};

use crate::atlas::bitmap::{collect_export_codepoints, write_atlas_texture, AtlasPreviewOutput};
use crate::error::{Result, SaraForgeError};
use crate::project::{AtlasTextureFormat, ExportTarget, SaraForgeProject};

#[derive(Debug, Serialize)]
pub struct TmpFaceInfo {
    pub family_name: String,
    pub style_name: String,
    pub point_size: u32,
    pub scale: f32,
    pub line_height: f32,
    pub ascent_line: f32,
    pub baseline: f32,
    pub descent_line: f32,
}

#[derive(Debug, Serialize)]
pub struct TmpGlyphMetric {
    pub width: f32,
    pub height: f32,
    pub horizontal_bearing_x: f32,
    pub horizontal_bearing_y: f32,
    pub horizontal_advance: f32,
}

#[derive(Debug, Serialize)]
pub struct TmpGlyphEntry {
    pub index: usize,
    pub unicode: u32,
    pub atlas_x: u32,
    pub atlas_y: u32,
    pub atlas_width: u32,
    pub atlas_height: u32,
    pub metrics: TmpGlyphMetric,
}

#[derive(Debug, Serialize)]
pub struct SdfAtlasMetadata {
    pub mode: String,
    pub spread_px: f32,
    pub atlas_width: u32,
    pub atlas_height: u32,
    pub face_info: TmpFaceInfo,
    pub glyphs: Vec<TmpGlyphEntry>,
}

struct FdsmShapeBuilder {
    contours: Vec<FdsmContour>,
    current: Vec<FdsmSegment>,
    last: FdsmPoint,
    start: FdsmPoint,
}

impl FdsmShapeBuilder {
    fn new() -> Self {
        Self {
            contours: Vec::new(),
            current: Vec::new(),
            last: FdsmPoint::new(0.0, 0.0),
            start: FdsmPoint::new(0.0, 0.0),
        }
    }
}

impl OutlineBuilder for FdsmShapeBuilder {
    fn move_to(&mut self, x: f32, y: f32) {
        if !self.current.is_empty() {
            self.contours.push(FdsmContour {
                segments: std::mem::take(&mut self.current),
            });
        }
        let p = FdsmPoint::new(x as f64, y as f64);
        self.start = p;
        self.last = p;
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let p = FdsmPoint::new(x as f64, y as f64);
        if (p - self.last).norm() > 1e-4 {
            self.current.push(FdsmSegment::line(self.last, p));
            self.last = p;
        }
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let c = FdsmPoint::new(x1 as f64, y1 as f64);
        let p = FdsmPoint::new(x as f64, y as f64);
        if (p - self.last).norm() > 1e-4 || (c - self.last).norm() > 1e-4 {
            self.current.push(FdsmSegment::quad(self.last, c, p));
            self.last = p;
        }
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let c1 = FdsmPoint::new(x1 as f64, y1 as f64);
        let c2 = FdsmPoint::new(x2 as f64, y2 as f64);
        let p = FdsmPoint::new(x as f64, y as f64);
        self.current.push(FdsmSegment::cubic(self.last, c1, c2, p));
        self.last = p;
    }

    fn close(&mut self) {
        if (self.start - self.last).norm() > 1e-4 {
            self.current.push(FdsmSegment::line(self.last, self.start));
        }
        if !self.current.is_empty() {
            self.contours.push(FdsmContour {
                segments: std::mem::take(&mut self.current),
            });
        }
    }
}

pub struct BuiltSdfAtlas {
    pub image: RgbaImage,
    pub metadata: SdfAtlasMetadata,
}

pub fn build_sdf_atlas(
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
    msdf: bool,
) -> Result<BuiltSdfAtlas> {
    let face = Face::parse(ttf_bytes, 0)
        .map_err(|e| SaraForgeError::Atlas(format!("Invalid compiled font for SDF: {e}")))?;

    let upem = face.units_per_em().max(1) as f64;
    let px_size = target.font_size.max(12) as f64;
    let scale = px_size / upem;
    let range = (target.sdf_spread as f64).clamp(2.0, 24.0);

    let codepoints = collect_export_codepoints(target.charset, project, &face);
    let page_dim = target.atlas_size.clamp(256, 4096);
    let mut atlas = RgbaImage::from_pixel(page_dim, page_dim, Rgba([0, 0, 0, 255]));
    let mut packer = Packer::new(PackerConfig {
        width: page_dim as i32,
        height: page_dim as i32,
        border_padding: 2,
        rectangle_padding: 3,
    });

    let mut glyphs = Vec::new();

    for (idx, cp) in codepoints.into_iter().enumerate() {
        let Some(ch) = char::from_u32(cp) else {
            continue;
        };
        let Some(gid) = face.glyph_index(ch) else {
            continue;
        };
        let adv = face.glyph_hor_advance(gid).unwrap_or(0) as f64 * scale;

        let mut builder = FdsmShapeBuilder::new();
        let bbox = face.outline_glyph(gid, &mut builder);
        let Some(bb) = bbox else {
            glyphs.push(TmpGlyphEntry {
                index: idx,
                unicode: cp,
                atlas_x: 0,
                atlas_y: 0,
                atlas_width: 0,
                atlas_height: 0,
                metrics: TmpGlyphMetric {
                    width: 0.0,
                    height: 0.0,
                    horizontal_bearing_x: 0.0,
                    horizontal_bearing_y: 0.0,
                    horizontal_advance: adv as f32,
                },
            });
            continue;
        };

        if builder.contours.is_empty() {
            continue;
        }

        let gw = (((bb.x_max - bb.x_min) as f64 * scale) + 2.0 * range).ceil().max(4.0) as u32;
        let gh = (((bb.y_max - bb.y_min) as f64 * scale) + 2.0 * range).ceil().max(4.0) as u32;

        let Some(rect) = packer.pack(gw as i32, gh as i32, false) else {
            return Err(SaraForgeError::Atlas(format!(
                "SDF atlas {}x{} is full at glyph U+{cp:04X}. Increase Atlas Size or decrease Font Size.",
                page_dim, page_dim
            )));
        };

        let mut shape = Shape {
            contours: builder.contours,
        };
        let tx = range - (bb.x_min as f64 * scale);
        let ty = range - (bb.y_min as f64 * scale);
        let xform = nalgebra::convert::<_, Affine2<f64>>(Similarity2::new(
            Vector2::new(tx, ty),
            0.0,
            scale,
        ));
        shape.transform(&xform);

        let rx = rect.x as u32;
        let ry = rect.y as u32;

        if msdf {
            let colored = Shape::edge_coloring_simple(shape, 0.03, 0x5A2A_F09E);
            let prepared = colored.prepare();
            let mut rgb = RgbImage::new(gw, gh);
            generate_msdf(&prepared, range, &mut rgb);
            correct_sign_msdf(&mut rgb, &prepared, FillRule::Nonzero);
            // Flip vertically so atlas Y=0 is top
            for y in 0..gh {
                for x in 0..gw {
                    let p = rgb.get_pixel(x, gh - 1 - y);
                    atlas.put_pixel(rx + x, ry + y, Rgba([p.0[0], p.0[1], p.0[2], 255]));
                }
            }
        } else {
            let prepared = shape.prepare();
            let mut luma = GrayImage::new(gw, gh);
            generate_sdf(&prepared, range, &mut luma);
            correct_sign_sdf(&mut luma, &prepared, FillRule::Nonzero);
            for y in 0..gh {
                for x in 0..gw {
                    let v = luma.get_pixel(x, gh - 1 - y).0[0];
                    atlas.put_pixel(rx + x, ry + y, Rgba([v, v, v, v]));
                }
            }
        }

        glyphs.push(TmpGlyphEntry {
            index: idx,
            unicode: cp,
            atlas_x: rx,
            atlas_y: ry,
            atlas_width: gw,
            atlas_height: gh,
            metrics: TmpGlyphMetric {
                width: (bb.x_max - bb.x_min) as f32 * scale as f32,
                height: (bb.y_max - bb.y_min) as f32 * scale as f32,
                horizontal_bearing_x: bb.x_min as f32 * scale as f32,
                horizontal_bearing_y: bb.y_max as f32 * scale as f32,
                horizontal_advance: adv as f32,
            },
        });
    }

    let asc = face.ascender() as f32 * scale as f32;
    let desc = face.descender() as f32 * scale as f32;

    Ok(BuiltSdfAtlas {
        image: atlas,
        metadata: SdfAtlasMetadata {
            mode: if msdf { "msdf" } else { "sdf" }.into(),
            spread_px: range as f32,
            atlas_width: page_dim,
            atlas_height: page_dim,
            face_info: TmpFaceInfo {
                family_name: project.family_name.clone(),
                style_name: project.style_name.clone(),
                point_size: target.font_size,
                scale: 1.0,
                line_height: (asc - desc) * 1.2,
                ascent_line: asc,
                baseline: 0.0,
                descent_line: desc,
            },
            glyphs,
        },
    })
}

pub fn preview_sdf_atlas(
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
    msdf: bool,
) -> Result<AtlasPreviewOutput> {
    let built = build_sdf_atlas(ttf_bytes, project, target, msdf)?;
    let mut buf = Vec::new();
    built
        .image
        .write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
        .map_err(|e| SaraForgeError::Atlas(format!("SDF preview PNG failed: {e}")))?;
    Ok(AtlasPreviewOutput {
        page_count: 1,
        page_width: built.metadata.atlas_width,
        page_height: built.metadata.atlas_height,
        glyph_count: built.metadata.glyphs.len(),
        pages_base64: vec![base64::engine::general_purpose::STANDARD.encode(buf)],
    })
}

pub fn export_sdf_files(
    out_dir: &Path,
    stem: &str,
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
    msdf: bool,
) -> Result<Vec<String>> {
    std::fs::create_dir_all(out_dir).map_err(|e| SaraForgeError::Io {
        path: out_dir.display().to_string(),
        source: e,
    })?;

    let built = build_sdf_atlas(ttf_bytes, project, target, msdf)?;
    let ext = match target.texture_format {
        AtlasTextureFormat::Png => "png",
        AtlasTextureFormat::Tga => "tga",
        AtlasTextureFormat::Dds => "dds",
    };
    let tex_path = out_dir.join(format!("{stem}.{ext}"));
    write_atlas_texture(&tex_path, &built.image, target.texture_format)?;

    let json_path = out_dir.join(format!("{stem}_tmp.json"));
    let json = serde_json::to_string_pretty(&built.metadata)?;
    std::fs::write(&json_path, json).map_err(|e| SaraForgeError::Io {
        path: json_path.display().to_string(),
        source: e,
    })?;

    Ok(vec![
        tex_path.display().to_string(),
        json_path.display().to_string(),
    ])
}
