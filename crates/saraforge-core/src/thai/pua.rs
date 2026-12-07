use std::collections::BTreeMap;

use crate::project::{EditableGlyph, GlyphOrigin, SaraForgeProject, ThaiFixConfig};
use crate::slots::PUA_SPECS;
use crate::thai::classes::{
    is_deep_descender_consonant, is_lower_vowel, is_removable_tail_consonant, is_tall_consonant,
    is_thai_consonant, is_tone_or_killer, is_upper_vowel,
};

/// Generate the 27 Thai PUA glyphs (default U+F700..=U+F71A) from the base Thai glyphs
/// in `glyphs`, respecting any user-edited overrides already in `project.glyph_overrides`.
pub fn generate_pua_glyphs(
    project: &SaraForgeProject,
    base_glyphs: &BTreeMap<u32, EditableGlyph>,
) -> BTreeMap<u32, EditableGlyph> {
    let mut out = BTreeMap::new();
    if !project.thai_fix.enable_pua {
        return out;
    }

    let cfg = &project.thai_fix;
    let base = cfg.pua_base;

    for spec in PUA_SPECS {
        let pua_cp = base + spec.offset;
        if let Some(user_override) = project.glyph_overrides.get(&pua_cp) {
            out.insert(pua_cp, user_override.clone());
            continue;
        }
        let Some(src) = base_glyphs.get(&spec.source_cp) else {
            continue;
        };

        let mut cloned = src.clone();
        cloned.codepoint = pua_cp;
        cloned.origin = GlyphOrigin::PuaGenerated;

        let extra = cfg.custom_pua_offsets.get(&pua_cp).copied().unwrap_or([0, 0]);
        let (dx, dy): (i16, i16) = match spec.offset {
            // ฐ / ญ tail-less: clip contours entirely below y = -20 (removes decorative tail below baseline)
            0x00 | 0x0F => {
                cloned = strip_lower_tail(&cloned, -18.0);
                (extra[0], extra[1])
            }
            // ิ ี ึ ื left-shifted for ป ฝ ฟ
            0x01..=0x04 => (cfg.tall_shift_dx + extra[0], cfg.upper_mark_dy + extra[1]),
            // ่ ้ ๊ ๋ ์ low + left for ป ฝ ฟ (no upper vowel)
            0x05..=0x09 => (cfg.tall_shift_dx + extra[0], cfg.tone_low_dy + extra[1]),
            // ่ ้ ๊ ๋ ์ low (normal consonant, no upper vowel)
            0x0A..=0x0E => (extra[0], cfg.tone_low_dy + extra[1]),
            // ั ็ ํ left-shifted for ป ฝ ฟ
            0x10..=0x12 => (cfg.tall_shift_dx + extra[0], cfg.upper_mark_dy + extra[1]),
            // ่ ้ ๊ ๋ ์ high + left for ป ฝ ฟ (+ upper vowel)
            0x13..=0x17 => (cfg.tall_shift_dx + extra[0], cfg.tone_high_dy + extra[1]),
            // ุ ู ฺ lowered below ฎ ฏ
            0x18..=0x1A => (extra[0], cfg.lower_mark_dy + extra[1]),
            _ => (extra[0], extra[1]),
        };

        if dx != 0 || dy != 0 {
            shift_glyph(&mut cloned, dx as f64, dy as f64);
        }
        if spec.is_mark {
            cloned.advance_width = 0;
        }
        out.insert(pua_cp, cloned);
    }

    out
}

pub fn shift_glyph(glyph: &mut EditableGlyph, dx: f64, dy: f64) {
    for c in &mut glyph.contours {
        for p in &mut c.points {
            p.x += dx;
            p.y += dy;
        }
    }
    glyph.lsb += dx.round() as i32;
    for a in &mut glyph.anchors {
        a.x = (a.x as f64 + dx).round() as i16;
        a.y = (a.y as f64 + dy).round() as i16;
    }
}

/// Remove contour loops whose highest Y is strictly below `y_cutoff` (used for ญ/ฐ tail removal).
pub fn strip_lower_tail(glyph: &EditableGlyph, y_cutoff: f64) -> EditableGlyph {
    let mut out = glyph.clone();
    out.contours.retain(|c| {
        let max_y = c
            .points
            .iter()
            .map(|p| p.y)
            .fold(f64::NEG_INFINITY, f64::max);
        max_y >= y_cutoff
    });
    // Also remove pixel cells below baseline if pixel_bitmap exists
    if let Some(ref mut bm) = out.pixel_bitmap {
        let cut_row = (bm.height as f64 * 0.78).round() as u32;
        for y in cut_row..bm.height {
            for x in 0..bm.width {
                bm.cells[(y * bm.width + x) as usize] = false;
            }
        }
    }
    out
}

