use std::{fs, path::PathBuf, sync::atomic::{AtomicU64, Ordering}};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const MAX_DOCUMENT_BYTES: u64 = 20 * 1024 * 1024;
const MAX_EXPORT_BYTES: usize = 32 * 1024 * 1024;
static SHARE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedDocument {
    name: String,
    mime_type: String,
    text: String,
}

fn path_mime(path: &std::path::Path) -> Result<&'static str, String> {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "txt" => Ok("text/plain"),
        "md" | "markdown" => Ok("text/markdown"),
        _ => Err("Choose a plain text or Markdown document.".into()),
    }
}

#[tauri::command]
pub async fn pick_text_document(app: tauri::AppHandle) -> Result<Option<PickedDocument>, String> {
    let selected = app.dialog().file()
        .add_filter("Text documents", &["txt", "md", "markdown"])
        .blocking_pick_file();
    let Some(selected) = selected else { return Ok(None) };
    let path: PathBuf = selected.into_path().map_err(|_| "The selected location is unavailable.".to_owned())?;
    let mime_type = path_mime(&path)?;
    let metadata = fs::metadata(&path).map_err(|_| "The selected document could not be read. Check Files permission and try again.".to_owned())?;
    if metadata.len() > MAX_DOCUMENT_BYTES { return Err("The selected document is larger than 20 MB.".into()); }
    let bytes = fs::read(&path).map_err(|_| "The selected document could not be read. Check Files permission and try again.".to_owned())?;
    let text = String::from_utf8(bytes).map_err(|_| "This document is not valid UTF-8 text.".to_owned())?;
    let name = path.file_name().and_then(|v| v.to_str()).unwrap_or("document.txt").to_owned();
    Ok(Some(PickedDocument { name, mime_type: mime_type.to_owned(), text }))
}

fn export_extension(name: &str, mime_type: &str) -> Result<&'static str, String> {
    match (mime_type, name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str()) {
        ("application/pdf", "pdf") => Ok("pdf"),
        ("image/png", "png") => Ok("png"),
        _ => Err("Only PDF and PNG exports can be saved or shared.".into()),
    }
}

fn safe_title(name: &str, extension: &str) -> String {
    let stem = name.rsplit(['/', '\\']).next().unwrap_or("explainer");
    let stem = stem.rsplit_once('.').map(|(base, _)| base).unwrap_or(stem);
    let clean: String = stem.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == ' ').take(80).collect();
    format!("{}.{}", if clean.trim().is_empty() { "explainer" } else { clean.trim() }, extension)
}

#[tauri::command]
pub async fn save_export(app: tauri::AppHandle, name: String, mime_type: String, bytes: Vec<u8>) -> Result<bool, String> {
    if bytes.len() > MAX_EXPORT_BYTES { return Err("The export is larger than 32 MB.".into()); }
    let extension = export_extension(&name, &mime_type)?;
    let suggested = safe_title(&name, extension);
    let path = app.dialog().file().set_file_name(&suggested)
        .add_filter(if extension == "pdf" { "PDF document" } else { "PNG image" }, &[extension])
        .blocking_save_file();
    let Some(path) = path else { return Ok(false) };
    let path = path.into_path().map_err(|_| "The save location is unavailable.".to_owned())?;
    fs::write(path, bytes).map_err(|_| "The export could not be saved. Check Files permission and available storage.".to_owned())?;
    Ok(true)
}

#[tauri::command]
pub async fn stage_share_export(app: tauri::AppHandle, name: String, mime_type: String, bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() > MAX_EXPORT_BYTES { return Err("The export is larger than 32 MB.".into()); }
    let extension = export_extension(&name, &mime_type)?;
    let dir = app.path().app_cache_dir().map_err(|_| "The temporary share folder is unavailable.".to_owned())?.join("outgoing-share");
    fs::create_dir_all(&dir).map_err(|_| "The temporary share folder is unavailable.".to_owned())?;
    let sequence = SHARE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("{}-{}-{}.{}", std::process::id(), sequence, std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis(), extension));
    fs::write(&path, bytes).map_err(|_| "The export could not be prepared for sharing.".to_owned())?;
    Ok(path.to_string_lossy().into_owned())
}
