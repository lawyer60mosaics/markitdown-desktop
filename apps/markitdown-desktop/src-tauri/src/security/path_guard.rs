use crate::conversion::errors::{ConversionError, ConversionErrorCode};
use std::path::Path;

#[cfg(windows)]
use std::path::{Component, Prefix};

const URI_PREFIXES: [&str; 4] = ["http://", "https://", "file://", "data:"];

pub fn ensure_local_file(path: &Path) -> Result<(), ConversionError> {
    let path_text = path.to_string_lossy();
    let lower_path = path_text.trim().to_lowercase();

    if path_text.trim().is_empty() || URI_PREFIXES.iter().any(|prefix| lower_path.starts_with(prefix)) {
        return Err(ConversionError::new(
            ConversionErrorCode::InvalidInputPath,
            "当前版本只支持本地文件转换。",
            path_text.to_string(),
        ));
    }

    reject_non_local_windows_prefix(path)?;

    if !path.is_absolute() {
        return Err(ConversionError::new(
            ConversionErrorCode::InvalidInputPath,
            "请选择一个本地文件。",
            path.display().to_string(),
        ));
    }

    if !path.exists() {
        return Err(ConversionError::new(
            ConversionErrorCode::FileNotFound,
            "找不到这个文件，请确认文件没有被移动或删除。",
            path.display().to_string(),
        ));
    }

    if !path.is_file() {
        return Err(ConversionError::new(
            ConversionErrorCode::InvalidInputPath,
            "请选择一个文件，而不是文件夹。",
            path.display().to_string(),
        ));
    }

    Ok(())
}

pub fn ensure_markdown_output_path(path: &Path) -> Result<(), ConversionError> {
    reject_non_local_windows_prefix(path)?;

    if path.extension().and_then(|value| value.to_str()).map(str::to_lowercase) != Some("md".to_string()) {
        return Err(ConversionError::new(
            ConversionErrorCode::InvalidOutputPath,
            "输出文件必须是 .md 文件。",
            path.display().to_string(),
        ));
    }

    Ok(())
}

#[cfg(windows)]
fn reject_non_local_windows_prefix(path: &Path) -> Result<(), ConversionError> {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(_) => Ok(()),
            _ => Err(ConversionError::new(
                ConversionErrorCode::InvalidInputPath,
                "当前版本只支持本地磁盘文件。",
                path.display().to_string(),
            )),
        },
        _ => Ok(()),
    }
}

#[cfg(not(windows))]
fn reject_non_local_windows_prefix(_path: &Path) -> Result<(), ConversionError> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_uri_like_input() {
        let error = ensure_local_file(Path::new("https://example.com/demo.pdf")).unwrap_err();

        assert_eq!(error.code, ConversionErrorCode::InvalidInputPath);
    }

    #[test]
    fn rejects_relative_input() {
        let error = ensure_local_file(Path::new("demo.pdf")).unwrap_err();

        assert_eq!(error.code, ConversionErrorCode::InvalidInputPath);
    }

    #[test]
    fn accepts_existing_absolute_file() {
        let path = std::env::temp_dir().join("markitdown_desktop_path_guard.txt");
        fs::write(&path, "hello").unwrap();

        assert!(ensure_local_file(&path).is_ok());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn rejects_non_markdown_output() {
        let error = ensure_markdown_output_path(Path::new("C:/tmp/out.txt")).unwrap_err();

        assert_eq!(error.code, ConversionErrorCode::InvalidOutputPath);
    }
}
