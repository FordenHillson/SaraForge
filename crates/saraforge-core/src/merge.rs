use std::collections::BTreeMap;
use std::path::Path;
use ttf_parser::Face;
use write_fonts::read::tables::glyf::CurvePoint;
use write_fonts::tables::cmap::Cmap;
use write_fonts::tables::glyf::{Bbox, Contour, GlyfLocaBuilder, Glyph, SimpleGlyph};
use write_fonts::tables::head::{Flags as HeadFlags, Head, MacStyle};
use write_fonts::tables::hhea::Hhea;
use write_fonts::tables::hmtx::{Hmtx, LongMetric};
use write_fonts::tables::maxp::Maxp;
use write_fonts::tables::name::{Name, NameRecord};
use write_fonts::tables::os2::{Os2, SelectionFlags};
use write_fonts::tables::post::Post;
use write_fonts::types::{FWord, Fixed, LongDateTime, NameId, UfWord};
use write_fonts::FontBuilder;

use crate::error::{Result, SaraForgeError};
use crate::font_io::{collect_supported_codepoints, extract_glyph_from_face, read_font_bytes};
use crate::glyph_convert::{ensure_truetype_winding, pixel_bitmap_to_contours};
use crate::metrics::{analyze_safe_zone, SafeZoneReport};
use crate::project::{EditableGlyph, GlyphContour, GlyphOrigin, PathPoint, SafeZoneMode, SaraForgeProject};
use crate::slots::default_codepoint_list;
use crate::thai::classes::{is_combining_mark, is_thai_block};
use crate::thai::opentype::build_thai_opentype_tables;
use crate::thai::pua::generate_pua_glyphs;

pub struct CompiledFontOutput {
    pub bytes: Vec<u8>,
    pub glyph_count: usize,
    pub visible_glyph_count: usize,
    pub safe_zone: SafeZoneReport,
    pub glyph_map: BTreeMap<u32, EditableGlyph>,
}

