use kurbo::{CubicBez, Point};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use ttf_parser::{Face, OutlineBuilder};

use crate::error::{Result, SaraForgeError};
use crate::project::{EditableGlyph, GlyphAnchor, GlyphContour, GlyphOrigin, PathPoint};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontFaceSummary {
    pub path: String,
    pub face_index: u32,
    pub face_count: u32,
    pub family_name: String,
    pub style_name: String,
    pub units_per_em: u16,
    pub ascender: i16,
    pub descender: i16,
    pub line_gap: i16,
    pub glyph_count: u16,
    pub has_thai: bool,
    pub has_latin: bool,
    pub has_gpos: bool,
    pub has_gsub: bool,
    pub is_cff: bool,
    pub thai_glyph_count: usize,
    pub missing_thai_codepoints: Vec<u32>,
    pub has_zero_width_space: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemFontItem {
    pub path: String,
    pub face_index: u32,
    pub family_name: String,
    pub style_name: String,
    pub has_thai: bool,
    pub has_latin: bool,
}

pub fn read_font_bytes(path: &Path) -> Result<Vec<u8>> {
    std::fs::read(path).map_err(|e| SaraForgeError::Io {
        path: path.display().to_string(),
        source: e,
    })
}

pub fn inspect_font_bytes(path_label: &str, bytes: &[u8], face_index: u32) -> Result<FontFaceSummary> {
    let face_count = ttf_parser::fonts_in_collection(bytes).unwrap_or(1);
    let idx = face_index.min(face_count.saturating_sub(1));
    let face = Face::parse(bytes, idx)
        .map_err(|e| SaraForgeError::InvalidFont(path_label.to_string(), e.to_string()))?;

    let family_name = extract_name(&face, ttf_parser::name_id::TYPOGRAPHIC_FAMILY)
        .or_else(|| extract_name(&face, ttf_parser::name_id::FAMILY))
        .unwrap_or_else(|| {
            Path::new(path_label)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Unknown")
                .to_string()
        });
    let style_name = extract_name(&face, ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY)
        .or_else(|| extract_name(&face, ttf_parser::name_id::SUBFAMILY))
        .unwrap_or_else(|| "Regular".to_string());

    let thai_required = essential_thai_codepoints();
    let mut thai_present = 0usize;
    let mut missing_thai = Vec::new();
    for &cp in &thai_required {
        if let Some(ch) = char::from_u32(cp) {
            if face.glyph_index(ch).is_some() {
                thai_present += 1;
            } else {
                missing_thai.push(cp);
            }
        }
    }

    let has_latin = (b'A'..=b'Z').all(|b| face.glyph_index(b as char).is_some())
        && (b'a'..=b'z').all(|b| face.glyph_index(b as char).is_some());

    let has_gpos = face.tables().gpos.is_some();
    let has_gsub = face.tables().gsub.is_some();
    let is_cff = face.tables().cff.is_some() || face.tables().glyf.is_none();
    let has_zero_width_space = face.glyph_index('\u{200B}').is_some();

    Ok(FontFaceSummary {
        path: path_label.to_string(),
        face_index: idx,
        face_count,
        family_name,
        style_name,
        units_per_em: face.units_per_em(),
        ascender: face.ascender(),
        descender: face.descender(),
        line_gap: face.line_gap(),
        glyph_count: face.number_of_glyphs(),
        has_thai: thai_present >= 40,
        has_latin,
        has_gpos,
        has_gsub,
        is_cff,
        thai_glyph_count: thai_present,
        missing_thai_codepoints: missing_thai,
        has_zero_width_space,
    })
}

pub fn list_ttc_faces(path: &Path) -> Result<Vec<FontFaceSummary>> {
    let bytes = read_font_bytes(path)?;
    let count = ttf_parser::fonts_in_collection(&bytes).unwrap_or(1);
    let label = path.display().to_string();
    let mut out = Vec::with_capacity(count as usize);
    for idx in 0..count {
        out.push(inspect_font_bytes(&label, &bytes, idx)?);
    }
    Ok(out)
}

pub fn extract_name(face: &Face<'_>, name_id: u16) -> Option<String> {
    let mut best: Option<(u8, String)> = None;
    for name in face.names() {
        if name.name_id != name_id {
            continue;
        }
        let s = if name.is_unicode() {
            name.to_string()
        } else {
            // Try Latin1 / MacRoman fallback
            let bytes = name.name;
            if bytes.is_ascii() {
                Some(String::from_utf8_lossy(bytes).into_owned())
            } else {
                None
            }
        };
        if let Some(val) = s {
            let trimmed = val.trim().to_string();
            if trimmed.is_empty() {
                continue;
            }
            let prio = match (name.platform_id, name.language_id) {
                (ttf_parser::PlatformId::Windows, 0x0409) => 3,
                (ttf_parser::PlatformId::Windows, _) => 2,
                (ttf_parser::PlatformId::Unicode, _) => 2,
                _ => 1,
            };
            if best.as_ref().map(|(p, _)| prio > *p).unwrap_or(true) {
                best = Some((prio, trimmed));
            }
        }
    }
    best.map(|(_, s)| s)
}

pub fn essential_thai_codepoints() -> Vec<u32> {
    let mut cps = Vec::new();
    for cp in 0x0E01..=0x0E3A {
        cps.push(cp);
    }
    for cp in 0x0E3F..=0x0E4E {
        cps.push(cp);
    }
    for cp in 0x0E50..=0x0E59 {
        cps.push(cp);
    }
    cps
}

pub fn collect_supported_codepoints(face: &Face<'_>) -> BTreeSet<u32> {
    let mut set = BTreeSet::new();
    if let Some(cmap) = face.tables().cmap {
        for sub in cmap.subtables {
            if sub.is_unicode() {
                sub.codepoints(|cp| {
                    if sub.glyph_index(cp).is_some() {
                        set.insert(cp);
                    }
                });
            }
        }
    }
    set
}

pub fn collect_supported_codepoints_from_bytes(bytes: &[u8], face_index: u32) -> Result<BTreeSet<u32>> {
    let face = Face::parse(bytes, face_index)
        .map_err(|e| SaraForgeError::InvalidFont("bytes".into(), e.to_string()))?;
    Ok(collect_supported_codepoints(&face))
}

pub fn extract_glyph_from_bytes(
    bytes: &[u8],
    face_index: u32,
    cp: u32,
    target_upem: u16,
    extra_scale: f64,
    dx: f64,
    dy: f64,
    advance_scale: f64,
) -> Result<Option<EditableGlyph>> {
    let face = Face::parse(bytes, face_index)
        .map_err(|e| SaraForgeError::InvalidFont("bytes".into(), e.to_string()))?;
    Ok(extract_glyph_from_face(
        &face,
        cp,
        target_upem,
        extra_scale,
        dx,
        dy,
        advance_scale,
    ))
}

pub fn enumerate_system_fonts() -> Vec<SystemFontItem> {
    let mut dirs = Vec::new();
    if let Ok(windir) = std::env::var("WINDIR") {
        dirs.push(PathBuf::from(windir).join("Fonts"));
    } else {
        dirs.push(PathBuf::from(r"C:\Windows\Fonts"));
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local_app).join("Microsoft").join("Windows").join("Fonts"));
    }

    let mut items = Vec::new();
    for dir in dirs {
        if !dir.exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            let ext_low = ext.to_ascii_lowercase();
            if !matches!(ext_low.as_str(), "ttf" | "otf" | "ttc") {
                continue;
            }
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let count = ttf_parser::fonts_in_collection(&bytes).unwrap_or(1).min(4);
            let path_str = path.display().to_string();
            for face_index in 0..count {
                if let Ok(summary) = inspect_font_bytes(&path_str, &bytes, face_index) {
                    items.push(SystemFontItem {
                        path: path_str.clone(),
                        face_index,
                        family_name: summary.family_name,
                        style_name: summary.style_name,
                        has_thai: summary.has_thai,
                        has_latin: summary.has_latin,
                    });
                }
            }
        }
    }
    items.sort_by(|a, b| {
        b.has_thai
            .cmp(&a.has_thai)
            .then_with(|| a.family_name.to_lowercase().cmp(&b.family_name.to_lowercase()))
            .then_with(|| a.style_name.cmp(&b.style_name))
    });
    items
}

