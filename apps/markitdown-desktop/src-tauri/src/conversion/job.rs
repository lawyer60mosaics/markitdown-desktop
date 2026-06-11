use crate::conversion::errors::{ConversionError, ConversionErrorCode};
use crate::security::path_guard::{ensure_local_file, ensure_markdown_output_path};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionOptions {
    #[serde(default)]
    pub enable_plugins: bool,
    #[serde(default)]
    pub keep_data_uris: bool,
    #[serde(default)]
    pub enable_ocr: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub llm_api_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub llm_base_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub llm_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub llm_prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerRequest {
    pub input_path: String,
    pub output_path: String,
    #[serde(default)]
    pub options: ConversionOptions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerSuccess {
    pub ok: bool,
    pub markdown_path: String,
    pub markdown: String,
    pub title: Option<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerFailure {
    pub ok: bool,
    pub error_code: String,
    pub user_message: String,
    pub technical_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum WorkerResponse {
    Success(WorkerSuccess),
    Failure(WorkerFailure),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResponse {
    pub markdown_path: String,
    pub markdown: String,
    pub title: Option<String>,
    pub warnings: Vec<String>,
}

pub fn build_worker_request(input_path: &Path, mut options: ConversionOptions) -> Result<WorkerRequest, ConversionError> {
    ensure_local_file(input_path)?;
    let output_path = next_markdown_path(input_path)?;
    ensure_markdown_output_path(&output_path)?;
    options.enable_plugins = options.enable_plugins || options.enable_ocr;
    options.keep_data_uris = false;

    Ok(WorkerRequest {
        input_path: input_path.to_string_lossy().to_string(),
        output_path: output_path.to_string_lossy().to_string(),
        options,
    })
}

pub fn next_markdown_path(input_path: &Path) -> Result<PathBuf, ConversionError> {
    let parent = input_path.parent().ok_or_else(|| {
        ConversionError::new(
            ConversionErrorCode::InvalidInputPath,
            "输入文件路径无效，请重新选择文件。",
            input_path.display().to_string(),
        )
    })?;

    let stem = input_path.file_stem().and_then(|value| value.to_str()).ok_or_else(|| {
        ConversionError::new(
            ConversionErrorCode::InvalidInputPath,
            "输入文件名无效，请重新选择文件。",
            input_path.display().to_string(),
        )
    })?;

    let first_candidate = parent.join(format!("{stem}.md"));
    if !first_candidate.exists() {
        return Ok(first_candidate);
    }

    for index in 1..10_000 {
        let candidate = parent.join(format!("{stem} ({index}).md"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }

    Err(ConversionError::new(
        ConversionErrorCode::InvalidOutputPath,
        "无法生成可用的 Markdown 输出文件名。",
        input_path.display().to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn generates_markdown_path_next_to_input() {
        let temp = std::env::temp_dir().join("markitdown_desktop_job_test_a.txt");
        fs::write(&temp, "hello").unwrap();

        let output = next_markdown_path(&temp).unwrap();

        assert_eq!(output.file_name().unwrap(), "markitdown_desktop_job_test_a.md");
        let _ = fs::remove_file(temp);
    }

    #[test]
    fn generates_numbered_path_when_output_exists() {
        let temp = std::env::temp_dir().join("markitdown_desktop_job_test_b.txt");
        let first = std::env::temp_dir().join("markitdown_desktop_job_test_b.md");
        fs::write(&temp, "hello").unwrap();
        fs::write(&first, "existing").unwrap();

        let output = next_markdown_path(&temp).unwrap();

        assert_eq!(output.file_name().unwrap(), "markitdown_desktop_job_test_b (1).md");
        let _ = fs::remove_file(temp);
        let _ = fs::remove_file(first);
    }
}
