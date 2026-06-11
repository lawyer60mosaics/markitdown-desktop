use crate::conversion::errors::{ConversionError, ConversionErrorCode};
use crate::conversion::job::{ConvertResponse, WorkerFailure, WorkerRequest, WorkerResponse};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Runtime};

#[cfg(not(debug_assertions))]
use tauri::Manager;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(120);

pub async fn run_worker<R: Runtime>(app: &AppHandle<R>, request: &WorkerRequest) -> Result<ConvertResponse, ConversionError> {
    let worker = worker_entrypoint(app)?;
    let mut command = build_worker_command(worker);
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    command.kill_on_drop(true);

    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    let mut child = command.spawn().map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::WorkerNotFound,
            "转换组件启动失败，请重新安装应用。",
            error.to_string(),
        )
    })?;

    let request_json = serde_json::to_vec(request).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::WorkerProtocolError,
            "转换请求生成失败，请重试。",
            error.to_string(),
        )
    })?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(&request_json).await.map_err(|error| {
            ConversionError::new(
                ConversionErrorCode::WorkerProcessFailed,
                "转换组件通信失败，请重试。",
                error.to_string(),
            )
        })?;
    }

    let output = match timeout(DEFAULT_TIMEOUT, child.wait_with_output()).await {
        Ok(result) => result.map_err(|error| {
            ConversionError::new(
                ConversionErrorCode::WorkerProcessFailed,
                "转换组件执行失败，请重试。",
                error.to_string(),
            )
        })?,
        Err(_) => {
            return Err(ConversionError::new(
                ConversionErrorCode::Timeout,
                "转换超时，请稍后重试或换一个文件。",
                "worker timeout; process configured with kill_on_drop",
            ));
        }
    };

    let stderr = truncate_message(&String::from_utf8_lossy(&output.stderr), 4000);
    if !output.status.success() {
        return Err(ConversionError::new(
            ConversionErrorCode::WorkerProcessFailed,
            "转换组件异常退出，请重试。",
            stderr,
        ));
    }

    let response: WorkerResponse = serde_json::from_slice(&output.stdout).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::WorkerProtocolError,
            "转换组件返回了无法识别的结果。",
            format!("{error}; stderr={stderr}"),
        )
    })?;

    match response {
        WorkerResponse::Success(success) => Ok(ConvertResponse {
            markdown_path: success.markdown_path,
            markdown: success.markdown,
            title: success.title,
            warnings: success.warnings,
        }),
        WorkerResponse::Failure(failure) => Err(worker_failure_to_error(failure)),
    }
}

fn worker_failure_to_error(failure: WorkerFailure) -> ConversionError {
    let code = match failure.error_code.as_str() {
        "FILE_NOT_FOUND" => ConversionErrorCode::FileNotFound,
        "PERMISSION_DENIED" => ConversionErrorCode::PermissionDenied,
        "UNSUPPORTED_FORMAT" => ConversionErrorCode::UnsupportedFormat,
        "MISSING_DEPENDENCY" => ConversionErrorCode::MissingDependency,
        "CONVERSION_FAILED" => ConversionErrorCode::ConversionFailed,
        "OUTPUT_WRITE_FAILED" => ConversionErrorCode::OutputWriteFailed,
        "INVALID_INPUT_PATH" => ConversionErrorCode::InvalidInputPath,
        "INVALID_OUTPUT_PATH" => ConversionErrorCode::InvalidOutputPath,
        "INVALID_REQUEST" => ConversionErrorCode::InvalidRequest,
        _ => ConversionErrorCode::UnknownError,
    };

    ConversionError::new(code, failure.user_message, truncate_message(&failure.technical_message, 4000))
}

fn truncate_message(message: &str, max_chars: usize) -> String {
    let mut truncated: String = message.chars().take(max_chars).collect();
    if message.chars().count() > max_chars {
        truncated.push_str("...");
    }
    truncated
}

fn worker_entrypoint<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, ConversionError> {
    #[cfg(debug_assertions)]
    let _ = app;

    #[cfg(debug_assertions)]
    if let Ok(path) = std::env::var("MARKITDOWN_DESKTOP_WORKER") {
        return Ok(PathBuf::from(path));
    }

    #[cfg(debug_assertions)]
    {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("sidecar")
            .join("markitdown_desktop_worker.py"));
    }

    #[cfg(not(debug_assertions))]
    {
        let executable_name = if cfg!(windows) {
            "markitdown_desktop_worker.exe"
        } else {
            "markitdown_desktop_worker"
        };

        return app
            .path()
            .resource_dir()
            .map(|resource_dir| resource_dir.join("sidecars").join(executable_name))
            .map_err(|error| {
                ConversionError::new(
                    ConversionErrorCode::WorkerNotFound,
                    "转换组件缺失，请重新安装应用。",
                    error.to_string(),
                )
            });
    }
}

fn build_worker_command(worker: PathBuf) -> Command {
    let is_python_script = worker.extension().and_then(|value| value.to_str()) == Some("py");
    if is_python_script {
        #[cfg(debug_assertions)]
        {
            #[cfg(windows)]
            let mut command = Command::new("py");
            #[cfg(not(windows))]
            let mut command = Command::new("python3");
            command.arg(worker);
            return command;
        }

        #[cfg(not(debug_assertions))]
        {
            return Command::new(worker.with_extension(std::env::consts::EXE_EXTENSION));
        }
    }

    Command::new(worker)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_worker_failure_codes() {
        let failure = WorkerFailure {
            ok: false,
            error_code: "UNSUPPORTED_FORMAT".to_string(),
            user_message: "不支持".to_string(),
            technical_message: "details".to_string(),
        };

        let error = worker_failure_to_error(failure);

        assert_eq!(error.code, ConversionErrorCode::UnsupportedFormat);
    }

    #[test]
    fn truncates_long_messages() {
        let message = "a".repeat(5000);

        assert_eq!(truncate_message(&message, 10), "aaaaaaaaaa...");
    }
}
