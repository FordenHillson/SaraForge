use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThaiGlyphRole {
    ConsonantNormal,
    ConsonantTall,
    ConsonantRemovableTail,
    ConsonantDeepDescender,
    UpperVowel,
    LowerVowel,
    ToneMark,
    NikhahitOrSign,
    SaraAm,
    LeadingVowel,
    FollowingVowel,
    ThaiDigit,
    ThaiPunctuation,
    PuaAdjusted,
    NonThai,
}

pub fn is_thai_block(cp: u32) -> bool {
    (0x0E00..=0x0E7F).contains(&cp)
}

pub fn is_thai_consonant(cp: u32) -> bool {
    (0x0E01..=0x0E2E).contains(&cp)
}

pub fn is_tall_consonant(cp: u32, include_lo_chula: bool) -> bool {
    matches!(cp, 0x0E1B | 0x0E1D | 0x0E1F) || (include_lo_chula && cp == 0x0E2C)
}

pub fn is_removable_tail_consonant(cp: u32) -> bool {
    matches!(cp, 0x0E0D | 0x0E10) // ญ, ฐ
}

pub fn is_deep_descender_consonant(cp: u32) -> bool {
    matches!(cp, 0x0E0E | 0x0E0F) // ฎ, ฏ
}

pub fn is_upper_vowel(cp: u32) -> bool {
    matches!(
        cp,
        0x0E31 | 0x0E34 | 0x0E35 | 0x0E36 | 0x0E37 | 0x0E47 | 0x0E4D | 0x0E4E
    )
}

pub fn is_lower_vowel(cp: u32) -> bool {
    matches!(cp, 0x0E38 | 0x0E39 | 0x0E3A)
}

pub fn is_tone_or_killer(cp: u32) -> bool {
    matches!(cp, 0x0E48 | 0x0E49 | 0x0E4A | 0x0E4B | 0x0E4C)
}

pub fn is_combining_mark(cp: u32) -> bool {
    is_upper_vowel(cp) || is_lower_vowel(cp) || is_tone_or_killer(cp)
}

pub fn classify_thai_role(cp: u32, pua_base: u32, include_lo_chula: bool) -> ThaiGlyphRole {
    if (pua_base..=pua_base + 0x1A).contains(&cp) {
        return ThaiGlyphRole::PuaAdjusted;
    }
    match cp {
        0x0E1B | 0x0E1D | 0x0E1F => ThaiGlyphRole::ConsonantTall,
        0x0E2C if include_lo_chula => ThaiGlyphRole::ConsonantTall,
        0x0E0D | 0x0E10 => ThaiGlyphRole::ConsonantRemovableTail,
        0x0E0E | 0x0E0F => ThaiGlyphRole::ConsonantDeepDescender,
        0x0E01..=0x0E2E => ThaiGlyphRole::ConsonantNormal,
        0x0E31 | 0x0E34 | 0x0E35 | 0x0E36 | 0x0E37 => ThaiGlyphRole::UpperVowel,
        0x0E38 | 0x0E39 | 0x0E3A => ThaiGlyphRole::LowerVowel,
        0x0E48..=0x0E4C => ThaiGlyphRole::ToneMark,
        0x0E47 | 0x0E4D | 0x0E4E => ThaiGlyphRole::NikhahitOrSign,
        0x0E33 => ThaiGlyphRole::SaraAm,
        0x0E40..=0x0E44 => ThaiGlyphRole::LeadingVowel,
        0x0E30 | 0x0E32 | 0x0E45 => ThaiGlyphRole::FollowingVowel,
        0x0E50..=0x0E59 => ThaiGlyphRole::ThaiDigit,
        0x0E2F | 0x0E3F | 0x0E46 | 0x0E4F | 0x0E5A | 0x0E5B => ThaiGlyphRole::ThaiPunctuation,
        _ => ThaiGlyphRole::NonThai,
    }
}
