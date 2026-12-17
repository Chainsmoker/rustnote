use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::{Date, Month, OffsetDateTime, UtcOffset};

/// Error returned for a date-only string that is not a valid `YYYY-MM-DD`
/// calendar date between years 0000 and 9999.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("date must be a valid calendar date formatted as YYYY-MM-DD")]
pub struct DateOnlyError;

/// A calendar date without a time zone (`YYYY-MM-DD`), used for due dates
/// and project target dates so day boundaries never shift across time zones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct DateOnly(Date);

impl DateOnly {
    pub fn from_ymd(year: i32, month: u8, day: u8) -> Result<Self, DateOnlyError> {
        if !(0..=9999).contains(&year) {
            return Err(DateOnlyError);
        }
        let month = Month::try_from(month).map_err(|_| DateOnlyError)?;
        let date = Date::from_calendar_date(year, month, day).map_err(|_| DateOnlyError)?;
        Ok(Self(date))
    }

    pub fn as_date(&self) -> Date {
        self.0
    }

    pub fn to_iso_date(&self) -> String {
        format!(
            "{:04}-{:02}-{:02}",
            self.0.year(),
            u8::from(self.0.month()),
            self.0.day()
        )
    }
}

impl FromStr for DateOnly {
    type Err = DateOnlyError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let bytes = s.as_bytes();
        if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
            return Err(DateOnlyError);
        }
        if !bytes[..4].iter().all(u8::is_ascii_digit)
            || !bytes[5..7].iter().all(u8::is_ascii_digit)
            || !bytes[8..10].iter().all(u8::is_ascii_digit)
        {
            return Err(DateOnlyError);
        }
        let year: i32 = s[..4].parse().map_err(|_| DateOnlyError)?;
        let month: u8 = s[5..7].parse().map_err(|_| DateOnlyError)?;
        let day: u8 = s[8..10].parse().map_err(|_| DateOnlyError)?;
        Self::from_ymd(year, month, day)
    }
}

impl TryFrom<String> for DateOnly {
    type Error = DateOnlyError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl From<DateOnly> for String {
    fn from(value: DateOnly) -> Self {
        value.to_iso_date()
    }
}

impl fmt::Display for DateOnly {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_iso_date())
    }
}

/// Error returned for a timestamp that is not valid RFC 3339 or is outside
/// the supported range (years 0000-9999).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("timestamp must be an RFC 3339 date-time between years 0000 and 9999")]
pub struct TimestampError;

/// An instant in time, normalized to UTC with millisecond precision.
///
/// The canonical serialized form is exactly what JavaScript's
/// `Date.prototype.toISOString()` produces, e.g. `2026-01-24T09:30:00.000Z`,
/// so values round-trip unchanged between Rust, WASM and TypeScript.
/// Sub-millisecond input precision is truncated. The core never reads a
/// clock: adapters pass the current time in. Timestamps are informational and
/// are never used to order sync conflicts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Timestamp(OffsetDateTime);

impl Timestamp {
    pub fn from_offset_date_time(value: OffsetDateTime) -> Result<Self, TimestampError> {
        let utc = value.to_offset(UtcOffset::UTC);
        if !(0..=9999).contains(&utc.year()) {
            return Err(TimestampError);
        }
        let millis = utc.millisecond();
        utc.replace_nanosecond(u32::from(millis) * 1_000_000)
            .map(Self)
            .map_err(|_| TimestampError)
    }

    /// Creates a timestamp from milliseconds since the Unix epoch, the unit
    /// used by JavaScript `Date.now()`.
    pub fn from_unix_millis(millis: i64) -> Result<Self, TimestampError> {
        let value = OffsetDateTime::from_unix_timestamp_nanos(i128::from(millis) * 1_000_000)
            .map_err(|_| TimestampError)?;
        Self::from_offset_date_time(value)
    }

    pub fn as_offset_date_time(&self) -> OffsetDateTime {
        self.0
    }

    /// Formats as `YYYY-MM-DDTHH:MM:SS.sssZ`. Infallible because the year
    /// range is enforced on construction.
    pub fn to_rfc3339(&self) -> String {
        let t = self.0;
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
            t.year(),
            u8::from(t.month()),
            t.day(),
            t.hour(),
            t.minute(),
            t.second(),
            t.millisecond()
        )
    }
}

impl FromStr for Timestamp {
    type Err = TimestampError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        OffsetDateTime::parse(s, &Rfc3339)
            .map_err(|_| TimestampError)
            .and_then(Self::from_offset_date_time)
    }
}

impl TryFrom<String> for Timestamp {
    type Error = TimestampError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl From<Timestamp> for String {
    fn from(value: Timestamp) -> Self {
        value.to_rfc3339()
    }
}

impl fmt::Display for Timestamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_rfc3339())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_offsets_to_utc() {
        let ts: Timestamp = "2026-01-24T10:30:00+01:00".parse().unwrap();
        assert_eq!(ts.to_string(), "2026-01-24T09:30:00.000Z");
    }

    #[test]
    fn matches_javascript_iso_format_and_truncates_precision() {
        let ts: Timestamp = "2026-01-24T10:15:30.25Z".parse().unwrap();
        assert_eq!(ts.to_string(), "2026-01-24T10:15:30.250Z");
        let ts: Timestamp = "2026-01-24T10:15:30.123987654Z".parse().unwrap();
        assert_eq!(ts.to_string(), "2026-01-24T10:15:30.123Z");
    }

    #[test]
    fn rejects_years_outside_iso_range() {
        assert_eq!(
            Timestamp::from_unix_millis(253_402_300_800_000),
            Err(TimestampError)
        );
    }

    #[test]
    fn converts_from_javascript_millis() {
        let ts = Timestamp::from_unix_millis(1_769_247_000_123).unwrap();
        assert_eq!(ts.to_string(), "2026-01-24T09:30:00.123Z");
    }

    #[test]
    fn rejects_non_rfc3339() {
        assert_eq!("2026-01-24".parse::<Timestamp>(), Err(TimestampError));
        assert!(serde_json::from_str::<Timestamp>("\"yesterday\"").is_err());
    }

    #[test]
    fn date_only_validates_and_round_trips() {
        let d: DateOnly = "2026-03-15".parse().unwrap();
        assert_eq!(d.to_string(), "2026-03-15");
        assert_eq!(serde_json::to_string(&d).unwrap(), "\"2026-03-15\"");
        assert_eq!(
            serde_json::from_str::<DateOnly>("\"2026-02-28\"")
                .unwrap()
                .to_iso_date(),
            "2026-02-28"
        );
        assert_eq!("2026-02-30".parse::<DateOnly>(), Err(DateOnlyError));
        assert_eq!(
            "2026-03-15T00:00:00Z".parse::<DateOnly>(),
            Err(DateOnlyError)
        );
        assert_eq!("2026-3-5".parse::<DateOnly>(), Err(DateOnlyError));
    }
}