struct QuadraticOutlineCollector {
    contours: Vec<GlyphContour>,
    current: Vec<PathPoint>,
    last: Point,
    scale: f64,
    dx: f64,
    dy: f64,
}

impl QuadraticOutlineCollector {
    fn new(scale: f64, dx: f64, dy: f64) -> Self {
        Self {
            contours: Vec::new(),
            current: Vec::new(),
            last: Point::ZERO,
            scale,
            dx,
            dy,
        }
    }

    fn map_pt(&self, x: f32, y: f32) -> (f64, f64) {
        (x as f64 * self.scale + self.dx, y as f64 * self.scale + self.dy)
    }

    fn push_point(&mut self, x: f64, y: f64, on_curve: bool) {
        if let Some(prev) = self.current.last() {
            if (prev.x - x).abs() < 1e-4 && (prev.y - y).abs() < 1e-4 && prev.on_curve == on_curve {
                return;
            }
        }
        self.current.push(PathPoint { x, y, on_curve });
    }
}

impl OutlineBuilder for QuadraticOutlineCollector {
    fn move_to(&mut self, x: f32, y: f32) {
        if !self.current.is_empty() {
            self.contours.push(GlyphContour {
                points: std::mem::take(&mut self.current),
            });
        }
        let (mx, my) = self.map_pt(x, y);
        self.last = Point::new(mx, my);
        self.push_point(mx, my, true);
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let (lx, ly) = self.map_pt(x, y);
        self.last = Point::new(lx, ly);
        self.push_point(lx, ly, true);
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (cx, cy) = self.map_pt(x1, y1);
        let (ex, ey) = self.map_pt(x, y);
        self.push_point(cx, cy, false);
        self.push_point(ex, ey, true);
        self.last = Point::new(ex, ey);
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (c1x, c1y) = self.map_pt(x1, y1);
        let (c2x, c2y) = self.map_pt(x2, y2);
        let (ex, ey) = self.map_pt(x, y);
        let cubic = CubicBez::new(
            self.last,
            Point::new(c1x, c1y),
            Point::new(c2x, c2y),
            Point::new(ex, ey),
        );
        for (_, _, quad) in cubic.to_quads(0.5) {
            self.push_point(quad.p1.x, quad.p1.y, false);
            self.push_point(quad.p2.x, quad.p2.y, true);
        }
        self.last = Point::new(ex, ey);
    }

