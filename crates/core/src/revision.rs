use serde::{Deserialize, Serialize};

/// Error returned for an invalid revision number.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("revision must be at least 1")]
pub struct RevisionError;

/// Monotonic, per-entity revision counter.
///
/// Starts at 1 on creation and increases by one on every accepted local
/// change. Sync uses it as the expected base revision; ordering never relies on
/// client clocks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "u64", into = "u64")]
pub struct Revision(u64);

impl Revision {
    pub const INITIAL: Self = Self(1);

    pub fn new(value: u64) -> Result<Self, RevisionError> {
        if value == 0 {
            Err(RevisionError)
        } else {
            Ok(Self(value))
        }
    }

    pub fn get(self) -> u64 {
        self.0
    }

    /// Returns the following revision, or `None` on overflow.
    pub fn next(self) -> Option<Self> {
        self.0.checked_add(1).map(Self)
    }
}

impl TryFrom<u64> for Revision {
    type Error = RevisionError;

    fn try_from(value: u64) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}

impl From<Revision> for u64 {
    fn from(value: Revision) -> Self {
        value.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_at_one_and_increments() {
        assert_eq!(Revision::INITIAL.get(), 1);
        assert_eq!(Revision::INITIAL.next().map(Revision::get), Some(2));
    }

    #[test]
    fn rejects_zero_and_detects_overflow() {
        assert_eq!(Revision::new(0), Err(RevisionError));
        assert_eq!(Revision::new(u64::MAX).ok().and_then(Revision::next), None);
        assert!(serde_json::from_str::<Revision>("0").is_err());
    }
}
