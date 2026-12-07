mod bridge_watch;
mod commands;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::list_system_fonts,
            commands::inspect_font,
            commands::list_ttc_faces_cmd,
            commands::create_blank_project,
            commands::apply_engine_preset,
            commands::load_project,
            commands::save_project,
            commands::get_coverage_and_slots,
            commands::get_glyph_for_edit,
            commands::save_glyph_edit,
            commands::auto_fit_glyph_width_cmd,
            commands::import_svg_glyph,
            commands::import_svg_glyph_options_cmd,
            commands::trace_png_glyph,
            commands::trace_image_glyph_cmd,
            commands::import_bulk_folder_cmd,
            commands::copy_single_glyph_from_font_cmd,
            commands::clone_strip_tail_cmd,
            commands::sync_pua_slots_cmd,
            commands::export_template_sheet_cmd,
            commands::import_template_sheet_cmd,
            commands::auto_match_metrics_cmd,
            commands::analyze_safe_zone_cmd,
            commands::apply_safe_zone_cmd,
            commands::render_preview_cmd,
            commands::render_combo_strip_cmd,
            commands::convert_thai_pua_cmd,
            commands::preview_atlas_cmd,
            commands::export_batch_cmd,
            commands::render_bytes_png_base64,
            commands::open_folder_in_explorer,
            commands::read_image_data_url_cmd,
            commands::export_and_open_bridge_glyph_cmd,
            commands::export_and_watch_bridge_folder_cmd,
            commands::reload_bridge_file_cmd,
            commands::stop_bridge_watch_cmd,
            commands::get_bridge_status_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SaraForge application");
}
