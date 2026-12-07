use image::{ImageFormat, Rgba, RgbaImage};
use rustybuzz::{Face as BuzzFace, UnicodeBuffer};
use saraforge_core::atlas::bitmap::{export_bmfont_files, preview_bmfont_atlas};
use saraforge_core::atlas::sdf::export_sdf_files;
use saraforge_core::batch::run_batch_export;
use saraforge_core::bridge::{
    export_bridge_png_512, export_bridge_png_pixel, export_bridge_svg, import_bridge_png_512,
    import_bridge_png_pixel, import_bridge_svg, BridgeGhostSpec,
};
use saraforge_core::coverage::compute_coverage_report;
use saraforge_core::font_io::{collect_supported_codepoints, inspect_font_bytes, list_ttc_faces, read_font_bytes};
use saraforge_core::glyph_convert::{
    compute_glyph_auto_advance, import_bulk_glyph_folder, parse_codepoint_from_filename,
    pixel_bitmap_to_contours, svg_to_contours, trace_image_bytes_to_glyph,
    trace_image_bytes_with_options, TraceOptions,
};
use saraforge_core::merge::{compile_project_ttf, FontSourceBytes};
use saraforge_core::metrics::{analyze_safe_zone, apply_safe_zone_to_project, auto_match_thai_to_english};
use saraforge_core::preview::{render_font_preview, PreviewRenderMode};
use saraforge_core::project::{
    AtlasEffectConfig, AtlasTextureFormat, BmFontDescriptorFormat, CharsetSelection, CreationMode,
    EditableGlyph, EnginePreset, ExportFormatKind, ExportTarget, FontSourceRef, GlyphOrigin,
    PixelBitmap, PixelGridConfig, SafeZoneMode, SaraForgeProject, ThaiFixConfig,
};
use saraforge_core::template_sheet::{export_template_png, export_template_svg, import_template_png, TemplateSheetGroup};
use saraforge_core::thai::pua::convert_thai_to_pua;
use std::io::Cursor;
use std::path::Path;
use ttf_parser::Face;
use write_fonts::read::{FontRef as ReadFontRef, TableProvider};

const SEGOE_PATH: &str = r"C:\Windows\Fonts\segoeui.ttf";
const LEELAW_PATH: &str = r"C:\Windows\Fonts\LeelawUI.ttf";
const ANGSANA_PATH: &str = r"C:\Windows\Fonts\angsana.ttc";

#[test]
fn test_thai_pua_shaper_tricky_words() {
    let cfg = ThaiFixConfig::default();

    // ปี้ -> ป + ี left (F702) + ้ high-left (F714)
    assert_eq!(convert_thai_to_pua("ปี้", &cfg), "ป\u{F702}\u{F714}");

    // ฝื๋อ -> ฝ + ื left (F704) + ๋ high-left (F716) + อ
    assert_eq!(convert_thai_to_pua("ฝื๋อ", &cfg), "ฝ\u{F704}\u{F716}อ");

    // ฟุ้ง -> ฟ + ุ + ้ low-left (F706) + ง
    assert_eq!(convert_thai_to_pua("ฟุ้ง", &cfg), "ฟุ\u{F706}ง");

    // ญี่ปุ่น -> ญ tail-less (F70F) + ี + ่ + ป + ุ left? (no, ุ normal) + ่ low (F70A) + น
    // Actually: ญ (no lower vowel after ญ in ญี่) -> ญ + ี + ่ + ป + ุ + ่ (no upper vowel -> F706) + น
    // Wait let's also test ญ + ุ (e.g. กตัญญู) and ฐ + ุ/า (ฐาน / กฐิน / อิฐ + ุ)
    assert_eq!(convert_thai_to_pua("กตัญญู", &cfg), "กตัญ\u{F70F}ู");
    assert_eq!(convert_thai_to_pua("ฐุ", &cfg), "\u{F700}ุ");
    assert_eq!(convert_thai_to_pua("ฐาน", &cfg), "ฐาน");

    // ฎีกา -> ฎ + ี + ก + า; ฎุ -> ฎ + ุ deep (F718)
    assert_eq!(convert_thai_to_pua("ฎุ", &cfg), "ฎ\u{F718}");
    assert_eq!(convert_thai_to_pua("ฎู", &cfg), "ฎ\u{F719}");

    // น้ำ -> น + ํ + ้ + า
    assert_eq!(convert_thai_to_pua("น้ำ", &cfg), "น\u{0E4D}\u{0E49}\u{0E32}");
    // ต่ำ -> ต + ํ + ่ + า
    assert_eq!(convert_thai_to_pua("ต่ำ", &cfg), "ต\u{0E4D}\u{0E48}\u{0E32}");
    // ป้ำ -> ป + ํ left (F712) + ้ high-left (F714) + า
    assert_eq!(convert_thai_to_pua("ป้ำ", &cfg), "ป\u{F712}\u{F714}\u{0E32}");
}

