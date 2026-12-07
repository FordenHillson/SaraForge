use base64::Engine;
use ddsfile::{AlphaMode, D3D10ResourceDimension, Dds, DxgiFormat, NewDxgiParams};
use image::{ImageFormat, Rgba, RgbaImage};
use rect_packer::{Config as PackerConfig, Packer};
use serde::Serialize;
use std::collections::BTreeSet;
use std::io::Cursor;
use std::path::Path;
use swash::scale::{Render, ScaleContext, Source};
use swash::zeno::Format;
use swash::FontRef as SwashFontRef;
use ttf_parser::Face;

use crate::atlas::effects::{extrude_rect_edges, render_glyph_with_effects};
use crate::error::{Result, SaraForgeError};
use crate::project::{
    AtlasTextureFormat, BmFontDescriptorFormat, CharsetSelection, ExportTarget, SaraForgeProject,
};
use crate::slots::PUA_SPECS;

#[derive(Debug, Clone)]
pub struct PackedGlyphMetric {
    pub id: u32,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub xoffset: i32,
    pub yoffset: i32,
    pub xadvance: i32,
    pub page: u32,
}

#[derive(Debug, Serialize)]
pub struct AtlasPreviewOutput {
    pub page_count: usize,
    pub page_width: u32,
    pub page_height: u32,
    pub glyph_count: usize,
    pub pages_base64: Vec<String>,
}

pub fn collect_export_codepoints(
    charset: CharsetSelection,
    project: &SaraForgeProject,
    face: &Face<'_>,
) -> Vec<u32> {
    let mut set = BTreeSet::new();
    let add_ascii = |s: &mut BTreeSet<u32>| {
        for cp in 0x0020..=0x007E {
            s.insert(cp);
        }
        for cp in [0x2013u32, 0x2014, 0x2026, 0x00A9, 0x2122] {
            s.insert(cp);
        }
    };
    let add_thai = |s: &mut BTreeSet<u32>| {
        for cp in 0x0E01..=0x0E3A {
            s.insert(cp);
        }
        for cp in 0x0E3F..=0x0E5B {
            s.insert(cp);
        }
    };
    let add_pua = |s: &mut BTreeSet<u32>| {
        for spec in PUA_SPECS {
            s.insert(project.thai_fix.pua_base + spec.offset);
        }
    };

    match charset {
        CharsetSelection::EnglishOnly => add_ascii(&mut set),
        CharsetSelection::ThaiOnly => add_thai(&mut set),
        CharsetSelection::ThaiAndEnglish => {
            add_ascii(&mut set);
            add_thai(&mut set);
        }
        CharsetSelection::ThaiEngPlusPua => {
            add_ascii(&mut set);
            add_thai(&mut set);
            add_pua(&mut set);
        }
        CharsetSelection::ProjectUsedOnly => {
            add_ascii(&mut set);
            for &cp in project.glyph_overrides.keys() {
                set.insert(cp);
            }
            for &cp in &project.custom_codepoints {
                set.insert(cp);
            }
            add_thai(&mut set);
            if project.thai_fix.enable_pua {
                add_pua(&mut set);
            }
        }
    }
    for &cp in &project.custom_codepoints {
        set.insert(cp);
    }

    set.into_iter()
        .filter(|&cp| char::from_u32(cp).and_then(|c| face.glyph_index(c)).is_some())
        .collect()
}

pub struct BuiltBitmapAtlas {
    pub pages: Vec<RgbaImage>,
    pub glyphs: Vec<PackedGlyphMetric>,
    pub line_height: i32,
    pub base: i32,
}

