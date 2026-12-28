use serde_json::json;
use std::fmt;

#[derive(Debug)]
pub enum CliError {
    Config(String),
    Input(String),
    Io(String),
    Network(String),
    Api {
        status: u16,
        code: String,
        message: String,
    },
}

impl CliError {
    pub fn code(&self) -> &str {
        match self {
            CliError::Config(_) => "CONFIG_ERROR",
            CliError::Input(_) => "INVALID_INPUT",
            CliError::Io(_) => "IO_ERROR",
            CliError::Network(_) => "NETWORK_ERROR",
            CliError::Api { code, .. } => code.as_str(),
        }
    }

    pub fn exit_code(&self) -> i32 {
        match self {
            CliError::Input(_) => 2,
            CliError::Config(_) => 3,
            CliError::Network(_) => 4,
            CliError::Api { status, .. } => match *status {
                401 => 5,
                403 => 6,
                404 => 7,
                429 => 8,
                _ => 1,
            },
            CliError::Io(_) => 1,
        }
    }

    pub fn render(&self, as_json: bool) -> String {
        if as_json {
            let payload = match self {
                CliError::Api {
                    status,
                    code,
                    message,
                } => json!({
                    "ok": false,
                    "error": {
                        "code": code,
                        "message": message,
                        "status": status,
                    }
                }),
                other => json!({
                    "ok": false,
                    "error": {
                        "code": other.code(),
                        "message": other.to_string(),
                    }
                }),
            };
            serde_json::to_string_pretty(&payload).unwrap_or_else(|_| self.to_string())
        } else {
            format!("Error: {self}")
        }
    }
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CliError::Config(msg) => write!(f, "{msg}"),
            CliError::Input(msg) => write!(f, "{msg}"),
            CliError::Io(msg) => write!(f, "{msg}"),
            CliError::Network(msg) => write!(f, "network error: {msg}"),
            CliError::Api {
                status,
                code,
                message,
            } => write!(f, "[{code}] (HTTP {status}): {message}"),
        }
    }
}

impl std::error::Error for CliError {}

impl From<std::io::Error> for CliError {
    fn from(err: std::io::Error) -> Self {
        CliError::Io(err.to_string())
    }
}

impl From<reqwest::Error> for CliError {
    fn from(err: reqwest::Error) -> Self {
        CliError::Network(err.to_string())
    }
}
