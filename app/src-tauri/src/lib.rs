mod device;
mod peer;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sharekit::init())
        .invoke_handler(tauri::generate_handler![
            device::pick_text_document,
            device::save_export,
            device::stage_share_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fieldnotes Visual Explainer");
}
