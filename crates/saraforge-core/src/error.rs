use thiserror::Error;

#[derive(Debug, Error)]
pub enum SaraForgeError {
    #[error("Failed to read file '{path}': {source}")]
    Io {
        path: String,
        #[source]
        source: std::io::Error,
    },

    #[error("Invalid font file '{0}': {1}")]
    InvalidFont(String, String),

    #[error("Invalid project JSON: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Font compilation failed: {0}")]
    Build(String),

    #[error("Glyph conversion failed: {0}")]
    Convert(String),

    #[error("Template sheet error: {0}")]
    Template(String),

    #[error("Atlas export failed: {0}")]
    Atlas(String),
}

pub type Result<T> = std::result::Result<T, SaraForgeError>;