#[test]
fn test_pixel_svg_and_template_roundtrip() {
    let mut project = SaraForgeProject::new_blank(CreationMode::Pixel, "PixelThai");
    let grid = PixelGridConfig {
        width: 8,
        height: 12,
        baseline_row: 9,
        consonant_top_row: 3,
        upper_vowel_row: 1,
        tone_row: 0,
        descender_row: 11,
    };
    project.pixel_grid = grid.clone();

    // Draw a 4x6 hollow rectangle (outer box + inner hole) for 'O'
    let mut cells = vec![false; 8 * 12];
    for y in 3..9 {
        for x in 2..6 {
            let border = y == 3 || y == 8 || x == 2 || x == 5;
            if border {
                cells[y * 8 + x] = true;
            }
        }
    }
    let bm = PixelBitmap {
        width: 8,
        height: 12,
        cells,
    };
    let (contours, adv, lsb) = pixel_bitmap_to_contours(&bm, &grid, project.units_per_em);
    assert_eq!(contours.len(), 2, "Expected outer loop + inner hole contour");
    assert!(adv > 0);

    project.glyph_overrides.insert(
        'O' as u32,
        EditableGlyph {
            codepoint: 'O' as u32,
            advance_width: adv,
            lsb,
            pixel_bitmap: Some(bm),
            contours,
            anchors: Vec::new(),
            origin: GlyphOrigin::PixelDrawn,
        },
    );

    // SVG import into 'ก'
    let (svg_contours, svg_adv) = svg_to_contours("M 10 10 L 90 10 L 90 90 L 10 90 Z", 1024, 0.0).unwrap();
    assert_eq!(svg_contours.len(), 1);
    project.glyph_overrides.insert(
        0x0E01,
        EditableGlyph {
            codepoint: 0x0E01,
            advance_width: svg_adv,
            lsb: 40,
            pixel_bitmap: None,
            contours: svg_contours,
            anchors: Vec::new(),
            origin: GlyphOrigin::SvgImported,
        },
    );

    // Compile pure-custom pixel+SVG TTF with zero source files
    let compiled = compile_project_ttf(
        &project,
        FontSourceBytes {
            base: None,
            thai: None,
            fallback: None,
        },
    )
    .unwrap();
    let face = Face::parse(&compiled.bytes, 0).unwrap();
    assert!(face.glyph_index('O').is_some());
    assert!(face.glyph_index('ก').is_some());

    // Template Sheet SVG & PNG export + label pixel check + ghost ignore check + auto-slice roundtrip
    let svg_sheet = export_template_svg(TemplateSheetGroup::ThaiConsonants, &project, true);
    assert!(svg_sheet.contains("U+0E01"));
    let (png_bytes, layout) = export_template_png(TemplateSheetGroup::ThaiConsonants, &project, true).unwrap();
    let mut img = image::load_from_memory(&png_bytes).unwrap().to_rgba8();

    // Untouched template (with dark header labels + cyan guides + cyan ghost letters) must yield 0 drawn cells!
    let untouched_sliced = import_template_png(&png_bytes, TemplateSheetGroup::ThaiConsonants, &project, 150, 0.4).unwrap();
    assert!(
        untouched_sliced.is_empty(),
        "Cyan guides & cyan ghost characters must be ignored on untouched template"
    );

    // Check that header bar of cell 0 contains dark label pixels when Windows Thai font is present
    if Path::new(LEELAW_PATH).exists() {
        let hx0 = layout.margin + 8;
        let hy0 = layout.margin + 6;
        let mut dark_header_px = 0usize;
        for y in hy0..(layout.margin + layout.header_height - 4) {
            for x in hx0..(hx0 + layout.cell_size - 16) {
                let p = img.get_pixel(x, y);
                if p.0[0] < 120 && p.0[1] < 120 && p.0[2] < 120 {
                    dark_header_px += 1;
                }
            }
        }
        assert!(dark_header_px > 20, "Expected dark character header text pixels in template PNG");
    }

    // Paint a dark black stroke inside cell 0 (U+0E01 ก)
    let _cell_w = layout.cell_size;
    let x0 = layout.margin + 40;
    let y0 = layout.margin + layout.header_height + 40;
    for y in y0..(y0 + 100) {
        for x in x0..(x0 + 100) {
            img.put_pixel(x, y, Rgba([16, 16, 16, 255]));
        }
    }
    let mut drawn_png = Vec::new();
    img.write_to(&mut Cursor::new(&mut drawn_png), ImageFormat::Png)
        .unwrap();

    let sliced = import_template_png(&drawn_png, TemplateSheetGroup::ThaiConsonants, &project, 150, 0.4).unwrap();
    assert!(
        sliced.iter().any(|g| g.codepoint == 0x0E01),
        "Expected U+0E01 cell to be sliced and converted"
    );

    // Standalone PNG trace with scale/offset + bulk folder filename matching
    let mut single_png = RgbaImage::from_pixel(64, 64, Rgba([255, 255, 255, 255]));
    for y in 16..48 {
        for x in 16..48 {
            single_png.put_pixel(x, y, Rgba([0, 0, 0, 255]));
        }
    }
    let mut sp_bytes = Vec::new();
    single_png.write_to(&mut Cursor::new(&mut sp_bytes), ImageFormat::Png).unwrap();
    let traced = trace_image_bytes_to_glyph(0x0E02, &sp_bytes, false, &grid, 1024, 150, 0.5).unwrap();
    assert!(!traced.contours.is_empty());

    let traced_scaled = trace_image_bytes_with_options(
        0x0E03,
        &sp_bytes,
        &grid,
        1024,
        &TraceOptions {
            pixel_mode: false,
            threshold: 150,
            smoothness: 0.4,
            scale: 1.25,
            offset_x: 30.0,
            offset_y: 20.0,
        },
    )
    .unwrap();
    assert!(!traced_scaled.contours.is_empty());

    assert_eq!(parse_codepoint_from_filename("ก"), Some(0x0E01));
    assert_eq!(parse_codepoint_from_filename("U+F702"), Some(0xF702));
    assert_eq!(parse_codepoint_from_filename("0E1B_po_pla"), Some(0x0E1B));

    let bulk_dir = std::env::temp_dir().join("saraforge_bulk_test");
    let _ = std::fs::remove_dir_all(&bulk_dir);
    std::fs::create_dir_all(&bulk_dir).unwrap();
    std::fs::write(bulk_dir.join("ก.png"), &sp_bytes).unwrap();
    std::fs::write(bulk_dir.join("U+0041.svg"), "<svg><path d=\"M 10 10 L 90 10 L 90 90 L 10 90 Z\"/></svg>").unwrap();
    let (bulk_glyphs, bulk_labels) = import_bulk_glyph_folder(&bulk_dir, &project, &TraceOptions::default()).unwrap();
    assert_eq!(bulk_glyphs.len(), 2);
    assert_eq!(bulk_labels.len(), 2);
    let _ = std::fs::remove_dir_all(&bulk_dir);
}

