use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ConversionErrorCode {
    FileNotFound,
    PermissionDenied,
    UnsupportedFormat,
    MissingDependency,
    ConversionFailed,
    Timeout,
    Cancelled,
    OutputWriteFailed,
    InvalidInputPath,
    InvalidOutputPath,
    InvalidRequest,
    WorkerNotFound,
    WorkerProcessFailed,
    WorkerProtocolError,
    UnknownError,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionError {
    pub code: ConversionErrorCode,
    pub user_message: String,
    pub technical_message: String,
}

impl ConversionError {
    pub fn new(
        code: ConversionErrorCode,
        user_message: impl Into<String>,
        technical_message: impl Into<String>,
    ) -> Self {
        Self {
            code,
            user_message: user_message.into(),
            technical_message: technical_message.into(),
        }
    }
}

impl fmt::Display for ConversionError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.user_message)
    }
}

impl std::error::Error for ConversionError {}
