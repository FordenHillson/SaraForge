use serde::{Deserialize, Serialize};

use crate::project::SaraForgeProject;
use crate::thai::classes::{classify_thai_role, ThaiGlyphRole};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotCategory {
    ThaiConsonants,
    ThaiVowelsTones,
    ThaiDigits,
    ThaiPua,
    LatinUpper,
    LatinLower,
    Digits,
    Symbols,
    ZeroWidth,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotStatus {
    Empty,
    FromBaseFont,
    FromThaiFont,
    FromFallbackFont,
    UserEdited,
    PuaAuto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CharacterSlotInfo {
    pub codepoint: u32,
    pub codepoint_hex: String,
    pub display_char: String,
    pub label_th: String,
    pub label_en: String,
    pub category: SlotCategory,
    pub thai_role: ThaiGlyphRole,
    pub status: SlotStatus,
    pub is_combining: bool,
}

pub struct PuaSlotSpec {
    pub offset: u32,
    pub source_cp: u32,
    pub label_th: &'static str,
    pub label_en: &'static str,
    pub is_mark: bool,
}

pub const PUA_SPECS: &[PuaSlotSpec] = &[
    PuaSlotSpec { offset: 0x00, source_cp: 0x0E10, label_th: "ฐ ไร้เชิง (ก่อน ุ/ู)", label_en: "Tho Than tail-less", is_mark: false },
    PuaSlotSpec { offset: 0x01, source_cp: 0x0E34, label_th: "ิ ซ้าย (บน ป/ฝ/ฟ)", label_en: "Sara I left (tall)", is_mark: true },
    PuaSlotSpec { offset: 0x02, source_cp: 0x0E35, label_th: "ี ซ้าย (บน ป/ฝ/ฟ)", label_en: "Sara Ii left (tall)", is_mark: true },
    PuaSlotSpec { offset: 0x03, source_cp: 0x0E36, label_th: "ึ ซ้าย (บน ป/ฝ/ฟ)", label_en: "Sara Ue left (tall)", is_mark: true },
    PuaSlotSpec { offset: 0x04, source_cp: 0x0E37, label_th: "ื ซ้าย (บน ป/ฝ/ฟ)", label_en: "Sara Uee left (tall)", is_mark: true },
    PuaSlotSpec { offset: 0x05, source_cp: 0x0E48, label_th: "่ ต่ำ+ซ้าย (ป/ฝ/ฟ)", label_en: "Mai Ek low-left", is_mark: true },
    PuaSlotSpec { offset: 0x06, source_cp: 0x0E49, label_th: "้ ต่ำ+ซ้าย (ป/ฝ/ฟ)", label_en: "Mai Tho low-left", is_mark: true },
    PuaSlotSpec { offset: 0x07, source_cp: 0x0E4A, label_th: "๊ ต่ำ+ซ้าย (ป/ฝ/ฟ)", label_en: "Mai Tri low-left", is_mark: true },
    PuaSlotSpec { offset: 0x08, source_cp: 0x0E4B, label_th: "๋ ต่ำ+ซ้าย (ป/ฝ/ฟ)", label_en: "Mai Chattawa low-left", is_mark: true },
    PuaSlotSpec { offset: 0x09, source_cp: 0x0E4C, label_th: "์ ต่ำ+ซ้าย (ป/ฝ/ฟ)", label_en: "Thanthakhat low-left", is_mark: true },
    PuaSlotSpec { offset: 0x0A, source_cp: 0x0E48, label_th: "่ ต่ำ (ไม่มีสระบน)", label_en: "Mai Ek low", is_mark: true },
    PuaSlotSpec { offset: 0x0B, source_cp: 0x0E49, label_th: "้ ต่ำ (ไม่มีสระบน)", label_en: "Mai Tho low", is_mark: true },
    PuaSlotSpec { offset: 0x0C, source_cp: 0x0E4A, label_th: "๊ ต่ำ (ไม่มีสระบน)", label_en: "Mai Tri low", is_mark: true },
    PuaSlotSpec { offset: 0x0D, source_cp: 0x0E4B, label_th: "๋ ต่ำ (ไม่มีสระบน)", label_en: "Mai Chattawa low", is_mark: true },
    PuaSlotSpec { offset: 0x0E, source_cp: 0x0E4C, label_th: "์ ต่ำ (ไม่มีสระบน)", label_en: "Thanthakhat low", is_mark: true },
    PuaSlotSpec { offset: 0x0F, source_cp: 0x0E0D, label_th: "ญ ไร้เชิง (ก่อน ุ/ู)", label_en: "Yo Ying tail-less", is_mark: false },
    PuaSlotSpec { offset: 0x10, source_cp: 0x0E31, label_th: "ั ซ้าย (บน ป/ฝ/ฟ)", label_en: "Mai Han-Akat left", is_mark: true },
    PuaSlotSpec { offset: 0x11, source_cp: 0x0E47, label_th: "็ ซ้าย (บน ป/ฝ/ฟ)", label_en: "Mai Taikhu left", is_mark: true },
    PuaSlotSpec { offset: 0x12, source_cp: 0x0E4D, label_th: "ํ ซ้าย (บน ป/ฝ/ฟ)", label_en: "Nikhahit left", is_mark: true },
    PuaSlotSpec { offset: 0x13, source_cp: 0x0E48, label_th: "่ สูง+ซ้าย (ป/ฝ/ฟ+สระ)", label_en: "Mai Ek high-left", is_mark: true },
    PuaSlotSpec { offset: 0x14, source_cp: 0x0E49, label_th: "้ สูง+ซ้าย (ป/ฝ/ฟ+สระ)", label_en: "Mai Tho high-left", is_mark: true },
    PuaSlotSpec { offset: 0x15, source_cp: 0x0E4A, label_th: "๊ สูง+ซ้าย (ป/ฝ/ฟ+สระ)", label_en: "Mai Tri high-left", is_mark: true },
    PuaSlotSpec { offset: 0x16, source_cp: 0x0E4B, label_th: "๋ สูง+ซ้าย (ป/ฝ/ฟ+สระ)", label_en: "Mai Chattawa high-left", is_mark: true },
    PuaSlotSpec { offset: 0x17, source_cp: 0x0E4C, label_th: "์ สูง+ซ้าย (ป/ฝ/ฟ+สระ)", label_en: "Thanthakhat high-left", is_mark: true },
    PuaSlotSpec { offset: 0x18, source_cp: 0x0E38, label_th: "ุ ล่าง (ใต้ ฎ/ฏ)", label_en: "Sara U deep (ฎ/ฏ)", is_mark: true },
    PuaSlotSpec { offset: 0x19, source_cp: 0x0E39, label_th: "ู ล่าง (ใต้ ฎ/ฏ)", label_en: "Sara Uu deep (ฎ/ฏ)", is_mark: true },
    PuaSlotSpec { offset: 0x1A, source_cp: 0x0E3A, label_th: "ฺ ล่าง (ใต้ ฎ/ฏ)", label_en: "Phinthu deep (ฎ/ฏ)", is_mark: true },
];

pub fn thai_char_name(cp: u32) -> (&'static str, &'static str) {
    match cp {
        0x0E01 => ("ก ไก่", "Ko Kai"),
        0x0E02 => ("ข ไข่", "Kho Khai"),
        0x0E03 => ("ฃ ขวด", "Kho Khuat"),
        0x0E04 => ("ค ควาย", "Kho Khwai"),
        0x0E05 => ("ฅ คน", "Kho Khon"),
        0x0E06 => ("ฆ ระฆัง", "Kho Rakhang"),
        0x0E07 => ("ง งู", "Ngo Ngu"),
        0x0E08 => ("จ จาน", "Cho Chan"),
        0x0E09 => ("ฉ ฉิ่ง", "Cho Ching"),
        0x0E0A => ("ช ช้าง", "Cho Chang"),
        0x0E0B => ("ซ โซ่", "So So"),
        0x0E0C => ("ฌ เฌอ", "Cho Choe"),
        0x0E0D => ("ญ หญิง (มีเชิง)", "Yo Ying"),
        0x0E0E => ("ฎ ชฎา (เชิงลึก)", "Do Chada"),
        0x0E0F => ("ฏ ปฏัก (เชิงลึก)", "To Patak"),
        0x0E10 => ("ฐ ฐาน (มีเชิง)", "Tho Than"),
        0x0E11 => ("ฑ มณโฑ", "Tho Montho"),
        0x0E12 => ("ฒ ผู้เฒ่า", "Tho Phuthao"),
        0x0E13 => ("ณ เณร", "No Nen"),
        0x0E14 => ("ด เด็ก", "Do Dek"),
        0x0E15 => ("ต เต่า", "To Tao"),
        0x0E16 => ("ถ ถุง", "Tho Thung"),
        0x0E17 => ("ท ทหาร", "Tho Thahan"),
        0x0E18 => ("ธ ธง", "Tho Thong"),
        0x0E19 => ("น หนู", "No Nu"),
        0x0E1A => ("บ ใบไม้", "Bo Baimai"),
        0x0E1B => ("ป ปลา (หางยาว)", "Po Pla (tall)"),
        0x0E1C => ("ผ ผึ้ง", "Pho Phung"),
        0x0E1D => ("ฝ ฝา (หางยาว)", "Fo Fa (tall)"),
        0x0E1E => ("พ พาน", "Pho Phan"),
        0x0E1F => ("ฟ ฟัน (หางยาว)", "Fo Fan (tall)"),
        0x0E20 => ("ภ สำเภา", "Pho Samphao"),
        0x0E21 => ("ม ม้า", "Mo Ma"),
        0x0E22 => ("ย ยักษ์", "Yo Yak"),
        0x0E23 => ("ร เรือ", "Ro Ruea"),
        0x0E24 => ("ฤ ฤๅษี", "Rue"),
        0x0E25 => ("ล ลิง", "Lo Ling"),
        0x0E26 => ("ฦ ฦๅ", "Lue"),
        0x0E27 => ("ว แหวน", "Wo Waen"),
        0x0E28 => ("ศ ศาลา", "So Sala"),
        0x0E29 => ("ษ ฤาษี", "So Rusi"),
        0x0E2A => ("ส เสือ", "So Sua"),
        0x0E2B => ("ห หีบ", "Ho Hip"),
        0x0E2C => ("ฬ จุฬา (หางยาว)", "Lo Chula (tall)"),
        0x0E2D => ("อ อ่าง", "O Ang"),
        0x0E2E => ("ฮ นกฮูก", "Ho Nokhuk"),
        0x0E2F => ("ฯ ไปยาลน้อย", "Paiyannoi"),
        0x0E30 => ("ะ สระอะ", "Sara A"),
        0x0E31 => ("ั ไม้หันอากาศ", "Mai Han-Akat"),
        0x0E32 => ("า สระอา", "Sara Aa"),
        0x0E33 => ("ำ สระอำ", "Sara Am"),
        0x0E34 => ("ิ สระอิ", "Sara I"),
        0x0E35 => ("ี สระอี", "Sara Ii"),
        0x0E36 => ("ึ สระอึ", "Sara Ue"),
        0x0E37 => ("ื สระอือ", "Sara Uee"),
        0x0E38 => ("ุ สระอุ", "Sara U"),
        0x0E39 => ("ู สระอู", "Sara Uu"),
        0x0E3A => ("ฺ พินทุ", "Phinthu"),
        0x0E3F => ("฿ บาท", "Baht Sign"),
        0x0E40 => ("เ สระเอ", "Sara E"),
        0x0E41 => ("แ สระแอ", "Sara Ae"),
        0x0E42 => ("โ สระโอ", "Sara O"),
        0x0E43 => ("ใ ไม้ม้วน", "Sara Ai Maimuan"),
        0x0E44 => ("ไ ไม้มลาย", "Sara Ai Maimalai"),
        0x0E45 => ("ๅ ลากข้าง", "Lakkhangyao"),
        0x0E46 => ("ๆ ไม้ยมก", "Maiyamok"),
        0x0E47 => ("็ ไม้ไต่คู้", "Maitaikhu"),
        0x0E48 => ("่ ไม้เอก", "Mai Ek"),
        0x0E49 => ("้ ไม้โท", "Mai Tho"),
        0x0E4A => ("๊ ไม้ตรี", "Mai Tri"),
        0x0E4B => ("๋ ไม้จัตวา", "Mai Chattawa"),
        0x0E4C => ("์ การันต์", "Thanthakhat"),
        0x0E4D => ("ํ นิคหิต", "Nikhahit"),
        0x0E4E => ("๎ ยามักการ", "Yamakkan"),
        0x0E4F => ("๏ ฟองมัน", "Fongman"),
        0x0E50..=0x0E59 => ("เลขไทย", "Thai Digit"),
        0x0E5A => ("๚ อังคั่นคู่", "Angkhankhu"),
        0x0E5B => ("๛ โคมูตร", "Khomut"),
        0x200B => ("ช่องตัดคำ ZWSP", "Zero-Width Space"),
        0x200C => ("ตัวเชื่อม ZWNJ", "Zero-Width Non-Joiner"),
        0xFEFF => ("BOM / ZWNBSP", "Byte Order Mark"),
        _ => ("อักขระ", "Character"),
    }
}

pub fn default_codepoint_list(pua_base: u32) -> Vec<(u32, SlotCategory)> {
    let mut out = Vec::new();
    for cp in 0x0E01..=0x0E2E {
        out.push((cp, SlotCategory::ThaiConsonants));
    }
    let vowel_tones = [
        0x0E30, 0x0E31, 0x0E32, 0x0E33, 0x0E34, 0x0E35, 0x0E36, 0x0E37, 0x0E38, 0x0E39, 0x0E3A,
        0x0E40, 0x0E41, 0x0E42, 0x0E43, 0x0E44, 0x0E45, 0x0E47, 0x0E48, 0x0E49, 0x0E4A, 0x0E4B,
        0x0E4C, 0x0E4D, 0x0E4E, 0x0E2F, 0x0E46, 0x0E3F, 0x0E4F, 0x0E5A, 0x0E5B,
    ];
    for cp in vowel_tones {
        out.push((cp, SlotCategory::ThaiVowelsTones));
    }
    for cp in 0x0E50..=0x0E59 {
        out.push((cp, SlotCategory::ThaiDigits));
    }
    for spec in PUA_SPECS {
        out.push((pua_base + spec.offset, SlotCategory::ThaiPua));
    }
    for cp in b'A'..=b'Z' {
        out.push((cp as u32, SlotCategory::LatinUpper));
    }
    for cp in b'a'..=b'z' {
        out.push((cp as u32, SlotCategory::LatinLower));
    }
    for cp in b'0'..=b'9' {
        out.push((cp as u32, SlotCategory::Digits));
    }
    let symbols = [
        0x0020, 0x0021, 0x0022, 0x0023, 0x0024, 0x0025, 0x0026, 0x0027, 0x0028, 0x0029, 0x002A,
        0x002B, 0x002C, 0x002D, 0x002E, 0x002F, 0x003A, 0x003B, 0x003C, 0x003D, 0x003E, 0x003F,
        0x0040, 0x005B, 0x005C, 0x005D, 0x005E, 0x005F, 0x0060, 0x007B, 0x007C, 0x007D, 0x007E,
        0x2013, 0x2014, 0x2026, 0x00A9, 0x2122,
    ];
    for cp in symbols {
        out.push((cp, SlotCategory::Symbols));
    }
    for cp in [0x200B, 0x200C, 0xFEFF] {
        out.push((cp, SlotCategory::ZeroWidth));
    }
    out
}

pub fn build_slot_catalog<F>(project: &SaraForgeProject, has_in_sources: F) -> Vec<CharacterSlotInfo>
where
    F: Fn(u32) -> SlotStatus,
{
    let pua_base = project.thai_fix.pua_base;
    let mut all = default_codepoint_list(pua_base);
    for &cp in &project.custom_codepoints {
        if !all.iter().any(|(c, _)| *c == cp) {
            all.push((cp, SlotCategory::Custom));
        }
    }

    all.into_iter()
        .map(|(cp, category)| {
            let thai_role = classify_thai_role(cp, pua_base, project.thai_fix.include_lo_chula_tall);
            let (display_char, label_th, label_en, is_combining) =
                if let Some(spec) = PUA_SPECS.iter().find(|s| pua_base + s.offset == cp) {
                    let ch = char::from_u32(spec.source_cp).unwrap_or('?');
                    (
                        ch.to_string(),
                        spec.label_th.to_string(),
                        spec.label_en.to_string(),
                        spec.is_mark,
                    )
                } else {
                    let ch = if cp == 0x0020 {
                        "␣".to_string()
                    } else if matches!(cp, 0x200B | 0x200C | 0xFEFF) {
                        "ZW".to_string()
                    } else {
                        char::from_u32(cp).map(|c| c.to_string()).unwrap_or_default()
                    };
                    let (th, en) = if (0x0E00..=0x0E7F).contains(&cp)
                        || matches!(cp, 0x200B | 0x200C | 0xFEFF)
                    {
                        let (t, e) = thai_char_name(cp);
                        (t.to_string(), e.to_string())
                    } else {
                        let s = if cp == 0x0020 {
                            "Space".to_string()
                        } else {
                            ch.clone()
                        };
                        (s.clone(), s)
                    };
                    (
                        ch,
                        th,
                        en,
                        crate::thai::classes::is_combining_mark(cp),
                    )
                };

            let status = if project.glyph_overrides.contains_key(&cp) {
                SlotStatus::UserEdited
            } else if category == SlotCategory::ThaiPua && project.thai_fix.enable_pua {
                let src_status = has_in_sources(
                    PUA_SPECS
                        .iter()
                        .find(|s| pua_base + s.offset == cp)
                        .map(|s| s.source_cp)
                        .unwrap_or(cp),
                );
                if src_status != SlotStatus::Empty {
                    SlotStatus::PuaAuto
                } else {
                    SlotStatus::Empty
                }
            } else {
                has_in_sources(cp)
            };

            CharacterSlotInfo {
                codepoint: cp,
                codepoint_hex: format!("U+{:04X}", cp),
                display_char,
                label_th,
                label_en,
                category,
                thai_role,
                status,
                is_combining,
            }
        })
        .collect()
}
