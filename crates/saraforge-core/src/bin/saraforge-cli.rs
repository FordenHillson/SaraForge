use clap::{Parser, Subcommand};
use saraforge_core::batch::run_batch_export;
use saraforge_core::project::{SaraForgeProject, ThaiFixConfig};
use saraforge_core::thai::pua::convert_thai_to_pua;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "saraforge-cli", version, about = "SaraForge Thai/English game font batch CLI")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Export all enabled targets from a .gfont.json project
    Export {
        #[arg(value_name = "PROJECT")]
        project: PathBuf,
        #[arg(short, long, default_value = "./dist")]
        out: PathBuf,
    },
    /// Convert Thai Unicode text to standard Thai PUA (U+F700..U+F71A)
    PuaConvert {
        #[arg(value_name = "TEXT")]
        text: String,
        #[arg(long, default_value_t = 0xF700)]
        pua_base: u32,
    },
}

fn main() {
    let cli = Cli::parse();
    match cli.command {
        Commands::Export { project, out } => {
            let proj = match SaraForgeProject::load_file(&project) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("Error loading project: {e}");
                    std::process::exit(1);
                }
            };
            match run_batch_export(&proj, &out, |label, done, total| {
                println!("[{done}/{total}] Exporting {label}...");
            }) {
                Ok(summary) => {
                    println!(
                        "Exported {} files ({} glyphs) to {}",
                        summary.files.len(),
                        summary.glyph_count,
                        summary.output_dir
                    );
                }
                Err(e) => {
                    eprintln!("Export failed: {e}");
                    std::process::exit(1);
                }
            }
        }
        Commands::PuaConvert { text, pua_base } => {
            let mut cfg = ThaiFixConfig::default();
            cfg.pua_base = pua_base;
            let converted = convert_thai_to_pua(&text, &cfg);
            println!("{converted}");
        }
    }
}
