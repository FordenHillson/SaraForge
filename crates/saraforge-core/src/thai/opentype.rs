use std::collections::BTreeMap;
use write_fonts::tables::gdef::{AttachList, Gdef, GlyphClassDef};
use write_fonts::tables::gpos::{
    AnchorTable, BaseArray, BaseRecord, Gpos, Mark2Array, Mark2Record, MarkArray,
    MarkBasePosFormat1, MarkMarkPosFormat1, MarkRecord, PositionLookup, PositionLookupList,
};
use write_fonts::tables::gsub::{
    Gsub, SingleSubst, SubstitutionChainContext, SubstitutionLookup, SubstitutionLookupList,
};
use write_fonts::tables::layout::{
    ChainedSequenceContext, ChainedSequenceContextFormat3, ClassDef, CoverageTable, Feature,
    FeatureList, FeatureRecord, LangSys, LangSysRecord, Lookup, LookupFlag, Script, ScriptList,
    ScriptRecord, SequenceLookupRecord,
};
use write_fonts::types::{GlyphId16, Tag};

use crate::project::{EditableGlyph, SaraForgeProject};
use crate::thai::classes::{
    is_deep_descender_consonant, is_lower_vowel, is_tall_consonant, is_thai_consonant,
    is_tone_or_killer, is_upper_vowel,
};

pub struct BuiltLayoutTables {
    pub gdef: Gdef,
    pub gsub: Option<Gsub>,
    pub gpos: Option<Gpos>,
}

/// Build OpenType GDEF, GSUB (ccmp ญ/ฐ tail removal), and GPOS (mark + mkmk) tables.
pub fn build_thai_opentype_tables(
    project: &SaraForgeProject,
    glyph_order: &[u32],
    cp_to_gid: &BTreeMap<u32, u16>,
    glyph_map: &BTreeMap<u32, EditableGlyph>,
) -> BuiltLayoutTables {
    // 1. GDEF: classify Base (1) and Mark (3)
    let mut class_pairs: Vec<(GlyphId16, u16)> = Vec::new();
    for &cp in glyph_order {
        let Some(&gid) = cp_to_gid.get(&cp) else {
            continue;
        };
        if cp == 0 {
            continue;
        }
        let is_mark = is_upper_vowel(cp)
            || is_lower_vowel(cp)
            || is_tone_or_killer(cp)
            || is_pua_mark(cp, project.thai_fix.pua_base);
        let cls = if is_mark {
            GlyphClassDef::Mark as u16
        } else {
            GlyphClassDef::Base as u16
        };
        class_pairs.push((GlyphId16::new(gid), cls));
    }
    class_pairs.sort_by_key(|(g, _)| g.to_u16());
    let glyph_class_def = ClassDef::from_iter(class_pairs);
    let gdef = Gdef::new(Some(glyph_class_def), None::<AttachList>, None, None);

    let gsub = if project.thai_fix.enable_opentype_gsub {
        build_gsub_ccmp(project, cp_to_gid)
    } else {
        None
    };

    let gpos = if project.thai_fix.enable_opentype_gpos {
        build_gpos_marks(project, cp_to_gid, glyph_map)
    } else {
        None
    };

    BuiltLayoutTables { gdef, gsub, gpos }
}

fn is_pua_mark(cp: u32, pua_base: u32) -> bool {
    let off = cp.wrapping_sub(pua_base);
    (0x01..=0x0E).contains(&off) || (0x10..=0x1A).contains(&off)
}

