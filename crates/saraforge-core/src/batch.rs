use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::atlas::bitmap::export_bmfont_files;
use crate::atlas::sdf::export_sdf_files;
use crate::error::{Result, SaraForgeError};
use crate::merge::{compile_project_ttf, load_project_sources, FontSourceBytes};
use crate::project::{ExportFormatKind, SaraForgeProject};
use crate::thai::tables_export::export_pua_pack;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedFileEntry {
    pub target_id: String,
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchExportSummary {
    pub output_dir: String,
    pub glyph_count: usize,
    pub visible_glyph_count: usize,
    pub files: Vec<ExportedFileEntry>,
}

pub fn run_batch_export<F>(
    project: &SaraForgeProject,
    out_dir: &Path,
    mut on_progress: F,
) -> Result<BatchExportSummary>
where
    F: FnMut(&str, usize, usize),
{
    std::fs::create_dir_all(out_dir).map_err(|e| SaraForgeError::Io {
        path: out_dir.display().to_string(),
        source: e,
    })?;

    let (base_b, thai_b, fb_b) = load_project_sources(project)?;
    let sources = FontSourceBytes {
        base: base_b
            .as_deref()
            .map(|b| (b, project.sources.base_font.as_ref().map(|s| s.face_index).unwrap_or(0))),
        thai: thai_b
            .as_deref()
            .map(|b| (b, project.sources.thai_font.as_ref().map(|s| s.face_index).unwrap_or(0))),
        fallback: fb_b
            .as_deref()
            .map(|b| (b, project.sources.fallback_font.as_ref().map(|s| s.face_index).unwrap_or(0))),
    };

    let compiled = compile_project_ttf(project, sources)?;
    let safe_stem = sanitize_stem(&project.family_name);
    let enabled: Vec<_> = project.export_targets.iter().filter(|t| t.enabled).collect();
    let total = enabled.len().max(1);
    let mut files = Vec::new();

    for (idx, target) in enabled.iter().enumerate() {
        on_progress(&target.label, idx, total);
        let t_stem = if enabled.iter().filter(|t| t.format == target.format).count() > 1 {
            format!("{safe_stem}_{}_{}px", sanitize_stem(&target.id), target.font_size)
        } else {
            safe_stem.clone()
        };

        let paths: Vec<String> = match target.format {
            ExportFormatKind::Ttf | ExportFormatKind::Otf => {
                let ext = if target.format == ExportFormatKind::Otf {
                    "otf"
                } else {
                    "ttf"
                };
                let p = out_dir.join(format!("{t_stem}.{ext}"));
                std::fs::write(&p, &compiled.bytes).map_err(|e| SaraForgeError::Io {
                    path: p.display().to_string(),
                    source: e,
                })?;
                vec![p.display().to_string()]
            }
            ExportFormatKind::BmFont => {
                export_bmfont_files(out_dir, &t_stem, &compiled.bytes, project, target)?
            }
            ExportFormatKind::SdfAtlas => {
                export_sdf_files(out_dir, &format!("{t_stem}_sdf"), &compiled.bytes, project, target, false)?
            }
            ExportFormatKind::MsdfAtlas => {
                export_sdf_files(out_dir, &format!("{t_stem}_msdf"), &compiled.bytes, project, target, true)?
            }
            ExportFormatKind::PuaTablePack => {
                export_pua_pack(out_dir, &safe_stem, &project.thai_fix)?
            }
        };

        for p in paths {
            let bytes = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            files.push(ExportedFileEntry {
                target_id: target.id.clone(),
                path: p,
                bytes,
            });
        }
    }

    on_progress("Complete", total, total);
    Ok(BatchExportSummary {
        output_dir: out_dir.display().to_string(),
        glyph_count: compiled.glyph_count,
        visible_glyph_count: compiled.visible_glyph_count,
        files,
    })
}

fn sanitize_stem(name: &str) -> String {
    let s: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "SaraForgeGame".into()
    } else {
        s
    }
}