pub struct FontSourceBytes<'a> {
    pub base: Option<(&'a [u8], u32)>,
    pub thai: Option<(&'a [u8], u32)>,
    pub fallback: Option<(&'a [u8], u32)>,
}

pub fn load_project_sources(project: &SaraForgeProject) -> Result<(Option<Vec<u8>>, Option<Vec<u8>>, Option<Vec<u8>>)> {
    let base = match project.sources.base_font {
        Some(ref s) if !s.path.is_empty() => Some(read_font_bytes(Path::new(&s.path))?),
        _ => None,
    };
    let thai = match project.sources.thai_font {
        Some(ref s) if !s.path.is_empty() => Some(read_font_bytes(Path::new(&s.path))?),
        _ => None,
    };
    let fallback = match project.sources.fallback_font {
        Some(ref s) if !s.path.is_empty() => Some(read_font_bytes(Path::new(&s.path))?),
        _ => None,
    };
    Ok((base, thai, fallback))
}

/// Compile a SaraForgeProject into a complete TrueType `.ttf` binary with merged Thai + English glyphs,
/// optional OpenType GDEF/GSUB/GPOS, and optional Thai PUA glyphs.
pub fn compile_project_ttf(
    project: &SaraForgeProject,
    sources: FontSourceBytes<'_>,
) -> Result<CompiledFontOutput> {
    let base_face = sources
        .base
        .and_then(|(b, idx)| Face::parse(b, idx).ok());
    let thai_face = sources
        .thai
        .and_then(|(b, idx)| Face::parse(b, idx).ok());
    let fallback_face = sources
        .fallback
        .and_then(|(b, idx)| Face::parse(b, idx).ok());

    // Collect candidate codepoints from all sources + default slot catalog + overrides
    let mut all_cps: BTreeMap<u32, ()> = BTreeMap::new();
    for (cp, _) in default_codepoint_list(project.thai_fix.pua_base) {
        if cp < project.thai_fix.pua_base || cp > project.thai_fix.pua_base + 0x1A {
            all_cps.insert(cp, ());
        }
    }
    for &cp in &project.custom_codepoints {
        all_cps.insert(cp, ());
    }
    for &cp in project.glyph_overrides.keys() {
        all_cps.insert(cp, ());
    }
    if let Some(ref f) = base_face {
        for cp in collect_supported_codepoints(f) {
            if cp <= 0xFFFF {
                all_cps.insert(cp, ());
            }
        }
    }
    if let Some(ref f) = thai_face {
        for cp in collect_supported_codepoints(f) {
            if cp <= 0xFFFF {
                all_cps.insert(cp, ());
            }
        }
    }

    let upem = project.units_per_em.max(64);
    let mut glyph_map: BTreeMap<u32, EditableGlyph> = BTreeMap::new();

    for cp in all_cps.into_keys() {
        if let Some(over) = project.glyph_overrides.get(&cp) {
            let mut resolved = over.clone();
            if resolved.contours.is_empty() {
                if let Some(ref bm) = resolved.pixel_bitmap {
                    if !bm.is_empty() {
                        let (contours, adv, lsb) = pixel_bitmap_to_contours(bm, &project.pixel_grid, upem);
                        resolved.contours = contours;
                        if resolved.advance_width == 0 && !is_combining_mark(cp) {
                            resolved.advance_width = adv;
                            resolved.lsb = lsb;
                        }
                    }
                }
            }
            if !resolved.contours.is_empty() {
                ensure_truetype_winding(&mut resolved.contours);
            }
            if is_combining_mark(cp) {
                resolved.advance_width = 0;
            }
            glyph_map.insert(cp, resolved);
            continue;
        }

        let extracted = if is_thai_block(cp) {
            thai_face
                .as_ref()
                .and_then(|f| {
                    extract_glyph_from_face(
                        f,
                        cp,
                        upem,
                        project.metrics.thai_scale,
                        0.0,
                        project.metrics.thai_baseline_offset as f64,
                        project.metrics.thai_advance_scale,
                    )
                })
                .or_else(|| {
                    base_face.as_ref().and_then(|f| {
                        extract_glyph_from_face(
                            f,
                            cp,
                            upem,
                            project.metrics.thai_scale,
                            0.0,
                            project.metrics.thai_baseline_offset as f64,
                            project.metrics.thai_advance_scale,
                        )
                    })
                })
        } else {
            base_face
                .as_ref()
                .and_then(|f| extract_glyph_from_face(f, cp, upem, 1.0, 0.0, 0.0, 1.0))
                .or_else(|| {
                    thai_face.as_ref().and_then(|f| {
                        extract_glyph_from_face(
                            f,
                            cp,
                            upem,
                            project.metrics.thai_scale,
                            0.0,
                            project.metrics.thai_baseline_offset as f64,
                            project.metrics.thai_advance_scale,
                        )
                    })
                })
        }
        .or_else(|| {
            fallback_face
                .as_ref()
                .and_then(|f| extract_glyph_from_face(f, cp, upem, 1.0, 0.0, 0.0, 1.0))
        });

        if let Some(mut g) = extracted {
            if is_combining_mark(cp) {
                g.advance_width = 0;
            }
            // Apply global upper/lower mark shifts if user adjusted them
            if crate::thai::classes::is_upper_vowel(cp) && project.thai_fix.upper_mark_dy != 0 {
                crate::thai::pua::shift_glyph(&mut g, 0.0, project.thai_fix.upper_mark_dy as f64);
            } else if crate::thai::classes::is_lower_vowel(cp) && project.thai_fix.lower_mark_dy != 0 {
                // Keep base lower vowel centered unless safe-zone compressed
            }
            glyph_map.insert(cp, g);
        }
    }

    // Ensure Space (U+0020) and Zero-Width Space (U+200B) exist
    glyph_map.entry(0x0020).or_insert_with(|| EditableGlyph {
        codepoint: 0x0020,
        advance_width: (upem as f64 * 0.28).round() as i32,
        lsb: 0,
        pixel_bitmap: None,
        contours: Vec::new(),
        anchors: Vec::new(),
        origin: GlyphOrigin::Imported,
    });
    glyph_map.entry(0x200B).or_insert_with(|| EditableGlyph {
        codepoint: 0x200B,
        advance_width: 0,
        lsb: 0,
        pixel_bitmap: None,
        contours: Vec::new(),
        anchors: Vec::new(),
        origin: GlyphOrigin::Imported,
    });

    // Generate PUA glyphs (U+F700..=U+F71A or custom base)
    let pua_glyphs = generate_pua_glyphs(project, &glyph_map);
    for (cp, g) in pua_glyphs {
        glyph_map.insert(cp, g);
    }

    // Build ordered glyph list: GID 0 = .notdef, then sorted codepoints
    let mut glyph_order: Vec<u32> = Vec::with_capacity(glyph_map.len() + 1);
    glyph_order.push(0); // .notdef sentinel
    let mut cp_to_gid: BTreeMap<u32, u16> = BTreeMap::new();
    for &cp in glyph_map.keys() {
        let gid = glyph_order.len() as u16;
        cp_to_gid.insert(cp, gid);
        glyph_order.push(cp);
    }

    let mut glyf_loca = GlyfLocaBuilder::new();
    let mut h_metrics: Vec<LongMetric> = Vec::with_capacity(glyph_order.len());
    let mut glyph_names: Vec<String> = Vec::with_capacity(glyph_order.len());

    let mut font_x_min = i16::MAX;
    let mut font_y_min = i16::MAX;
    let mut font_x_max = i16::MIN;
    let mut font_y_max = i16::MIN;
    let mut max_adv = 0u16;
    let mut min_lsb = i16::MAX;
    let mut min_rsb = i16::MAX;
    let mut x_max_extent = i16::MIN;
    let mut max_points = 0u16;
    let mut max_contours = 0u16;

    // Worst Thai vertical excursion tracking
    let mut worst_thai_top = 0i16;
    let mut worst_thai_bottom = 0i16;

    for &cp in &glyph_order {
        if cp == 0 {
            let notdef = build_notdef_glyph(upem);
            let bb = notdef.bbox;
            max_points = max_points.max(8);
            max_contours = max_contours.max(2);
            glyf_loca
                .add_glyph(&notdef)
                .map_err(|e| SaraForgeError::Build(e.to_string()))?;
            let adv = (upem as f64 * 0.55).round() as u16;
            h_metrics.push(LongMetric::new(adv, bb.x_min));
            glyph_names.push(".notdef".into());
            continue;
        }

        let g = &glyph_map[&cp];
        let wf_glyph = editable_to_write_glyph(g);
        let adv_u16 = g.advance_width.clamp(0, u16::MAX as i32) as u16;
        max_adv = max_adv.max(adv_u16);

        let lsb = match wf_glyph.bbox() {
            Some(bb) => {
                font_x_min = font_x_min.min(bb.x_min);
                font_y_min = font_y_min.min(bb.y_min);
                font_x_max = font_x_max.max(bb.x_max);
                font_y_max = font_y_max.max(bb.y_max);
                min_lsb = min_lsb.min(bb.x_min);
                let rsb = (adv_u16 as i32 - bb.x_max as i32).clamp(i16::MIN as i32, i16::MAX as i32) as i16;
                min_rsb = min_rsb.min(rsb);
                x_max_extent = x_max_extent.max(bb.x_max);
                if is_thai_block(cp) || (cp >= project.thai_fix.pua_base && cp <= project.thai_fix.pua_base + 0x1A) {
                    worst_thai_top = worst_thai_top.max(bb.y_max);
                    worst_thai_bottom = worst_thai_bottom.min(bb.y_min);
                }
                bb.x_min
            }
            None => 0,
        };

        if let Glyph::Simple(ref s) = wf_glyph {
            let pts: usize = s.contours.iter().map(|c| c.len()).sum();
            max_points = max_points.max(pts.min(u16::MAX as usize) as u16);
            max_contours = max_contours.max(s.contours.len().min(u16::MAX as usize) as u16);
        }

        glyf_loca
            .add_glyph(&wf_glyph)
            .map_err(|e| SaraForgeError::Build(e.to_string()))?;
        h_metrics.push(LongMetric::new(adv_u16, lsb));
        glyph_names.push(format!("uni{cp:04X}"));
    }

    // Approximate worst stacked Thai height (consonant + upper vowel + tone mark)
    let estimated_stack_top = worst_thai_top.max(
        (upem as f64 * (0.78 * project.metrics.thai_scale + 0.25)) as i16,
    );
    let safe_zone = analyze_safe_zone(&project.metrics, estimated_stack_top, worst_thai_bottom);

    let (eff_ascender, eff_descender) = match project.metrics.safe_zone_mode {
        SafeZoneMode::ExpandMetrics => (
            project.metrics.ascender.max(safe_zone.recommended_ascender),
            project.metrics.descender.min(safe_zone.recommended_descender),
        ),
        _ => (project.metrics.ascender, project.metrics.descender),
    };

    if font_x_min == i16::MAX {
        font_x_min = 0;
        font_y_min = 0;
        font_x_max = upem as i16;
        font_y_max = eff_ascender;
        min_lsb = 0;
        min_rsb = 0;
        x_max_extent = upem as i16;
    }

    let (glyf, loca, loca_format) = glyf_loca.build();
    let index_to_loc_format = match loca_format {
        write_fonts::tables::loca::LocaFormat::Short => 0,
        write_fonts::tables::loca::LocaFormat::Long => 1,
    };

    let head = Head::new(
        Fixed::from_f64(1.0),
        0,
        HeadFlags::BASELINE_AT_Y_0 | HeadFlags::LSB_AT_X_0,
        upem,
        LongDateTime::new(3800000000),
        LongDateTime::new(3800000000),
        font_x_min,
        font_y_min,
        font_x_max,
        font_y_max,
        MacStyle::empty(),
        8,
        index_to_loc_format,
    );

    let hhea = Hhea::new(
        FWord::new(eff_ascender),
        FWord::new(eff_descender),
        FWord::new(project.metrics.line_gap),
        UfWord::new(max_adv),
        FWord::new(min_lsb),
        FWord::new(min_rsb),
        FWord::new(x_max_extent),
        1,
        0,
        0,
        h_metrics.len() as u16,
    );

    let mut maxp = Maxp::new(glyph_order.len() as u16);
    maxp.max_points = Some(max_points);
    maxp.max_contours = Some(max_contours);
    maxp.max_composite_points = Some(0);
    maxp.max_composite_contours = Some(0);
    maxp.max_zones = Some(1);
    maxp.max_twilight_points = Some(0);
    maxp.max_storage = Some(0);
    maxp.max_function_defs = Some(0);
    maxp.max_instruction_defs = Some(0);
    maxp.max_stack_elements = Some(0);
    maxp.max_size_of_instructions = Some(0);
    maxp.max_component_elements = Some(0);
    maxp.max_component_depth = Some(0);

    let hmtx = Hmtx::new(h_metrics, Vec::new());

    let cmap_mappings: Vec<(char, write_fonts::types::GlyphId)> = cp_to_gid
        .iter()
        .filter_map(|(&cp, &gid)| char::from_u32(cp).map(|c| (c, write_fonts::types::GlyphId::from(gid))))
        .collect();
    let cmap = Cmap::from_mappings(cmap_mappings).map_err(|e| SaraForgeError::Build(e.to_string()))?;

    let mut os2 = Os2::default();
    os2.s_typo_ascender = eff_ascender;
    os2.s_typo_descender = eff_descender;
    os2.s_typo_line_gap = project.metrics.line_gap;
    os2.us_win_ascent = eff_ascender.max(0) as u16;
    os2.us_win_descent = (-eff_descender).max(0) as u16;
    os2.fs_selection = SelectionFlags::REGULAR | SelectionFlags::USE_TYPO_METRICS;
    os2.sx_height = Some((upem as f64 * 0.52).round() as i16);
    os2.s_cap_height = Some((upem as f64 * 0.72).round() as i16);
    os2.us_weight_class = 400;
    os2.us_width_class = 5;
    os2.ul_unicode_range_1 = 0x0000_0001; // Basic Latin
    os2.ul_unicode_range_2 = 1 << 24; // Thai bit 56 -> bit 24 of range_2
    os2.ul_code_page_range_1 = Some((1 << 0) | (1 << 16)); // Latin1 + Thai (CP874)
    os2.ul_code_page_range_2 = Some(0);
    os2.us_default_char = Some(0);
    os2.us_break_char = Some(0x0020);
    os2.us_max_context = Some(2);

    let family = if project.family_name.trim().is_empty() {
        "SaraForge Game"
    } else {
        project.family_name.trim()
    };
    let style = if project.style_name.trim().is_empty() {
        "Regular"
    } else {
        project.style_name.trim()
    };
    let full_name = format!("{family} {style}");
    let ps_name: String = full_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let name_records = [
        (NameId::FAMILY_NAME, family.to_string()),
        (NameId::SUBFAMILY_NAME, style.to_string()),
        (NameId::UNIQUE_ID, format!("SaraForge:{ps_name}:1.0")),
        (NameId::FULL_NAME, full_name),
        (NameId::VERSION_STRING, "Version 1.000; SaraForge".to_string()),
        (NameId::POSTSCRIPT_NAME, if ps_name.is_empty() { "SaraForgeGame".into() } else { ps_name }),
    ]
    .into_iter()
    .map(|(id, text)| NameRecord::new(3, 1, 0x0409, id, text.into()))
    .collect();
    let name = Name::new(name_records);

    let post = Post::new_v2(glyph_names.iter().map(String::as_str));

    let layout = build_thai_opentype_tables(project, &glyph_order, &cp_to_gid, &glyph_map);

    let mut fb = FontBuilder::new();
    fb.add_table(&head).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&hhea).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&maxp).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&os2).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&hmtx).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&cmap).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&name).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&post).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&loca).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&glyf).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    fb.add_table(&layout.gdef).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    if let Some(ref gsub) = layout.gsub {
        fb.add_table(gsub).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    }
    if let Some(ref gpos) = layout.gpos {
        fb.add_table(gpos).map_err(|e| SaraForgeError::Build(e.to_string()))?;
    }

    let bytes = fb.build();
    let visible_glyph_count = glyph_map
        .iter()
        .filter(|(&cp, g)| cp != 0x0020 && cp != 0x200B && !g.contours.is_empty())
        .count();
    Ok(CompiledFontOutput {
        bytes,
        glyph_count: glyph_order.len(),
        visible_glyph_count,
        safe_zone,
        glyph_map,
    })
}