#[test]
fn test_real_windows_fonts_merge_gpos_pua_atlas_and_cli() {
    if !Path::new(SEGOE_PATH).exists() || !Path::new(LEELAW_PATH).exists() {
        eprintln!("Skipping Windows real-font test (SegoeUI / LeelawUI not found)");
        return;
    }

    let segoe_bytes = read_font_bytes(Path::new(SEGOE_PATH)).unwrap();
    let leelaw_bytes = read_font_bytes(Path::new(LEELAW_PATH)).unwrap();

    let segoe_info = inspect_font_bytes(SEGOE_PATH, &segoe_bytes, 0).unwrap();
    let leelaw_info = inspect_font_bytes(LEELAW_PATH, &leelaw_bytes, 0).unwrap();
    assert!(segoe_info.has_latin);
    assert!(leelaw_info.has_thai);

    if Path::new(ANGSANA_PATH).exists() {
        let ttc_faces = list_ttc_faces(Path::new(ANGSANA_PATH)).unwrap();
        assert!(!ttc_faces.is_empty());
    }

    let mut project = SaraForgeProject::default();
    project.family_name = "SaraForge TestGame".into();
    project.apply_preset(EnginePreset::UnityTmp);
    project.sources.base_font = Some(FontSourceRef {
        path: SEGOE_PATH.into(),
        face_index: 0,
        family_name: segoe_info.family_name.clone(),
    });
    project.sources.thai_font = Some(FontSourceRef {
        path: LEELAW_PATH.into(),
        face_index: 0,
        family_name: leelaw_info.family_name.clone(),
    });

    // Coverage report
    let base_cps = collect_supported_codepoints(&Face::parse(&segoe_bytes, 0).unwrap());
    let thai_cps = collect_supported_codepoints(&Face::parse(&leelaw_bytes, 0).unwrap());
    let cov = compute_coverage_report(&project, &base_cps, &thai_cps, &Default::default());
    assert!(cov.thai_consonants.covered >= 42);
    assert!(cov.latin_upper.covered == 26);

    // Auto-match metrics
    let matched = auto_match_thai_to_english(
        Some(&segoe_bytes),
        0,
        Some(&leelaw_bytes),
        0,
        project.units_per_em,
    );
    assert!(matched.thai_scale > 0.6 && matched.thai_scale < 1.6);
    project.metrics.thai_scale = matched.thai_scale;

    // Compile merged TTF with GDEF, GSUB, GPOS, and Thai PUA
    let compiled = compile_project_ttf(
        &project,
        FontSourceBytes {
            base: Some((&segoe_bytes, 0)),
            thai: Some((&leelaw_bytes, 0)),
            fallback: None,
        },
    )
    .unwrap();

    // Verify round-trip via write_fonts::read::FontRef
    let rf = ReadFontRef::new(&compiled.bytes).unwrap();
    assert!(rf.gdef().is_ok());
    assert!(rf.gsub().is_ok());
    assert!(rf.gpos().is_ok());
    assert!(rf.cmap().unwrap().map_codepoint('A').is_some());
    assert!(rf.cmap().unwrap().map_codepoint('ป').is_some());
    assert!(rf.cmap().unwrap().map_codepoint('\u{F702}').is_some());
    assert!(rf.cmap().unwrap().map_codepoint('\u{200B}').is_some());

    // Safe-zone check
    let sz = analyze_safe_zone(&project.metrics, 1100, -320);
    assert!(sz.is_clipped);
    apply_safe_zone_to_project(&mut project, &sz, SafeZoneMode::ExpandMetrics);
    assert!(project.metrics.ascender >= 1140);

    // Rustybuzz shaping check
    let buzz = BuzzFace::from_slice(&compiled.bytes, 0).unwrap();
    let mut buf = UnicodeBuffer::new();
    buf.push_str("ปี้ ญี่ปุ่น น้ำปั่น");
    let shaped = rustybuzz::shape(&buzz, &[], buf);
    assert!(!shaped.glyph_infos().is_empty());

    // 3-Mode preview check
    for mode in [
        PreviewRenderMode::OpenTypeShaped,
        PreviewRenderMode::RawUnshaped,
        PreviewRenderMode::PuaShifted,
    ] {
        let prev = render_font_preview(
            &compiled.bytes,
            "HP 100 ปี้ ฝื๋อ ญี่ปุ่น น้ำปั่น",
            32.0,
            mode,
            &project.thai_fix,
            [255, 255, 255, 255],
        )
        .unwrap();
        assert!(prev.width > 100 && prev.height > 30);
        assert!(!prev.image_base64.is_empty());
    }

    // Export & Atlas checks in temp dir
    let temp_dir = std::env::temp_dir().join("saraforge_test_out");
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).unwrap();

    // Test BMFont Text + XML + Binary + PNG + TGA + DDS with Stroke & Shadow
    let mut bm_target = ExportTarget::bmfont_default();
    bm_target.font_size = 24;
    bm_target.atlas_size = 512;
    bm_target.charset = CharsetSelection::ThaiEngPlusPua;
    bm_target.effects = AtlasEffectConfig {
        stroke_width: 2.0,
        stroke_color: [0, 0, 0, 255],
        fill_color: [255, 255, 255, 255],
        shadow_offset_x: 1,
        shadow_offset_y: 2,
        shadow_blur: 1.0,
        shadow_color: [0, 0, 0, 180],
        padding: 2,
        extrude: 1,
    };

    let atlas_prev = preview_bmfont_atlas(&compiled.bytes, &project, &bm_target).unwrap();
    assert!(atlas_prev.page_count >= 1);

    bm_target.bmfont_format = BmFontDescriptorFormat::Binary;
    bm_target.texture_format = AtlasTextureFormat::Dds;
    let dds_files = export_bmfont_files(&temp_dir, "test_bin_dds", &compiled.bytes, &project, &bm_target).unwrap();
    let fnt_bytes = std::fs::read(temp_dir.join("test_bin_dds.fnt")).unwrap();
    assert_eq!(&fnt_bytes[0..4], b"BMF\x03");
    let dds_path = dds_files.iter().find(|p| p.ends_with(".dds")).unwrap();
    let dds_bytes = std::fs::read(dds_path).unwrap();
    assert_eq!(&dds_bytes[0..4], b"DDS ");

    // Test MSDF Atlas (fdsm pure-Rust) with subset for speed
    let mut msdf_target = ExportTarget::msdf_default();
    msdf_target.font_size = 32;
    msdf_target.atlas_size = 512;
    msdf_target.charset = CharsetSelection::ThaiEngPlusPua;
    let msdf_files = export_sdf_files(&temp_dir, "test_msdf", &compiled.bytes, &project, &msdf_target, true).unwrap();
    assert_eq!(msdf_files.len(), 2);
    let tmp_json = std::fs::read_to_string(temp_dir.join("test_msdf_tmp.json")).unwrap();
    assert!(tmp_json.contains("\"msdf\""));

    // Test .gfont.json save/load & full run_batch_export
    project.export_targets = vec![
        ExportTarget::ttf_default(),
        {
            let mut t = ExportTarget::bmfont_default();
            t.bmfont_format = BmFontDescriptorFormat::Xml;
            t.texture_format = AtlasTextureFormat::Tga;
            t.font_size = 24;
            t
        },
        ExportTarget::pua_pack_default(),
    ];
    let proj_path = temp_dir.join("project.gfont.json");
    project.save_file(&proj_path).unwrap();
    let loaded = SaraForgeProject::load_file(&proj_path).unwrap();
    assert_eq!(loaded.family_name, project.family_name);

    let batch_dir = temp_dir.join("batch");
    let summary = run_batch_export(&loaded, &batch_dir, |_lbl, _d, _t| {}).unwrap();
    assert!(summary.files.len() >= 6);
    assert!(summary.files.iter().any(|f| f.path.ends_with(".ttf")));
    assert!(summary.files.iter().any(|f| f.path.ends_with(".fnt")));
    assert!(summary.files.iter().any(|f| f.path.ends_with(".tga")));
    assert!(summary.files.iter().any(|f| f.path.ends_with("_pua.json")));
    assert!(summary.files.iter().any(|f| f.path.ends_with("_pua.tbl")));

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_single_glyph_ko_kai_end_to_end() {
    // 1. Pixel mode new_blank defaults to only TTF enabled (avoiding 7-file clutter on first export)
    let mut project = SaraForgeProject::new_blank(CreationMode::Pixel, "TestKoKai");
    assert_eq!(
        project.export_targets.iter().filter(|t| t.enabled).count(),
        1
    );
    assert!(project
        .export_targets
        .iter()
        .any(|t| t.enabled && t.format == ExportFormatKind::Ttf));

    // 2. Draw a simple 'ก' pixel bitmap at 0x0E01 and auto-fit advance width
    let grid = project.pixel_grid.clone();
    let mut cells = vec![false; (grid.width * grid.height) as usize];
    // Draw vertical left leg, arch, and vertical right leg inside 16x24 grid
    for r in 8..18 {
        cells[(r * grid.width + 4) as usize] = true;
        cells[(r * grid.width + 11) as usize] = true;
    }
    for c in 4..=11 {
        cells[(8 * grid.width + c) as usize] = true;
    }
    let bm = PixelBitmap {
        width: grid.width,
        height: grid.height,
        cells,
    };
    let (contours, expected_adv, expected_lsb) =
        pixel_bitmap_to_contours(&bm, &grid, project.units_per_em);
    assert!(!contours.is_empty());

    let mut ko_kai = EditableGlyph {
        codepoint: 0x0E01,
        advance_width: 0,
        lsb: 0,
        pixel_bitmap: Some(bm),
        contours,
        anchors: Vec::new(),
        origin: GlyphOrigin::PixelDrawn,
    };
    let (adv, lsb) = compute_glyph_auto_advance(&ko_kai, &grid, project.units_per_em);
    assert_eq!(adv, expected_adv);
    assert_eq!(lsb, expected_lsb);
    ko_kai.advance_width = adv;
    ko_kai.lsb = lsb;
    project.glyph_overrides.insert(0x0E01, ko_kai);

    // 3. Test trace_image_bytes_with_options pixel_mode + non-identity scale/offset clears stale pixel_bitmap
    let mut single_png = RgbaImage::from_pixel(64, 64, Rgba([255, 255, 255, 255]));
    for y in 16..48 {
        for x in 20..44 {
            single_png.put_pixel(x, y, Rgba([0, 0, 0, 255]));
        }
    }
    let mut sp_bytes = Vec::new();
    single_png
        .write_to(&mut Cursor::new(&mut sp_bytes), ImageFormat::Png)
        .unwrap();
    let traced_pixel_scaled = trace_image_bytes_with_options(
        0x0E02,
        &sp_bytes,
        &grid,
        project.units_per_em,
        &TraceOptions {
            pixel_mode: true,
            threshold: 150,
            smoothness: 0.4,
            scale: 1.25,
            offset_x: 30.0,
            offset_y: 15.0,
        },
    )
    .unwrap();
    assert!(!traced_pixel_scaled.contours.is_empty());
    assert!(
        traced_pixel_scaled.pixel_bitmap.is_none(),
        "Scaled/offset traced glyph must clear stale pixel_bitmap so save preserves transforms"
    );

    // 4. Compile 1-glyph TTF ('ก' only) and verify visible_glyph_count == 1 + preview
    let compiled = compile_project_ttf(
        &project,
        FontSourceBytes {
            base: None,
            thai: None,
            fallback: None,
        },
    )
    .unwrap();
    assert_eq!(compiled.visible_glyph_count, 1);
    let face = Face::parse(&compiled.bytes, 0).unwrap();
    assert!(face.glyph_index('ก').is_some());

    let prev = render_font_preview(
        &compiled.bytes,
        "ก  กกก",
        36.0,
        PreviewRenderMode::OpenTypeShaped,
        &project.thai_fix,
        [255, 255, 255, 255],
    )
    .unwrap();
    assert!(prev.width > 100 && !prev.image_base64.is_empty());

    // 5. Run batch export for TTF + BMFont + MSDF on 1-glyph font
    for target in &mut project.export_targets {
        target.enabled = matches!(
            target.format,
            ExportFormatKind::Ttf | ExportFormatKind::BmFont | ExportFormatKind::MsdfAtlas
        );
        if matches!(target.format, ExportFormatKind::BmFont | ExportFormatKind::MsdfAtlas) {
            target.atlas_size = 512;
        }
    }
    let out_dir = std::env::temp_dir().join("saraforge_single_ko_kai_out");
    let _ = std::fs::remove_dir_all(&out_dir);
    let summary = run_batch_export(&project, &out_dir, |_lbl, _d, _t| {}).unwrap();
    assert_eq!(summary.visible_glyph_count, 1);
    assert!(summary.files.iter().any(|f| f.path.ends_with(".ttf")));
    assert!(summary.files.iter().any(|f| f.path.ends_with(".fnt")));
    assert!(summary.files.iter().any(|f| f.path.ends_with("_tmp.json")));
    let _ = std::fs::remove_dir_all(&out_dir);
}

