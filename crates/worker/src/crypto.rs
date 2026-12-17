use js_sys::{Array, Object, Reflect, Uint8Array};
use uuid::Uuid;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;
use web_sys::{Crypto, CryptoKey, Pbkdf2Params};
use workspace_core::Timestamp;

use crate::http_err::ApiError;

const PBKDF2_ITERATIONS: u32 = 100_000;
const PBKDF2_KEY_BITS: u32 = 256;
const SALT_BYTES: usize = 16;
const SESSION_TOKEN_BYTES: usize = 32;
const SHARE_TOKEN_BYTES: usize = 24;
const API_KEY_BYTES: usize = 24;
pub(crate) const API_KEY_TOKEN_PREFIX: &str = "wsk_";

fn global_crypto() -> Result<Crypto, ApiError> {
    let val = Reflect::get(&js_sys::global(), &JsValue::from_str("crypto"))
        .map_err(|_| ApiError::internal("WebCrypto is unavailable"))?;
    val.dyn_into::<Crypto>()
        .map_err(|_| ApiError::internal("WebCrypto binding invalid"))
}

pub(crate) fn random_bytes<const N: usize>() -> Result<[u8; N], ApiError> {
    let crypto = global_crypto()?;
    let mut buf = [0_u8; N];
    crypto
        .get_random_values_with_u8_array(&mut buf)
        .map_err(|_| ApiError::internal("CSPRNG failed"))?;
    Ok(buf)
}

pub(crate) fn now_utc() -> Result<Timestamp, ApiError> {
    let millis = js_sys::Date::now() as i64;
    Timestamp::from_unix_millis(millis).map_err(|_| ApiError::internal("invalid runtime clock"))
}

/// Builds an RFC 9562 UUIDv7 using the runtime clock and WebCrypto CSPRNG.
pub(crate) fn new_uuid_v7() -> Result<Uuid, ApiError> {
    let millis = js_sys::Date::now() as u64;
    let rand = random_bytes::<10>()?;
    Ok(build_uuid_v7(millis, rand))
}

/// Pure RFC 9562 UUIDv7 assembly (unit-testable on native targets).
pub(crate) fn build_uuid_v7(unix_ts_ms: u64, rand: [u8; 10]) -> Uuid {
    let mut bytes = [0_u8; 16];
    bytes[0] = ((unix_ts_ms >> 40) & 0xff) as u8;
    bytes[1] = ((unix_ts_ms >> 32) & 0xff) as u8;
    bytes[2] = ((unix_ts_ms >> 24) & 0xff) as u8;
    bytes[3] = ((unix_ts_ms >> 16) & 0xff) as u8;
    bytes[4] = ((unix_ts_ms >> 8) & 0xff) as u8;
    bytes[5] = (unix_ts_ms & 0xff) as u8;
    bytes[6] = 0x70 | (rand[0] & 0x0f); // version 7
    bytes[7] = rand[1];
    bytes[8] = 0x80 | (rand[2] & 0x3f); // RFC 4122 variant
    bytes[9..16].copy_from_slice(&rand[3..10]);
    Uuid::from_bytes(bytes)
}

/// Generates a 256-bit opaque session token encoded as lowercase hex.
pub(crate) fn generate_session_token() -> Result<String, ApiError> {
    let bytes = random_bytes::<SESSION_TOKEN_BYTES>()?;
    Ok(hex_encode(&bytes))
}

/// Generates a 192-bit URL-safe unpadded base64url token for magic links.
pub(crate) fn generate_share_token() -> Result<String, ApiError> {
    let bytes = random_bytes::<SHARE_TOKEN_BYTES>()?;
    Ok(base64url_encode(&bytes))
}

/// Generates a scoped workspace API key token (`wsk_<48 hex chars>`) and its display prefix.
pub(crate) fn generate_api_key_token() -> Result<(String, String), ApiError> {
    let bytes = random_bytes::<API_KEY_BYTES>()?;
    let token = format!("{API_KEY_TOKEN_PREFIX}{}", hex_encode(&bytes));
    let prefix = token.chars().take(12).collect();
    Ok((token, prefix))
}

/// Computes SHA-256 hex digest over arbitrary bytes using WebCrypto.
pub(crate) async fn sha256_bytes_hex(input: &[u8]) -> Result<String, ApiError> {
    let crypto = global_crypto()?;
    let subtle = crypto.subtle();
    let promise = subtle
        .digest_with_str_and_u8_array("SHA-256", input)
        .map_err(|_| ApiError::internal("SHA-256 digest failed"))?;
    let buffer = JsFuture::from(promise)
        .await
        .map_err(|_| ApiError::internal("SHA-256 digest failed"))?;
    let array = Uint8Array::new(&buffer);
    Ok(hex_encode(&array.to_vec()))
}

