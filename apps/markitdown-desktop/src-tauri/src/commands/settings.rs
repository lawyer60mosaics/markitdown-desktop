use crate::conversion::errors::{ConversionError, ConversionErrorCode};
use crate::conversion::job::ConversionOptions;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const SETTINGS_FILE_NAME: &str = "settings.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub conversion: ConversionOptions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsResponse {
    pub settings: AppSettings,
    pub config_path: String,
}

#[tauri::command]
pub async fn get_app_settings(app: AppHandle) -> Result<SettingsResponse, ConversionError> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(SettingsResponse {
            settings: AppSettings::default(),
            config_path: path.to_string_lossy().to_string(),
        });
    }

    let content = fs::read_to_string(&path).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::InvalidRequest,
            "读取配置文件失败，请检查配置目录权限。",
            error.to_string(),
        )
    })?;

    let settings = serde_json::from_str::<AppSettings>(&content).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::InvalidRequest,
            "配置文件不是有效 JSON，请修正或删除后重试。",
            format!("{}; path={}", error, path.display()),
        )
    })?;

    Ok(SettingsResponse {
        settings,
        config_path: path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn save_app_settings(app: AppHandle, settings: AppSettings) -> Result<SettingsResponse, ConversionError> {
    let path = settings_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            ConversionError::new(
                ConversionErrorCode::InvalidRequest,
                "创建配置目录失败，请检查目录权限。",
                error.to_string(),
            )
        })?;
    }

    let content = serde_json::to_string_pretty(&settings).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::InvalidRequest,
            "生成配置 JSON 失败，请重试。",
            error.to_string(),
        )
    })?;

    fs::write(&path, content).map_err(|error| {
        ConversionError::new(
            ConversionErrorCode::InvalidRequest,
            "写入配置文件失败，请检查配置目录权限。",
            error.to_string(),
        )
    })?;

    Ok(SettingsResponse {
        settings,
        config_path: path.to_string_lossy().to_string(),
    })
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, ConversionError> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(SETTINGS_FILE_NAME))
        .map_err(|error| {
            ConversionError::new(
                ConversionErrorCode::InvalidRequest,
                "无法定位应用配置目录。",
                error.to_string(),
            )
        })
}