pub fn build_bmfont_atlas(
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
) -> Result<BuiltBitmapAtlas> {
    let swash_font = SwashFontRef::from_index(ttf_bytes, 0)
        .ok_or_else(|| SaraForgeError::Atlas("Failed to parse compiled TTF in swash.".into()))?;
    let face = Face::parse(ttf_bytes, 0)
        .map_err(|e| SaraForgeError::Atlas(format!("Failed to parse compiled TTF: {e}")))?;

    let font_size = target.font_size.max(8) as f32;
    let upem = face.units_per_em().max(1) as f32;
    let scale = font_size / upem;
    let ascender_px = (face.ascender() as f32 * scale).round() as i32;
    let descender_px = (face.descender() as f32 * scale).round() as i32;
    let line_height = (ascender_px - descender_px).max(target.font_size as i32);

    let codepoints = collect_export_codepoints(target.charset, project, &face);
    let mut ctx = ScaleContext::new();
    let mut scaler = ctx
        .builder(swash_font)
        .size(font_size)
        .hint(!target.crisp_pixel)
        .build();

    struct RenderedSprite {
        cp: u32,
        img: RgbaImage,
        xoffset: i32,
        yoffset: i32,
        xadvance: i32,
    }

    let mut sprites: Vec<RenderedSprite> = Vec::with_capacity(codepoints.len());
    for cp in codepoints {
        let Some(ch) = char::from_u32(cp) else {
            continue;
        };
        let Some(gid) = face.glyph_index(ch) else {
            continue;
        };
        let adv_px = (face.glyph_hor_advance(gid).unwrap_or(0) as f32 * scale).round() as i32;

        if let Some(rendered) = Render::new(&[Source::Outline])
            .format(Format::Alpha)
            .render(&mut scaler, gid.0)
        {
            let gw = rendered.placement.width;
            let gh = rendered.placement.height;
            if gw > 0 && gh > 0 {
                let (eff_img, pad_l, pad_t) =
                    render_glyph_with_effects(&rendered.data, gw, gh, &target.effects);
                sprites.push(RenderedSprite {
                    cp,
                    img: eff_img,
                    xoffset: rendered.placement.left - pad_l,
                    yoffset: ascender_px - rendered.placement.top - pad_t,
                    xadvance: adv_px,
                });
                continue;
            }
        }

        // Empty / whitespace / zero-width glyph
        sprites.push(RenderedSprite {
            cp,
            img: RgbaImage::new(0, 0),
            xoffset: 0,
            yoffset: 0,
            xadvance: adv_px,
        });
    }

    let page_dim = target.atlas_size.clamp(256, 4096);
    let border_pad = (target.effects.padding + target.effects.extrude).max(1) as i32;
    let rect_pad = (target.effects.padding + target.effects.extrude * 2).max(2) as i32;

    let mut pages: Vec<RgbaImage> = Vec::new();
    let mut packers: Vec<Packer> = Vec::new();
    let new_packer = || {
        Packer::new(PackerConfig {
            width: page_dim as i32,
            height: page_dim as i32,
            border_padding: border_pad,
            rectangle_padding: rect_pad,
        })
    };

    pages.push(RgbaImage::from_pixel(page_dim, page_dim, Rgba([0, 0, 0, 0])));
    packers.push(new_packer());

    let mut packed_metrics = Vec::with_capacity(sprites.len());
    for sp in sprites {
        if sp.img.width() == 0 || sp.img.height() == 0 {
            packed_metrics.push(PackedGlyphMetric {
                id: sp.cp,
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                xoffset: sp.xoffset,
                yoffset: sp.yoffset,
                xadvance: sp.xadvance,
                page: 0,
            });
            continue;
        }

        let rw = sp.img.width() as i32;
        let rh = sp.img.height() as i32;
        if rw + border_pad * 2 > page_dim as i32 || rh + border_pad * 2 > page_dim as i32 {
            return Err(SaraForgeError::Atlas(format!(
                "Glyph U+{:04X} ({rw}x{rh}) exceeds atlas page size {page_dim}x{page_dim}. Increase Atlas Size or reduce Font Size.",
                sp.cp
            )));
        }

        let mut placed = None;
        for (p_idx, packer) in packers.iter_mut().enumerate() {
            if let Some(rect) = packer.pack(rw, rh, false) {
                placed = Some((p_idx, rect));
                break;
            }
        }
        let (page_idx, rect) = match placed {
            Some(v) => v,
            None => {
                pages.push(RgbaImage::from_pixel(page_dim, page_dim, Rgba([0, 0, 0, 0])));
                let mut np = new_packer();
                let rect = np
                    .pack(rw, rh, false)
                    .ok_or_else(|| SaraForgeError::Atlas("Failed to pack glyph into new atlas page.".into()))?;
                packers.push(np);
                (pages.len() - 1, rect)
            }
        };

        let page_img = &mut pages[page_idx];
        let rx = rect.x as u32;
        let ry = rect.y as u32;
        for y in 0..sp.img.height() {
            for x in 0..sp.img.width() {
                page_img.put_pixel(rx + x, ry + y, *sp.img.get_pixel(x, y));
            }
        }
        extrude_rect_edges(page_img, rx, ry, sp.img.width(), sp.img.height(), target.effects.extrude);

        packed_metrics.push(PackedGlyphMetric {
            id: sp.cp,
            x: rx,
            y: ry,
            width: sp.img.width(),
            height: sp.img.height(),
            xoffset: sp.xoffset,
            yoffset: sp.yoffset,
            xadvance: sp.xadvance,
            page: page_idx as u32,
        });
    }

    Ok(BuiltBitmapAtlas {
        pages,
        glyphs: packed_metrics,
        line_height,
        base: ascender_px,
    })
}