fn build_gsub_ccmp(project: &SaraForgeProject, cp_to_gid: &BTreeMap<u32, u16>) -> Option<Gsub> {
    let pua_base = project.thai_fix.pua_base;
    let mut single_pairs: Vec<(GlyphId16, GlyphId16)> = Vec::new();

    if let (Some(&src), Some(&dst)) = (cp_to_gid.get(&0x0E10), cp_to_gid.get(&pua_base)) {
        single_pairs.push((GlyphId16::new(src), GlyphId16::new(dst)));
    }
    if let (Some(&src), Some(&dst)) = (cp_to_gid.get(&0x0E0D), cp_to_gid.get(&(pua_base + 0x0F))) {
        single_pairs.push((GlyphId16::new(src), GlyphId16::new(dst)));
    }

    if single_pairs.is_empty() {
        return None;
    }
    single_pairs.sort_by_key(|(s, _)| s.to_u16());
    let input_cov = CoverageTable::from(single_pairs.iter().map(|(s, _)| *s).collect::<Vec<_>>());
    let subst_glyphs: Vec<GlyphId16> = single_pairs.iter().map(|(_, d)| *d).collect();
    let single_sub = SingleSubst::format_2(input_cov.clone(), subst_glyphs);
    let lookup_single = SubstitutionLookup::Single(Lookup::new(
        LookupFlag::empty(),
        vec![single_sub],
    ));

    let mut lower_gids: Vec<GlyphId16> = [0x0E38u32, 0x0E39, 0x0E3A]
        .iter()
        .filter_map(|cp| cp_to_gid.get(cp).map(|&g| GlyphId16::new(g)))
        .collect();
    lower_gids.sort_by_key(|g| g.to_u16());
    lower_gids.dedup();
    if lower_gids.is_empty() {
        return None;
    }
    let lookahead_cov = CoverageTable::from(lower_gids);

    // Chained contextual: if ญ or ฐ is followed by [ุ ู ฺ], run lookup 0 at index 0.
    let ctx: SubstitutionChainContext = ChainedSequenceContext::Format3(
        ChainedSequenceContextFormat3::new(
            Vec::new(),
            vec![input_cov],
            vec![lookahead_cov],
            vec![SequenceLookupRecord::new(0, 0)],
        ),
    )
    .into();
    let lookup_ctx = SubstitutionLookup::ChainContextual(Lookup::new(
        LookupFlag::empty(),
        vec![ctx],
    ));

    let lookup_list = SubstitutionLookupList::new(vec![lookup_single, lookup_ctx]);
    let feature = Feature::new(None, vec![1]);
    let feature_list = FeatureList::new(vec![FeatureRecord::new(Tag::new(b"ccmp"), feature)]);

    let lang_sys = LangSys::new(vec![0]);
    let script_thai = Script::new(
        Some(lang_sys.clone()),
        vec![LangSysRecord::new(Tag::new(b"THA "), lang_sys.clone())],
    );
    let script_dflt = Script::new(Some(lang_sys), Vec::new());
    let script_list = ScriptList::new(vec![
        ScriptRecord::new(Tag::new(b"DFLT"), script_dflt),
        ScriptRecord::new(Tag::new(b"thai"), script_thai),
    ]);

    Some(Gsub::new(script_list, feature_list, lookup_list))
}