#[test]
fn test_external_bridge_svg_png_pixel_roundtrip() {
    use saraforge_core::project::{GlyphContour, PathPoint};

    let project = SaraForgeProject::new_blank(CreationMode::Pixel, "BridgeTest");

    let ghost_glyph = EditableGlyph {
        codepoint: 0x0E01,
        advance_width: 520,
        lsb: 40,
        pixel_bitmap: None,
        contours: vec![GlyphContour {
            points: vec![
                PathPoint { x: 80.0, y: 0.0, on_curve: true },
                PathPoint { x: 80.0, y: 500.0, on_curve: true },
                PathPoint { x: 420.0, y: 500.0, on_curve: true },
                PathPoint { x: 420.0, y: 0.0, on_curve: true },
            ],
        }],
        anchors: Vec::new(),
        origin: GlyphOrigin::Imported,
    };
    let ghost_spec = BridgeGhostSpec {
        glyph: Some(ghost_glyph),
        show: true,
        scale: 1.0,
        offset_x: 0.0,
        offset_y: 0.0,
    };

    // 1. SVG Bridge Roundtrip on upper vowel 'ิ' (0x0E34) placed high above Cap (~y=650..760)
    // Verify <g id="saraforge-guides"> (containing guides + ghost) is ignored AND X/Y coordinates stay 1:1!
    let sara_i = EditableGlyph {
        codepoint: 0x0E34,
        advance_width: 0,
        lsb: 0,
        pixel_bitmap: None,
        contours: vec![GlyphContour {
            points: vec![
                PathPoint { x: 120.0, y: 650.0, on_curve: true },
                PathPoint { x: 120.0, y: 760.0, on_curve: true },
                PathPoint { x: 360.0, y: 760.0, on_curve: true },
                PathPoint { x: 360.0, y: 650.0, on_curve: true },
            ],
        }],
        anchors: Vec::new(),
        origin: GlyphOrigin::VectorDrawn,
    };
    let svg_text = export_bridge_svg(&sara_i, &project, Some(&ghost_spec));
    assert!(svg_text.contains("id=\"saraforge-guides\""));
    assert!(svg_text.contains("data-saraforge-origin-x"));
    let reimported_svg = import_bridge_svg(0x0E34, &svg_text, &project).unwrap();
    assert!(!reimported_svg.contours.is_empty());
    assert_eq!(reimported_svg.advance_width, 0, "Combining mark must retain 0 advance");
    let min_x = reimported_svg
        .contours
        .iter()
        .flat_map(|c| c.points.iter().map(|p| p.x))
        .fold(f64::INFINITY, f64::min);
    let min_y = reimported_svg
        .contours
        .iter()
        .flat_map(|c| c.points.iter().map(|p| p.y))
        .fold(f64::INFINITY, f64::min);
    assert!((min_x - 120.0).abs() < 2.0, "Bridge SVG X must match origin_x 1:1 (got {min_x})");
    assert!(
        min_y > 550.0,
        "Bridge SVG import must keep upper vowel above consonant cap height (got min_y={min_y})"
    );

    // Also verify empty glyph + guides + ghost yields Err ("No editable vector shapes") -> guides & ghost stripped!
    let empty_glyph = EditableGlyph {
        codepoint: 0x0E01,
        advance_width: 520,
        lsb: 40,
        pixel_bitmap: None,
        contours: Vec::new(),
        anchors: Vec::new(),
        origin: GlyphOrigin::VectorDrawn,
    };
    let empty_svg = export_bridge_svg(&empty_glyph, &project, Some(&ghost_spec));
    assert!(import_bridge_svg(0x0E01, &empty_svg, &project).is_err());

    // 2. PNG 1024x1024 Bridge Roundtrip:
    // Untouched empty canvas containing all 5 pink/blue/gray guides + text labels + pastel ghost MUST yield 0 contours!
    let untouched_png = export_bridge_png_512(&empty_glyph, &project, Some(&ghost_spec)).unwrap();
    let untouched_decoded = image::load_from_memory(&untouched_png).unwrap();
    assert_eq!(untouched_decoded.width(), 1024);
    assert_eq!(untouched_decoded.height(), 1024);
    let untouched_reimported = import_bridge_png_512(0x0E01, &untouched_png, &project).unwrap();
    assert!(
        untouched_reimported.contours.is_empty(),
        "Untouched 1024px Bridge PNG with guides, labels, and ghost must yield 0 user contours"
    );

    // Painted upper stroke keeps artboard X & altitude while skipping guides + ghost
    let png_bytes = export_bridge_png_512(&sara_i, &project, Some(&ghost_spec)).unwrap();
    let reimported_png = import_bridge_png_512(0x0E34, &png_bytes, &project).unwrap();
    assert!(!reimported_png.contours.is_empty());
    let png_min_x = reimported_png
        .contours
        .iter()
        .flat_map(|c| c.points.iter().map(|p| p.x))
        .fold(f64::INFINITY, f64::min);
    let png_min_y = reimported_png
        .contours
        .iter()
        .flat_map(|c| c.points.iter().map(|p| p.y))
        .fold(f64::INFINITY, f64::min);
    assert!(
        (png_min_x - 120.0).abs() < 15.0,
        "Bridge PNG 1024px must preserve X relative to origin_x (got {png_min_x})"
    );
    assert!(
        png_min_y > 550.0,
        "Bridge PNG 1024px import must keep artboard altitude (got png_min_y={png_min_y})"
    );

    // 3. PNG Pixel 1:1 Bridge Roundtrip: every bool cell matches identically
    let gw = project.pixel_grid.width;
    let gh = project.pixel_grid.height;
    let mut cells = vec![false; (gw * gh) as usize];
    for r in 9..17 {
        cells[(r * gw + 5) as usize] = true;
        cells[(r * gw + 10) as usize] = true;
    }
    for c in 5..=10 {
        cells[(9 * gw + c) as usize] = true;
    }
    let px_glyph = EditableGlyph {
        codepoint: 0x0E01,
        advance_width: 500,
        lsb: 40,
        pixel_bitmap: Some(PixelBitmap {
            width: gw,
            height: gh,
            cells: cells.clone(),
        }),
        contours: Vec::new(),
        anchors: Vec::new(),
        origin: GlyphOrigin::PixelDrawn,
    };
    let px_png = export_bridge_png_pixel(&px_glyph, &project).unwrap();
    let decoded_px = import_bridge_png_pixel(0x0E01, &px_png, &project).unwrap();
    assert_eq!(decoded_px.pixel_bitmap.as_ref().unwrap().cells, cells);
    assert!(!decoded_px.contours.is_empty());
}