pub fn preview_bmfont_atlas(
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
) -> Result<AtlasPreviewOutput> {
    let built = build_bmfont_atlas(ttf_bytes, project, target)?;
    let mut pages_base64 = Vec::with_capacity(built.pages.len());
    for p in &built.pages {
        let mut buf = Vec::new();
        p.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .map_err(|e| SaraForgeError::Atlas(format!("PNG preview encode failed: {e}")))?;
        pages_base64.push(base64::engine::general_purpose::STANDARD.encode(buf));
    }
    Ok(AtlasPreviewOutput {
        page_count: built.pages.len(),
        page_width: built.pages.first().map(|p| p.width()).unwrap_or(0),
        page_height: built.pages.first().map(|p| p.height()).unwrap_or(0),
        glyph_count: built.glyphs.len(),
        pages_base64,
    })
}

pub fn export_bmfont_files(
    out_dir: &Path,
    stem: &str,
    ttf_bytes: &[u8],
    project: &SaraForgeProject,
    target: &ExportTarget,
) -> Result<Vec<String>> {
    std::fs::create_dir_all(out_dir).map_err(|e| SaraForgeError::Io {
        path: out_dir.display().to_string(),
        source: e,
    })?;

    let built = build_bmfont_atlas(ttf_bytes, project, target)?;
    let ext = match target.texture_format {
        AtlasTextureFormat::Png => "png",
        AtlasTextureFormat::Tga => "tga",
        AtlasTextureFormat::Dds => "dds",
    };

    let mut page_names = Vec::with_capacity(built.pages.len());
    let mut created_files = Vec::new();

    for (idx, page) in built.pages.iter().enumerate() {
        let fname = format!("{stem}_{idx}.{ext}");
        let fpath = out_dir.join(&fname);
        write_atlas_texture(&fpath, page, target.texture_format)?;
        page_names.push(fname);
        created_files.push(fpath.display().to_string());
    }

    let fnt_path = out_dir.join(format!("{stem}.fnt"));
    let pw = built.pages.first().map(|p| p.width()).unwrap_or(target.atlas_size);
    let ph = built.pages.first().map(|p| p.height()).unwrap_or(target.atlas_size);

    match target.bmfont_format {
        BmFontDescriptorFormat::Text => {
            let txt = format_bmfont_text(
                &project.family_name,
                target.font_size,
                built.line_height,
                built.base,
                pw,
                ph,
                &page_names,
                &built.glyphs,
                target.effects.padding,
            );
            std::fs::write(&fnt_path, txt).map_err(|e| SaraForgeError::Io {
                path: fnt_path.display().to_string(),
                source: e,
            })?;
        }
        BmFontDescriptorFormat::Xml => {
            let xml = format_bmfont_xml(
                &project.family_name,
                target.font_size,
                built.line_height,
                built.base,
                pw,
                ph,
                &page_names,
                &built.glyphs,
                target.effects.padding,
            );
            std::fs::write(&fnt_path, xml).map_err(|e| SaraForgeError::Io {
                path: fnt_path.display().to_string(),
                source: e,
            })?;
        }
        BmFontDescriptorFormat::Binary => {
            let bin = format_bmfont_binary(
                &project.family_name,
                target.font_size,
                built.line_height,
                built.base,
                pw,
                ph,
                &page_names,
                &built.glyphs,
                target.effects.padding,
            );
            std::fs::write(&fnt_path, bin).map_err(|e| SaraForgeError::Io {
                path: fnt_path.display().to_string(),
                source: e,
            })?;
        }
    }
    created_files.push(fnt_path.display().to_string());

    Ok(created_files)
}

