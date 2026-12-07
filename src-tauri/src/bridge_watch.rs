use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter};

use saraforge_core::bridge::BridgeFormat;
use saraforge_core::glyph_convert::parse_codepoint_from_filename;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeWatchStatus {
    pub active: bool,
    pub kind: String,
    pub format: BridgeFormat,
    pub path: String,
    pub codepoint: Option<u32>,
}

impl Default for BridgeWatchStatus {
    fn default() -> Self {
        Self {
            active: false,
            kind: "idle".into(),
            format: BridgeFormat::Svg,
            path: String::new(),
            codepoint: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct BridgeFileChangedEvent {
    pub codepoint: u32,
    pub path: String,
    pub format: BridgeFormat,
}

pub struct BridgeWatcherController {
    stop_flag: Arc<AtomicBool>,
    pub status: BridgeWatchStatus,
}

impl BridgeWatcherController {
    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

impl Drop for BridgeWatcherController {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

fn read_sig(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    Some((mtime, meta.len()))
}

pub fn start_single_watch(
    app: AppHandle,
    path: PathBuf,
    codepoint: u32,
    format: BridgeFormat,
) -> BridgeWatcherController {
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let path_str = path.display().to_string();

    let status = BridgeWatchStatus {
        active: true,
        kind: "single".into(),
        format,
        path: path_str.clone(),
        codepoint: Some(codepoint),
    };

    std::thread::spawn(move || {
        let mut last_sig = read_sig(&path);
        while !stop_clone.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(450));
            if stop_clone.load(Ordering::Relaxed) {
                break;
            }
            if let Some(sig) = read_sig(&path) {
                if Some(sig) != last_sig && sig.1 > 0 {
                    // Wait briefly for external app atomic rename/flush to complete
                    std::thread::sleep(Duration::from_millis(120));
                    if stop_clone.load(Ordering::Relaxed) {
                        break;
                    }
                    let stable_sig = read_sig(&path).unwrap_or(sig);
                    last_sig = Some(stable_sig);
                    let _ = app.emit(
                        "bridge-file-changed",
                        BridgeFileChangedEvent {
                            codepoint,
                            path: path_str.clone(),
                            format,
                        },
                    );
                }
            }
        }
    });

    BridgeWatcherController { stop_flag, status }
}

fn scan_folder_sigs(dir: &Path) -> HashMap<PathBuf, (SystemTime, u64, u32, String)> {
    let mut map = HashMap::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "svg" | "png" | "jpg" | "jpeg" | "webp") {
            continue;
        }
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let Some(cp) = parse_codepoint_from_filename(stem) else {
            continue;
        };
        if let Some((mt, len)) = read_sig(&p) {
            if len > 0 {
                map.insert(p, (mt, len, cp, ext));
            }
        }
    }
    map
}

pub fn start_folder_watch(
    app: AppHandle,
    dir: PathBuf,
    format: BridgeFormat,
) -> BridgeWatcherController {
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let dir_str = dir.display().to_string();

    let status = BridgeWatchStatus {
        active: true,
        kind: "folder".into(),
        format,
        path: dir_str,
        codepoint: None,
    };

    std::thread::spawn(move || {
        let mut last_map = scan_folder_sigs(&dir);
        while !stop_clone.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(550));
            if stop_clone.load(Ordering::Relaxed) {
                break;
            }
            let current = scan_folder_sigs(&dir);
            let mut changed: Vec<(PathBuf, u32, String, SystemTime, u64)> = Vec::new();
            for (p, &(mt, len, cp, ref ext)) in &current {
                let prev = last_map.get(p).map(|(pm, pl, _, _)| (*pm, *pl));
                if prev != Some((mt, len)) {
                    changed.push((p.clone(), cp, ext.clone(), mt, len));
                }
            }
            if !changed.is_empty() {
                std::thread::sleep(Duration::from_millis(120));
                if stop_clone.load(Ordering::Relaxed) {
                    break;
                }
                for (p, cp, ext, _, _) in changed {
                    if let Some((mt2, len2)) = read_sig(&p) {
                        last_map.insert(p.clone(), (mt2, len2, cp, ext.clone()));
                        let effective_fmt = if ext == "svg" {
                            BridgeFormat::Svg
                        } else {
                            format
                        };
                        let _ = app.emit(
                            "bridge-file-changed",
                            BridgeFileChangedEvent {
                                codepoint: cp,
                                path: p.display().to_string(),
                                format: effective_fmt,
                            },
                        );
                    }
                }
            } else {
                last_map = current;
            }
        }
    });

    BridgeWatcherController { stop_flag, status }
}

pub fn launch_external_file(path: &Path, custom_exe: Option<&str>) -> Result<(), String> {
    if let Some(exe) = custom_exe.map(str::trim).filter(|s| !s.is_empty()) {
        if !Path::new(exe).exists() {
            return Err(format!("Configured editor executable not found: {exe}"));
        }
        std::process::Command::new(exe)
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to launch {exe}: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open file in Windows default app: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    Ok(())
}