fn build_notdef_glyph(upem: u16) -> SimpleGlyph {
    let w = (upem as f64 * 0.48).round();
    let h = (upem as f64 * 0.72).round();
    let t = (upem as f64 * 0.06).round();
    let x0 = (upem as f64 * 0.05).round();
    let mut contours = vec![
        GlyphContour {
            points: vec![
                PathPoint { x: x0, y: 0.0, on_curve: true },
                PathPoint { x: x0, y: h, on_curve: true },
                PathPoint { x: x0 + w, y: h, on_curve: true },
                PathPoint { x: x0 + w, y: 0.0, on_curve: true },
            ],
        },
        GlyphContour {
            points: vec![
                PathPoint { x: x0 + t, y: t, on_curve: true },
                PathPoint { x: x0 + w - t, y: t, on_curve: true },
                PathPoint { x: x0 + w - t, y: h - t, on_curve: true },
                PathPoint { x: x0 + t, y: h - t, on_curve: true },
            ],
        },
    ];
    ensure_truetype_winding(&mut contours);
    contours_to_simple_glyph(&contours)
}

fn editable_to_write_glyph(g: &EditableGlyph) -> Glyph {
    if g.contours.is_empty() {
        return Glyph::Empty;
    }
    let sg = contours_to_simple_glyph(&g.contours);
    if sg.contours.is_empty() {
        Glyph::Empty
    } else {
        Glyph::Simple(sg)
    }
}

fn contours_to_simple_glyph(contours_in: &[GlyphContour]) -> SimpleGlyph {
    let mut contours = Vec::new();
    let mut x_min = i16::MAX;
    let mut y_min = i16::MAX;
    let mut x_max = i16::MIN;
    let mut y_max = i16::MIN;

    for c in contours_in {
        if c.points.len() < 3 {
            continue;
        }
        let mut pts = Vec::with_capacity(c.points.len());
        for p in &c.points {
            let x = p.x.round().clamp(i16::MIN as f64, i16::MAX as f64) as i16;
            let y = p.y.round().clamp(i16::MIN as f64, i16::MAX as f64) as i16;
            x_min = x_min.min(x);
            y_min = y_min.min(y);
            x_max = x_max.max(x);
            y_max = y_max.max(y);
            pts.push(CurvePoint::new(x, y, p.on_curve));
        }
        contours.push(Contour::from(pts));
    }

    if contours.is_empty() {
        return SimpleGlyph::default();
    }

    SimpleGlyph {
        bbox: Bbox {
            x_min,
            y_min,
            x_max,
            y_max,
        },
        contours,
        instructions: Vec::new(),
        overlaps: false,
    }
}