    fn close(&mut self) {
        if self.current.len() >= 2 {
            let first = self.current[0].clone();
            let last = self.current[self.current.len() - 1].clone();
            if last.on_curve && (first.x - last.x).abs() < 1e-4 && (first.y - last.y).abs() < 1e-4
            {
                self.current.pop();
            }
        }
        if self.current.len() >= 3 {
            self.contours.push(GlyphContour {
                points: std::mem::take(&mut self.current),
            });
        } else {
            self.current.clear();
        }
    }
}

pub fn extract_glyph_from_face(
    face: &Face<'_>,
    cp: u32,
    target_upem: u16,
    extra_scale: f64,
    dx: f64,
    dy: f64,
    advance_scale: f64,
) -> Option<EditableGlyph> {
    let ch = char::from_u32(cp)?;
    let gid = face.glyph_index(ch)?;
    let src_upem = face.units_per_em().max(1) as f64;
    let total_scale = (target_upem as f64 / src_upem) * extra_scale;

    let mut collector = QuadraticOutlineCollector::new(total_scale, dx, dy);
    face.outline_glyph(gid, &mut collector);

    let adv = face.glyph_hor_advance(gid).unwrap_or(0) as f64
        * (target_upem as f64 / src_upem)
        * extra_scale
        * advance_scale;
    let lsb = face.glyph_hor_side_bearing(gid).unwrap_or(0) as f64 * total_scale + dx;

    let mut anchors = Vec::new();
    if let Some(bbox) = face.glyph_bounding_box(gid) {
        let min_x = bbox.x_min as f64 * total_scale + dx;
        let max_x = bbox.x_max as f64 * total_scale + dx;
        let min_y = bbox.y_min as f64 * total_scale + dy;
        let max_y = bbox.y_max as f64 * total_scale + dy;
        if crate::thai::classes::is_thai_consonant(cp) {
            let top_x = if crate::thai::classes::is_tall_consonant(cp, true) {
                min_x + (max_x - min_x) * 0.38
            } else {
                (min_x + max_x) * 0.5
            };
            anchors.push(GlyphAnchor {
                name: "top".into(),
                x: top_x.round() as i16,
                y: (max_y + 20.0).round() as i16,
            });
            anchors.push(GlyphAnchor {
                name: "bottom".into(),
                x: ((min_x + max_x) * 0.5).round() as i16,
                y: (min_y - 20.0).round() as i16,
            });
        }
    }

    Some(EditableGlyph {
        codepoint: cp,
        advance_width: adv.round() as i32,
        lsb: lsb.round() as i32,
        pixel_bitmap: None,
        contours: collector.contours,
        anchors,
        origin: GlyphOrigin::Imported,
    })
}