pub fn write_atlas_texture(path: &Path, img: &RgbaImage, fmt: AtlasTextureFormat) -> Result<()> {
    match fmt {
        AtlasTextureFormat::Png => img
            .save_with_format(path, ImageFormat::Png)
            .map_err(|e| SaraForgeError::Atlas(format!("Failed writing PNG '{}': {e}", path.display()))),
        AtlasTextureFormat::Tga => img
            .save_with_format(path, ImageFormat::Tga)
            .map_err(|e| SaraForgeError::Atlas(format!("Failed writing TGA '{}': {e}", path.display()))),
        AtlasTextureFormat::Dds => {
            let mut dds = Dds::new_dxgi(NewDxgiParams {
                height: img.height(),
                width: img.width(),
                depth: None,
                format: DxgiFormat::R8G8B8A8_UNorm,
                mipmap_levels: Some(1),
                array_layers: None,
                caps2: None,
                is_cubemap: false,
                resource_dimension: D3D10ResourceDimension::Texture2D,
                alpha_mode: AlphaMode::Straight,
            })
            .map_err(|e| SaraForgeError::Atlas(format!("Failed constructing DDS header: {e}")))?;
            dds.data = img.as_raw().clone();
            let mut file = std::fs::File::create(path).map_err(|e| SaraForgeError::Io {
                path: path.display().to_string(),
                source: e,
            })?;
            dds.write(&mut file)
                .map_err(|e| SaraForgeError::Atlas(format!("Failed writing DDS '{}': {e}", path.display())))?;
            Ok(())
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn format_bmfont_text(
    face: &str,
    size: u32,
    line_height: i32,
    base: i32,
    scale_w: u32,
    scale_h: u32,
    pages: &[String],
    glyphs: &[PackedGlyphMetric],
    pad: u32,
) -> String {
    let mut s = format!(
        "info face=\"{face}\" size={size} bold=0 italic=0 charset=\"\" unicode=1 stretchH=100 smooth=1 aa=1 padding={pad},{pad},{pad},{pad} spacing=1,1 outline=0\n\
         common lineHeight={line_height} base={base} scaleW={scale_w} scaleH={scale_h} pages={} packed=0 alphaChnl=0 redChnl=4 greenChnl=4 blueChnl=4\n",
        pages.len()
    );
    for (idx, p) in pages.iter().enumerate() {
        s.push_str(&format!("page id={idx} file=\"{p}\"\n"));
    }
    s.push_str(&format!("chars count={}\n", glyphs.len()));
    for g in glyphs {
        s.push_str(&format!(
            "char id={} x={} y={} width={} height={} xoffset={} yoffset={} xadvance={} page={} chnl=15\n",
            g.id, g.x, g.y, g.width, g.height, g.xoffset, g.yoffset, g.xadvance, g.page
        ));
    }
    s
}

#[allow(clippy::too_many_arguments)]
fn format_bmfont_xml(
    face: &str,
    size: u32,
    line_height: i32,
    base: i32,
    scale_w: u32,
    scale_h: u32,
    pages: &[String],
    glyphs: &[PackedGlyphMetric],
    pad: u32,
) -> String {
    let mut s = format!(
        "<?xml version=\"1.0\"?>\n<font>\n  <info face=\"{face}\" size=\"{size}\" bold=\"0\" italic=\"0\" charset=\"\" unicode=\"1\" stretchH=\"100\" smooth=\"1\" aa=\"1\" padding=\"{pad},{pad},{pad},{pad}\" spacing=\"1,1\" outline=\"0\"/>\n  <common lineHeight=\"{line_height}\" base=\"{base}\" scaleW=\"{scale_w}\" scaleH=\"{scale_h}\" pages=\"{}\" packed=\"0\" alphaChnl=\"0\" redChnl=\"4\" greenChnl=\"4\" blueChnl=\"4\"/>\n  <pages>\n",
        pages.len()
    );
    for (idx, p) in pages.iter().enumerate() {
        s.push_str(&format!("    <page id=\"{idx}\" file=\"{p}\" />\n"));
    }
    s.push_str(&format!("  </pages>\n  <chars count=\"{}\">\n", glyphs.len()));
    for g in glyphs {
        s.push_str(&format!(
            "    <char id=\"{}\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" xoffset=\"{}\" yoffset=\"{}\" xadvance=\"{}\" page=\"{}\" chnl=\"15\" />\n",
            g.id, g.x, g.y, g.width, g.height, g.xoffset, g.yoffset, g.xadvance, g.page
        ));
    }
    s.push_str("  </chars>\n</font>\n");
    s
}

#[allow(clippy::too_many_arguments)]
fn format_bmfont_binary(
    face: &str,
    size: u32,
    line_height: i32,
    base: i32,
    scale_w: u32,
    scale_h: u32,
    pages: &[String],
    glyphs: &[PackedGlyphMetric],
    pad: u32,
) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(b"BMF\x03");

    // Block 1: info
    let mut b1 = Vec::new();
    b1.extend_from_slice(&(size as i16).to_le_bytes());
    b1.push(0x40); // unicode=1
    b1.push(0); // charset
    b1.extend_from_slice(&100u16.to_le_bytes()); // stretchH
    b1.push(1); // aa
    let p8 = pad.min(255) as u8;
    b1.extend_from_slice(&[p8, p8, p8, p8]);
    b1.extend_from_slice(&[1, 1]); // spacing
    b1.push(0); // outline
    b1.extend_from_slice(face.as_bytes());
    b1.push(0);
    push_bmf_block(&mut buf, 1, &b1);

    // Block 2: common
    let mut b2 = Vec::new();
    b2.extend_from_slice(&(line_height as u16).to_le_bytes());
    b2.extend_from_slice(&(base as u16).to_le_bytes());
    b2.extend_from_slice(&(scale_w as u16).to_le_bytes());
    b2.extend_from_slice(&(scale_h as u16).to_le_bytes());
    b2.extend_from_slice(&(pages.len() as u16).to_le_bytes());
    b2.push(0); // bitField
    b2.extend_from_slice(&[0, 4, 4, 4]);
    push_bmf_block(&mut buf, 2, &b2);

    // Block 3: pages
    let mut b3 = Vec::new();
    for p in pages {
        b3.extend_from_slice(p.as_bytes());
        b3.push(0);
    }
    push_bmf_block(&mut buf, 3, &b3);

    // Block 4: chars (20 bytes each)
    let mut b4 = Vec::with_capacity(glyphs.len() * 20);
    for g in glyphs {
        b4.extend_from_slice(&g.id.to_le_bytes());
        b4.extend_from_slice(&(g.x as u16).to_le_bytes());
        b4.extend_from_slice(&(g.y as u16).to_le_bytes());
        b4.extend_from_slice(&(g.width as u16).to_le_bytes());
        b4.extend_from_slice(&(g.height as u16).to_le_bytes());
        b4.extend_from_slice(&(g.xoffset as i16).to_le_bytes());
        b4.extend_from_slice(&(g.yoffset as i16).to_le_bytes());
        b4.extend_from_slice(&(g.xadvance as i16).to_le_bytes());
        b4.push(g.page as u8);
        b4.push(15); // chnl
    }
    push_bmf_block(&mut buf, 4, &b4);

    buf
}

fn push_bmf_block(out: &mut Vec<u8>, id: u8, payload: &[u8]) {
    out.push(id);
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
}