fn build_gpos_marks(
    project: &SaraForgeProject,
    cp_to_gid: &BTreeMap<u32, u16>,
    glyph_map: &BTreeMap<u32, EditableGlyph>,
) -> Option<Gpos> {
    let cfg = &project.thai_fix;

    // Collect Thai base consonants
    let mut base_entries: Vec<(u32, GlyphId16, (i16, i16), (i16, i16))> = Vec::new();
    for (&cp, &gid) in cp_to_gid {
        if !is_thai_consonant(cp) {
            continue;
        }
        let g = glyph_map.get(&cp);
        let (min_x, max_x, min_y, max_y) = g.map(glyph_bbox).unwrap_or((60, 520, 0, 540));

        // Respect Anchor Pins placed by the user in Glyph Studio if present!
        let custom_top = g
            .and_then(|gl| gl.anchors.iter().find(|a| a.name == "top"))
            .map(|a| (a.x, a.y));
        let custom_bot = g
            .and_then(|gl| gl.anchors.iter().find(|a| a.name == "bottom"))
            .map(|a| (a.x, a.y));

        let top_anchor = custom_top.unwrap_or_else(|| {
            let x = if is_tall_consonant(cp, cfg.include_lo_chula_tall) {
                (min_x as f64 + (max_x - min_x) as f64 * 0.38).round() as i16
            } else {
                ((min_x as i32 + max_x as i32) / 2) as i16
            };
            (x, max_y.saturating_add(16))
        });

        let bot_anchor = custom_bot.unwrap_or_else(|| {
            let x = ((min_x as i32 + max_x as i32) / 2) as i16;
            let y = if is_deep_descender_consonant(cp) {
                min_y.saturating_add(cfg.lower_mark_dy)
            } else {
                min_y.saturating_sub(18)
            };
            (x, y)
        });

        base_entries.push((cp, GlyphId16::new(gid), top_anchor, bot_anchor));
    }
    base_entries.sort_by_key(|(_, gid, _, _)| gid.to_u16());

    if base_entries.is_empty() {
        return None;
    }

    // Collect Mark-to-Base entries:
    // Class 0 = Top marks (upper vowels + tones), Class 1 = Bottom marks (lower vowels)
    let mut mark_entries: Vec<(GlyphId16, u16, (i16, i16))> = Vec::new();
    for (&cp, &gid) in cp_to_gid {
        if !(is_upper_vowel(cp) || is_lower_vowel(cp) || is_tone_or_killer(cp)) {
            continue;
        }
        let g = glyph_map.get(&cp);
        let (min_x, max_x, min_y, max_y) = g.map(glyph_bbox).unwrap_or((-320, -40, 600, 760));
        let mid_x = ((min_x as i32 + max_x as i32) / 2) as i16;

        if is_lower_vowel(cp) {
            let anchor = g
                .and_then(|gl| gl.anchors.iter().find(|a| a.name == "bottom" || a.name == "mark_bottom"))
                .map(|a| (a.x, a.y))
                .unwrap_or((mid_x, max_y.saturating_add(24)));
            mark_entries.push((GlyphId16::new(gid), 1, anchor));
        } else if is_tone_or_killer(cp) {
            let anchor = g
                .and_then(|gl| gl.anchors.iter().find(|a| a.name == "tone" || a.name == "top"))
                .map(|a| (a.x, a.y))
                .unwrap_or((mid_x, min_y.saturating_sub(cfg.tone_low_dy.min(0) / 2 + 120)));
            mark_entries.push((GlyphId16::new(gid), 0, anchor));
        } else {
            let anchor = g
                .and_then(|gl| gl.anchors.iter().find(|a| a.name == "top" || a.name == "mark_top"))
                .map(|a| (a.x, a.y))
                .unwrap_or((mid_x, min_y.saturating_sub(24)));
            mark_entries.push((GlyphId16::new(gid), 0, anchor));
        }
    }
    mark_entries.sort_by_key(|(gid, _, _)| gid.to_u16());

    if mark_entries.is_empty() {
        return None;
    }

    let mark_cov = CoverageTable::from(mark_entries.iter().map(|(g, _, _)| *g).collect::<Vec<_>>());
    let base_cov = CoverageTable::from(base_entries.iter().map(|(_, g, _, _)| *g).collect::<Vec<_>>());

    let mark_records: Vec<MarkRecord> = mark_entries
        .iter()
        .map(|&(_, cls, (ax, ay))| MarkRecord::new(cls, AnchorTable::format_1(ax, ay)))
        .collect();

    let base_records: Vec<BaseRecord> = base_entries
        .iter()
        .map(|&(_, _, (tx, ty), (bx, by))| {
            BaseRecord::new(vec![
                Some(AnchorTable::format_1(tx, ty)),
                Some(AnchorTable::format_1(bx, by)),
            ])
        })
        .collect();

    let mark_base = MarkBasePosFormat1::new(
        mark_cov,
        base_cov,
        MarkArray::new(mark_records),
        BaseArray::new(base_records),
    );
    let lookup_mark = PositionLookup::MarkToBase(Lookup::new(
        LookupFlag::empty(),
        vec![mark_base.into()],
    ));

    let mut lookups = vec![lookup_mark];
    let mut feature_records = vec![FeatureRecord::new(
        Tag::new(b"mark"),
        Feature::new(None, vec![0]),
    )];

    // Build mkmk (Mark-to-Mark: Tone marks stacking cleanly on top of Upper vowels)
    let mut mark1_tones: Vec<(GlyphId16, (i16, i16))> = Vec::new();
    let mut mark2_vowels: Vec<(GlyphId16, (i16, i16))> = Vec::new();
    for (&cp, &gid) in cp_to_gid {
        let g = glyph_map.get(&cp);
        let (min_x, max_x, min_y, max_y) = g.map(glyph_bbox).unwrap_or((-300, -40, 600, 760));
        let mid_x = ((min_x as i32 + max_x as i32) / 2) as i16;
        if is_tone_or_killer(cp) {
            mark1_tones.push((GlyphId16::new(gid), (mid_x, min_y.saturating_sub(32))));
        } else if is_upper_vowel(cp) {
            mark2_vowels.push((GlyphId16::new(gid), (mid_x, max_y.saturating_add(28))));
        }
    }
    mark1_tones.sort_by_key(|(g, _)| g.to_u16());
    mark2_vowels.sort_by_key(|(g, _)| g.to_u16());

    if !mark1_tones.is_empty() && !mark2_vowels.is_empty() {
        let m1_cov = CoverageTable::from(mark1_tones.iter().map(|(g, _)| *g).collect::<Vec<_>>());
        let m2_cov = CoverageTable::from(mark2_vowels.iter().map(|(g, _)| *g).collect::<Vec<_>>());
        let m1_arr = MarkArray::new(
            mark1_tones
                .iter()
                .map(|&(_, (ax, ay))| MarkRecord::new(0, AnchorTable::format_1(ax, ay)))
                .collect(),
        );
        let m2_arr = Mark2Array::new(
            mark2_vowels
                .iter()
                .map(|&(_, (ax, ay))| Mark2Record::new(vec![Some(AnchorTable::format_1(ax, ay))]))
                .collect(),
        );
        let mkmk = MarkMarkPosFormat1::new(m1_cov, m2_cov, m1_arr, m2_arr);
        lookups.push(PositionLookup::MarkToMark(Lookup::new(
            LookupFlag::empty(),
            vec![mkmk.into()],
        )));
        feature_records.push(FeatureRecord::new(
            Tag::new(b"mkmk"),
            Feature::new(None, vec![1]),
        ));
    }

    let feat_indices: Vec<u16> = (0..feature_records.len() as u16).collect();
    let feature_list = FeatureList::new(feature_records);
    let lang_sys = LangSys::new(feat_indices);
    let script_thai = Script::new(
        Some(lang_sys.clone()),
        vec![LangSysRecord::new(Tag::new(b"THA "), lang_sys.clone())],
    );
    let script_dflt = Script::new(Some(lang_sys), Vec::new());
    let script_list = ScriptList::new(vec![
        ScriptRecord::new(Tag::new(b"DFLT"), script_dflt),
        ScriptRecord::new(Tag::new(b"thai"), script_thai),
    ]);

    Some(Gpos::new(
        script_list,
        feature_list,
        PositionLookupList::new(lookups),
    ))
}

fn glyph_bbox(g: &EditableGlyph) -> (i16, i16, i16, i16) {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for c in &g.contours {
        for p in &c.points {
            min_x = min_x.min(p.x);
            min_y = min_y.min(p.y);
            max_x = max_x.max(p.x);
            max_y = max_y.max(p.y);
        }
    }
    if !min_x.is_finite() {
        return (0, g.advance_width.max(200) as i16, 0, 500);
    }
    (
        min_x.round() as i16,
        max_x.round() as i16,
        min_y.round() as i16,
        max_y.round() as i16,
    )
}