/// Computes SHA-256 hex digest using WebCrypto (used to hash bearer tokens before storage).
pub(crate) async fn sha256_hex(input: &str) -> Result<String, ApiError> {
    sha256_bytes_hex(input.as_bytes()).await
}

/// Derives a salted PBKDF2-SHA256 password hash via WebCrypto.
/// Returns `(hash_hex, salt_hex)`.
pub(crate) async fn hash_password(password: &str) -> Result<(String, String), ApiError> {
    let salt = random_bytes::<SALT_BYTES>()?;
    let derived = derive_pbkdf2(password, &salt).await?;
    Ok((hex_encode(&derived), hex_encode(&salt)))
}

/// Verifies a password against a stored PBKDF2-SHA256 hash and salt in constant time.
pub(crate) async fn verify_password(
    password: &str,
    expected_hash_hex: &str,
    salt_hex: &str,
) -> Result<bool, ApiError> {
    let Some(salt) = hex_decode(salt_hex) else {
        return Ok(false);
    };
    let Some(expected) = hex_decode(expected_hash_hex) else {
        return Ok(false);
    };
    let derived = derive_pbkdf2(password, &salt).await?;
    Ok(constant_time_eq(&derived, &expected))
}

async fn derive_pbkdf2(password: &str, salt: &[u8]) -> Result<Vec<u8>, ApiError> {
    let crypto = global_crypto()?;
    let subtle = crypto.subtle();

    let usages = Array::new();
    usages.push(&JsValue::from_str("deriveBits"));

    let key_data = Uint8Array::from(password.as_bytes());
    let key_promise = subtle
        .import_key_with_str("raw", &key_data, "PBKDF2", false, &usages)
        .map_err(|_| ApiError::internal("PBKDF2 key import failed"))?;
    let key_val = JsFuture::from(key_promise)
        .await
        .map_err(|_| ApiError::internal("PBKDF2 key import failed"))?;
    let key: CryptoKey = key_val
        .dyn_into()
        .map_err(|_| ApiError::internal("PBKDF2 key cast failed"))?;

    let salt_js = Uint8Array::from(salt);
    let params = Pbkdf2Params::new(
        "PBKDF2",
        &JsValue::from_str("SHA-256"),
        PBKDF2_ITERATIONS,
        &salt_js.into(),
    );
    let params_obj: &Object = params.as_ref();

    let bits_promise = subtle
        .derive_bits_with_object(params_obj, &key, PBKDF2_KEY_BITS)
        .map_err(|_| ApiError::internal("PBKDF2 derivation failed"))?;
    let bits = JsFuture::from(bits_promise)
        .await
        .map_err(|_| ApiError::internal("PBKDF2 derivation failed"))?;
    Ok(Uint8Array::new(&bits).to_vec())
}

pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(crate) fn hex_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(TABLE[(b >> 4) as usize] as char);
        out.push(TABLE[(b & 0x0f) as usize] as char);
    }
    out
}

pub(crate) fn hex_decode(input: &str) -> Option<Vec<u8>> {
    if !input.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(input.len() / 2);
    let bytes = input.as_bytes();
    let (chunks, _) = bytes.as_chunks::<2>();
    for chunk in chunks {
        let hi = from_hex_digit(chunk[0])?;
        let lo = from_hex_digit(chunk[1])?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

fn from_hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub(crate) fn base64url_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[((triple >> 18) & 0x3f) as usize] as char);
        out.push(ALPHABET[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[((triple >> 6) & 0x3f) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[(triple & 0x3f) as usize] as char);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64url_encodes_without_padding_and_matches_rfc4648() {
        assert_eq!(base64url_encode(b""), "");
        assert_eq!(base64url_encode(b"f"), "Zg");
        assert_eq!(base64url_encode(b"fo"), "Zm8");
        assert_eq!(base64url_encode(b"foo"), "Zm9v");
        assert_eq!(base64url_encode(&[0xfb, 0xff, 0xbf]), "-_-_");
    }

    #[test]
    fn uuid_v7_sets_version_and_variant_bits() {
        let id = build_uuid_v7(1_769_247_000_123, [0xff; 10]);
        assert_eq!(id.get_version_num(), 7);
        assert!(!id.is_nil());
    }

    #[test]
    fn hex_round_trips_and_constant_time_eq_works() {
        let raw = [0x00, 0x0f, 0xa5, 0xff];
        let encoded = hex_encode(&raw);
        assert_eq!(encoded, "000fa5ff");
        assert_eq!(hex_decode(&encoded), Some(raw.to_vec()));
        assert_eq!(hex_decode("xyz"), None);

        assert!(constant_time_eq(&raw, &[0x00, 0x0f, 0xa5, 0xff]));
        assert!(!constant_time_eq(&raw, &[0x00, 0x0f, 0xa5, 0xfe]));
        assert!(!constant_time_eq(&raw, &[0x00, 0x0f]));
    }
}
