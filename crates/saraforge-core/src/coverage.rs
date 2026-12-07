use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

use crate::project::SaraForgeProject;
use crate::slots::{build_slot_catalog, CharacterSlotInfo, SlotCategory, SlotStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CategoryHealth {
    pub category: SlotCategory,
    pub total: usize,
    pub covered: usize,
    pub missing_codepoints: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CoverageReport {
    pub thai_consonants: CategoryHealth,
    pub thai_vowels_tones: CategoryHealth,
    pub thai_digits: CategoryHealth,
    pub thai_pua: CategoryHealth,
    pub latin_upper: CategoryHealth,
    pub latin_lower: CategoryHealth,
    pub digits: CategoryHealth,
    pub symbols: CategoryHealth,
    pub zero_width: CategoryHealth,
    pub total_ready: usize,
    pub total_slots: usize,
    pub has_zero_width_space: bool,
    pub slots: Vec<CharacterSlotInfo>,
}

pub fn compute_coverage_report(
    project: &SaraForgeProject,
    base_cps: &BTreeSet<u32>,
    thai_cps: &BTreeSet<u32>,
    fallback_cps: &BTreeSet<u32>,
) -> CoverageReport {
    let slots = build_slot_catalog(project, |cp| {
        let is_thai = (0x0E00..=0x0E7F).contains(&cp);
        if is_thai && thai_cps.contains(&cp) {
            SlotStatus::FromThaiFont
        } else if base_cps.contains(&cp) {
            SlotStatus::FromBaseFont
        } else if thai_cps.contains(&cp) {
            SlotStatus::FromThaiFont
        } else if fallback_cps.contains(&cp) {
            SlotStatus::FromFallbackFont
        } else {
            SlotStatus::Empty
        }
    });

    let summarize = |cat: SlotCategory| -> CategoryHealth {
        let filtered: Vec<&CharacterSlotInfo> =
            slots.iter().filter(|s| s.category == cat).collect();
        let total = filtered.len();
        let mut covered = 0;
        let mut missing = Vec::new();
        for s in filtered {
            if s.status != SlotStatus::Empty {
                covered += 1;
            } else {
                missing.push(s.codepoint);
            }
        }
        CategoryHealth {
            category: cat,
            total,
            covered,
            missing_codepoints: missing,
        }
    };

    let total_ready = slots.iter().filter(|s| s.status != SlotStatus::Empty).count();
    let total_slots = slots.len();
    let has_zero_width_space = slots
        .iter()
        .find(|s| s.codepoint == 0x200B)
        .map(|s| s.status != SlotStatus::Empty)
        .unwrap_or(false);

    CoverageReport {
        thai_consonants: summarize(SlotCategory::ThaiConsonants),
        thai_vowels_tones: summarize(SlotCategory::ThaiVowelsTones),
        thai_digits: summarize(SlotCategory::ThaiDigits),
        thai_pua: summarize(SlotCategory::ThaiPua),
        latin_upper: summarize(SlotCategory::LatinUpper),
        latin_lower: summarize(SlotCategory::LatinLower),
        digits: summarize(SlotCategory::Digits),
        symbols: summarize(SlotCategory::Symbols),
        zero_width: summarize(SlotCategory::ZeroWidth),
        total_ready,
        total_slots,
        has_zero_width_space,
        slots,
    }
}