/// Convert standard Unicode Thai text into PUA-shifted codepoints for non-shaping game engines.
/// Handles:
/// - ญ / ฐ followed by ุ / ู / ฺ -> tail-less PUA consonant
/// - ฎ / ฏ followed by ุ / ู / ฺ -> lowered PUA lower vowel
/// - ป / ฝ / ฟ (+ optional ฬ) followed by upper vowel -> left-shifted PUA upper vowel
/// - Tone mark with no upper vowel -> low tone (or low-left on tall consonant)
/// - Tone mark after upper vowel on tall consonant -> high-left tone
/// - สระอำ (U+0E33) with tone mark (e.g. น้ำ, ต่ำ, ป้ำ) -> Nikhahit + Tone + Sara Aa
pub fn convert_thai_to_pua(input: &str, cfg: &ThaiFixConfig) -> String {
    let base = cfg.pua_base;
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len() + 8);
    let mut i = 0;

    let mut last_consonant: Option<u32> = None;
    let mut has_upper_above_last = false;

    while i < chars.len() {
        let ch = chars[i];
        let cp = ch as u32;

        if is_thai_consonant(cp) {
            last_consonant = Some(cp);
            has_upper_above_last = false;

            // Check lookahead for ญ / ฐ followed by lower vowel
            let next_cp = chars.get(i + 1).map(|&c| c as u32);
            if is_removable_tail_consonant(cp) && next_cp.map(is_lower_vowel).unwrap_or(false) {
                let mapped = if cp == 0x0E10 {
                    base + 0x00 // ฐ ไร้เชิง
                } else {
                    base + 0x0F // ญ ไร้เชิง
                };
                out.push(char::from_u32(mapped).unwrap_or(ch));
            } else {
                out.push(ch);
            }
            i += 1;
            continue;
        }

        // Lower vowels: ุ ู ฺ
        if is_lower_vowel(cp) {
            if let Some(cons) = last_consonant {
                if is_deep_descender_consonant(cons) {
                    let offset = match cp {
                        0x0E38 => 0x18,
                        0x0E39 => 0x19,
                        _ => 0x1A,
                    };
                    out.push(char::from_u32(base + offset).unwrap_or(ch));
                    i += 1;
                    continue;
                }
            }
            out.push(ch);
            i += 1;
            continue;
        }

        // Upper vowels: ิ ี ึ ื ั ็ ํ
        if is_upper_vowel(cp) {
            has_upper_above_last = true;
            if let Some(cons) = last_consonant {
                if is_tall_consonant(cons, cfg.include_lo_chula_tall) {
                    let offset = match cp {
                        0x0E34 => Some(0x01),
                        0x0E35 => Some(0x02),
                        0x0E36 => Some(0x03),
                        0x0E37 => Some(0x04),
                        0x0E31 => Some(0x10),
                        0x0E47 => Some(0x11),
                        0x0E4D => Some(0x12),
                        _ => None,
                    };
                    if let Some(off) = offset {
                        out.push(char::from_u32(base + off).unwrap_or(ch));
                        i += 1;
                        continue;
                    }
                }
            }
            out.push(ch);
            i += 1;
            continue;
        }

        // Tone marks + Thanthakhat: ่ ้ ๊ ๋ ์
        if is_tone_or_killer(cp) {
            let tone_idx = cp - 0x0E48; // 0..=4
            let next_is_sara_am = chars.get(i + 1).map(|&c| c as u32 == 0x0E33).unwrap_or(false);
            let is_tall = last_consonant
                .map(|c| is_tall_consonant(c, cfg.include_lo_chula_tall))
                .unwrap_or(false);

            if next_is_sara_am {
                // Decompose tone + ำ into: Nikhahit (left-shifted if tall) + high tone (left-shifted if tall) + า
                let nikhahit = if is_tall {
                    char::from_u32(base + 0x12).unwrap_or('\u{0E4D}')
                } else {
                    '\u{0E4D}'
                };
                let tone_ch = if is_tall {
                    char::from_u32(base + 0x13 + tone_idx).unwrap_or(ch)
                } else {
                    ch
                };
                out.push(nikhahit);
                out.push(tone_ch);
                out.push('\u{0E32}');
                last_consonant = None;
                has_upper_above_last = false;
                i += 2;
                continue;
            }

            let mapped = if has_upper_above_last {
                if is_tall {
                    char::from_u32(base + 0x13 + tone_idx).unwrap_or(ch)
                } else {
                    ch
                }
            } else if last_consonant.is_some() {
                if is_tall {
                    char::from_u32(base + 0x05 + tone_idx).unwrap_or(ch)
                } else {
                    char::from_u32(base + 0x0A + tone_idx).unwrap_or(ch)
                }
            } else {
                ch
            };
            out.push(mapped);
            i += 1;
            continue;
        }

        // Reset syllable tracking on spacing chars
        if !is_combining_non_spacing(cp) {
            last_consonant = None;
            has_upper_above_last = false;
        }
        out.push(ch);
        i += 1;
    }

    out
}

fn is_combining_non_spacing(cp: u32) -> bool {
    is_upper_vowel(cp) || is_lower_vowel(cp) || is_tone_or_killer(cp)
}
