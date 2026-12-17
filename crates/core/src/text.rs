use std::fmt;

use serde::{Deserialize, Serialize};

/// Reasons a text value is rejected.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum TextError {
    #[error("must not be empty")]
    Empty,
    #[error("must be at most {max} characters")]
    TooLong { max: usize },
    #[error("must not contain control characters or line breaks")]
    ControlCharacters,
}

/// A short, single-line, human-readable name (workspace, project, ...).
///
/// Invariants: surrounding whitespace is trimmed; 1..=[`EntityName::MAX_CHARS`]
/// Unicode scalar values; no control characters (including line breaks).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct EntityName(String);

impl EntityName {
    pub const MAX_CHARS: usize = 120;

    pub fn new(value: impl AsRef<str>) -> Result<Self, TextError> {
        let trimmed = value.as_ref().trim();
        if trimmed.is_empty() {
            return Err(TextError::Empty);
        }
        if trimmed.chars().count() > Self::MAX_CHARS {
            return Err(TextError::TooLong {
                max: Self::MAX_CHARS,
            });
        }
        if trimmed.chars().any(char::is_control) {
            return Err(TextError::ControlCharacters);
        }
        Ok(Self(trimmed.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for EntityName {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<EntityName> for String {
    fn from(value: EntityName) -> Self {
        value.0
    }
}

impl fmt::Display for EntityName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Markdown source text stored verbatim (never as a rich-text AST).
///
/// Content is preserved exactly, including whitespace, so import/export
/// round-trips are lossless. Size is bounded to keep resource use predictable.
/// NUL is rejected because several storage layers and tools mishandle it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct MarkdownText(String);

impl MarkdownText {
    /// Maximum size in UTF-8 bytes for short Markdown fields such as
    /// project descriptions. Notes will define their own, larger limit.
    pub const MAX_BYTES: usize = 64 * 1024;

    pub fn new(value: impl Into<String>) -> Result<Self, TextError> {
        let value = value.into();
        if value.len() > Self::MAX_BYTES {
            return Err(TextError::TooLong {
                max: Self::MAX_BYTES,
            });
        }
        if value.contains('\0') {
            return Err(TextError::ControlCharacters);
        }
        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl TryFrom<String> for MarkdownText {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<MarkdownText> for String {
    fn from(value: MarkdownText) -> Self {
        value.0
    }
}

/// Full Markdown note body stored verbatim (never as a rich-text AST).
///
/// Uses a larger size ceiling than [`MarkdownText`] so long-form technical
/// notes fit comfortably while keeping memory and persistence bounded.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct NoteBody(String);

impl NoteBody {
    /// Maximum size in UTF-8 bytes for a single note body (2 MiB).
    pub const MAX_BYTES: usize = 2 * 1024 * 1024;

    pub fn new(value: impl Into<String>) -> Result<Self, TextError> {
        let value = value.into();
        if value.len() > Self::MAX_BYTES {
            return Err(TextError::TooLong {
                max: Self::MAX_BYTES,
            });
        }
        if value.contains('\0') {
            return Err(TextError::ControlCharacters);
        }
        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl TryFrom<String> for NoteBody {
    type Error = TextError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<NoteBody> for String {
    fn from(value: NoteBody) -> Self {
        value.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_is_trimmed() {
        assert_eq!(EntityName::new("  Roadmap \t").unwrap().as_str(), "Roadmap");
    }

    #[test]
    fn name_rejects_blank() {
        assert_eq!(EntityName::new(""), Err(TextError::Empty));
        assert_eq!(EntityName::new(" \n\t "), Err(TextError::Empty));
    }

    #[test]
    fn name_counts_characters_not_bytes() {
        let at_limit = "é".repeat(EntityName::MAX_CHARS);
        assert!(EntityName::new(&at_limit).is_ok());
        let over = "é".repeat(EntityName::MAX_CHARS + 1);
        assert_eq!(
            EntityName::new(over),
            Err(TextError::TooLong {
                max: EntityName::MAX_CHARS
            })
        );
    }

    #[test]
    fn name_rejects_inner_control_characters() {
        assert_eq!(
            EntityName::new("Line\nbreak"),
            Err(TextError::ControlCharacters)
        );
        assert_eq!(
            EntityName::new("Bell\u{7}"),
            Err(TextError::ControlCharacters)
        );
    }

    #[test]
    fn markdown_is_preserved_verbatim() {
        let source = "  # Title\n\n- [ ] item\r\n";
        assert_eq!(MarkdownText::new(source).unwrap().as_str(), source);
    }

    #[test]
    fn markdown_enforces_limits() {
        assert!(MarkdownText::new("a".repeat(MarkdownText::MAX_BYTES)).is_ok());
        assert_eq!(
            MarkdownText::new("a".repeat(MarkdownText::MAX_BYTES + 1)),
            Err(TextError::TooLong {
                max: MarkdownText::MAX_BYTES
            })
        );
        assert_eq!(
            MarkdownText::new("nul\0"),
            Err(TextError::ControlCharacters)
        );
    }

    #[test]
    fn deserialization_validates() {
        assert!(serde_json::from_str::<EntityName>("\"   \"").is_err());
        let name: EntityName = serde_json::from_str("\" Notes \"").unwrap();
        assert_eq!(name.as_str(), "Notes");
    }

    #[test]
    fn error_serializes_with_stable_code() {
        let json = serde_json::to_string(&TextError::TooLong { max: 120 }).unwrap();
        assert_eq!(json, r#"{"code":"too_long","max":120}"#);
    }

    #[test]
    fn note_body_preserves_content_and_enforces_limits() {
        let source = "# Heading\n\nBody with `code` and\r\nnewlines.\n";
        assert_eq!(NoteBody::new(source).unwrap().as_str(), source);
        assert!(NoteBody::new("x".repeat(MarkdownText::MAX_BYTES + 1)).is_ok());
        assert_eq!(
            NoteBody::new("x".repeat(NoteBody::MAX_BYTES + 1)),
            Err(TextError::TooLong {
                max: NoteBody::MAX_BYTES
            })
        );
        assert_eq!(NoteBody::new("bad\0nul"), Err(TextError::ControlCharacters));
    }
}
