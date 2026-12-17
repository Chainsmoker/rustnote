/** Longest device name the API accepts (kept well below its limit). */
const MAX_DEVICE_NAME_CHARS = 80;

function browserName(userAgent: string): string {
  // Order matters: Edge and Opera also say "Chrome"; Chrome also says "Safari".
  if (/Edg(e|A|iOS)?\//.test(userAgent)) return "Edge";
  if (/OPR\/|Opera/.test(userAgent)) return "Opera";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Browser";
}

function osName(userAgent: string): string | null {
  // Android and iOS user agents also mention Linux / Mac OS X.
  if (/Android/.test(userAgent)) return "Android";
  if (/iPhone|iPad|iPod/.test(userAgent)) return "iOS";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Mac OS X|Macintosh/.test(userAgent)) return "macOS";
  if (/CrOS/.test(userAgent)) return "ChromeOS";
  if (/Linux|X11/.test(userAgent)) return "Linux";
  return null;
}

/**
 * Human-readable label for this device in the session list, such as "Firefox on Linux".
 * Derived locally from the user agent; nothing else about the device is sent.
 */
export function describeDevice(userAgent: string, native = false): string {
  const os = osName(userAgent);
  const name = native ? "Desktop app" : browserName(userAgent);
  const label = os ? `${name} on ${os}` : name;
  return label.slice(0, MAX_DEVICE_NAME_CHARS);
}
