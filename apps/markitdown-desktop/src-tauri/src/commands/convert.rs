use crate::conversion::errors::ConversionError;
use crate::conversion::job::{build_worker_request, ConversionOptions, ConvertResponse};
use crate::conversion::runner::run_worker;
use std::path::PathBuf;
use tauri::AppHandle;

#[tauri::command]
pub async fn convert_file(
    app: AppHandle,
    input_path: String,
    options: Option<ConversionOptions>,
) -> Result<ConvertResponse, ConversionError> {
    let path = PathBuf::from(input_path);
    let request = build_worker_request(&path, options.unwrap_or_default())?;
    run_worker(&app, &request).await
}
