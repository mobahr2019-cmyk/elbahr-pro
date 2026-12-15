// Pure-JS SHA-256 + HMAC-SHA256 so activation works offline & over LAN HTTP/HTTPS without subtle-crypto limits
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256Bytes(bytes) {
  const l = bytes.length;
  const bitLen = l * 8;
  const paddedLen = Math.ceil((l + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[l] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = ((w[j - 15] >>> 7) | (w[j - 15] << 25)) ^ ((w[j - 15] >>> 18) | (w[j - 15] << 14)) ^ (w[j - 15] >>> 3);
      const s1 = ((w[j - 2] >>> 17) | (w[j - 2] << 15)) ^ ((w[j - 2] >>> 19) | (w[j - 2] << 13)) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => ov.setUint32(idx * 4, val, false));
  return out;
}

function hmacSha256Hex(keyStr, msgStr) {
  const enc = new TextEncoder();
  let key = enc.encode(keyStr);
  if (key.length > 64) key = sha256Bytes(key);
  const blockKey = new Uint8Array(64);
  blockKey.set(key);

  const oPad = new Uint8Array(64);
  const iPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    oPad[i] = blockKey[i] ^ 0x5c;
    iPad[i] = blockKey[i] ^ 0x36;
  }

  const msg = enc.encode(msgStr);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(iPad);
  inner.set(msg, 64);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(64 + 32);
  outer.set(oPad);
  outer.set(innerHash, 64);
  const digest = sha256Bytes(outer);

  return Array.from(digest).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEVICE_CODE_KEY = 'hp_device_code_v1';
const LICENSE_KEY = 'hp_active_license_v1';
const LAST_SEEN_KEY = 'hp_last_seen_ts_v1';
const ADMIN_CONFIG_KEY = 'hp_admin_config_v1';
const GENERATED_LOG_KEY = 'hp_generated_licenses_v1';

// Master signing secret — customizable in Admin Panel (synced with generated keys)
const DEFAULT_SECRET = 'HESABATI-PRO-2026-SECURE-SIGNING-SALT-V1';

export const LICENSE_DURATIONS = [
  { id: '1H', label: 'ساعة واحدة (تجربة)', ms: 60 * 60 * 1000 },
  { id: '1D', label: 'يوم واحد (24 ساعة)', ms: 24 * 60 * 60 * 1000 },
  { id: '7D', label: 'أسبوع (7 أيام)', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '1M', label: 'شهر (30 يوم)', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: '1Y', label: 'سنة (365 يوم)', ms: 365 * 24 * 60 * 60 * 1000 },
  { id: 'PM', label: 'تفعيل دائم (مدى الحياة)', ms: 0 }
];

export const DEFAULT_DEVELOPER_NAME = 'محمد البحر';
export const DEFAULT_SUPPORT_WHATSAPP = '201002507970';
export const DEFAULT_SUPPORT_DISPLAY = '01002507970';

export function getAdminConfig() {
  try {
    const raw = localStorage.getItem(ADMIN_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        pin: '2026',
        developerName: DEFAULT_DEVELOPER_NAME,
        developerWhatsapp: DEFAULT_SUPPORT_WHATSAPP,
        signingSecret: DEFAULT_SECRET,
        ...parsed,
        developerName:
          !parsed.developerName || parsed.developerName === 'إدارة حساباتي برو'
            ? DEFAULT_DEVELOPER_NAME
            : parsed.developerName,
        developerWhatsapp:
          !parsed.developerWhatsapp || parsed.developerWhatsapp === '201000000000'
            ? DEFAULT_SUPPORT_WHATSAPP
            : parsed.developerWhatsapp
      };
    }
  } catch { /* ignore */ }
  return {
    pin: '2026',
    developerName: DEFAULT_DEVELOPER_NAME,
    developerWhatsapp: DEFAULT_SUPPORT_WHATSAPP,
    signingSecret: DEFAULT_SECRET
  };
}

export function saveAdminConfig(next) {
  const merged = { ...getAdminConfig(), ...next };
  localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(merged));
  return merged;
}

export function getOrCreateDeviceCode() {
  let code = localStorage.getItem(DEVICE_CODE_KEY);
  if (code && /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
    return code;
  }
  const arr = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  let raw = '';
  for (let i = 0; i < 16; i++) {
    raw += ALPHABET[arr[i] % ALPHABET.length];
  }
  code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
  localStorage.setItem(DEVICE_CODE_KEY, code);
  return code;
}

export function normalizeCode(str) {
  return String(str || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function generateActivationKey(targetDeviceCode, durationId, secretOverride) {
  const cleanDevice = normalizeCode(targetDeviceCode);
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(cleanDevice)) {
    throw new Error('كود الجهاز غير صحيح (لازم يكون 16 حرف مثل XXXX-XXXX-XXXX-XXXX)');
  }
  const dur = LICENSE_DURATIONS.find((d) => d.id === durationId);
  if (!dur) throw new Error('المدة المختارة غير صحيحة');

  const secret = secretOverride || getAdminConfig().signingSecret || DEFAULT_SECRET;
  const nowMs = Date.now();
  const expiresAtMs = dur.ms === 0 ? 0 : nowMs + dur.ms;
  const expirySecStr = dur.ms === 0 ? '0' : Math.floor(expiresAtMs / 1000).toString(36).toUpperCase();

  const payload = `${cleanDevice}|${dur.id}|${expirySecStr}`;
  const sig = hmacSha256Hex(secret, payload).slice(0, 10);
  const key = `HP-${dur.id}-${expirySecStr}-${sig.slice(0, 5)}-${sig.slice(5, 10)}`;

  return {
    key,
    deviceCode: cleanDevice,
    durationId: dur.id,
    durationLabel: dur.label,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: expiresAtMs
  };
}

export function verifyActivationKey(inputKey, deviceCode, secretOverride) {
  const cleanKey = normalizeCode(inputKey);
  const cleanDevice = normalizeCode(deviceCode);
  const parts = cleanKey.split('-');
  if (parts.length !== 5 || parts[0] !== 'HP') {
    return { valid: false, error: 'صيغة كود التفعيل غير صحيحة' };
  }
  const [, durId, expirySecStr, sigA, sigB] = parts;
  const dur = LICENSE_DURATIONS.find((d) => d.id === durId);
  if (!dur) return { valid: false, error: 'نوع التفعيل في الكود غير معروف' };

  const secret = secretOverride || getAdminConfig().signingSecret || DEFAULT_SECRET;
  const expectedSig = hmacSha256Hex(secret, `${cleanDevice}|${durId}|${expirySecStr}`).slice(0, 10);
  if (`${sigA}${sigB}` !== expectedSig) {
    return { valid: false, error: 'كود التفعيل غير مطابق لهذا الجهاز أو غير صحيح' };
  }

  const expiresAtMs = durId === 'PM' ? 0 : parseInt(expirySecStr, 36) * 1000;
  const effectiveNow = getEffectiveNow();
  if (durId !== 'PM' && (Number.isNaN(expiresAtMs) || effectiveNow >= expiresAtMs)) {
    return { valid: false, error: 'انتهت صلاحية كود التفعيل ده — اطلب كود جديد' };
  }

  return {
    valid: true,
    license: {
      key: cleanKey,
      deviceCode: cleanDevice,
      durationId: durId,
      durationLabel: dur.label,
      expiresAt: expiresAtMs,
      activatedAt: Date.now()
    }
  };
}

export function getEffectiveNow() {
  const now = Date.now();
  const prev = Number(localStorage.getItem(LAST_SEEN_KEY) || 0);
  if (now > prev) {
    localStorage.setItem(LAST_SEEN_KEY, String(now));
    return now;
  }
  // Guard against turning system clock backwards by more than 5 minutes
  if (prev - now > 5 * 60 * 1000) {
    return prev;
  }
  return now;
}

export function getStoredLicenseStatus() {
  const deviceCode = getOrCreateDeviceCode();
  try {
    const raw = localStorage.getItem(LICENSE_KEY);
    if (!raw) return { active: false, reason: 'not_activated', deviceCode, license: null };
    const saved = JSON.parse(raw);
    const check = verifyActivationKey(saved.key, deviceCode);
    if (!check.valid) {
      return { active: false, reason: check.error, deviceCode, license: saved };
    }
    return { active: true, deviceCode, license: check.license };
  } catch {
    return { active: false, reason: 'not_activated', deviceCode, license: null };
  }
}

export function activateDeviceWithKey(inputKey) {
  const deviceCode = getOrCreateDeviceCode();
  const check = verifyActivationKey(inputKey, deviceCode);
  if (!check.valid) return check;
  localStorage.setItem(LICENSE_KEY, JSON.stringify(check.license));
  getEffectiveNow();
  return check;
}

export function clearStoredLicense() {
  localStorage.removeItem(LICENSE_KEY);
}

export function getGeneratedKeysLog() {
  try {
    return JSON.parse(localStorage.getItem(GENERATED_LOG_KEY) || '[]');
  } catch {
    return [];
  }
}

export function appendGeneratedKeyLog(entry) {
  const list = getGeneratedKeysLog();
  const updated = [entry, ...list].slice(0, 100);
  localStorage.setItem(GENERATED_LOG_KEY, JSON.stringify(updated));
  return updated;
}

export function formatExpiryArabic(expiresAt) {
  if (!expiresAt || expiresAt === 0) return 'مفعّل دائم';
  const d = new Date(expiresAt);
  const diff = expiresAt - Date.now();
  if (diff <= 0) return 'منتهي الصلاحية';
  const dateStr = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff < 24 * 60 * 60 * 1000) {
    const hrs = Math.floor(diff / (60 * 60 * 1000));
    const mins = Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000));
    return `ينتهي ${timeStr} (باقي ${hrs}س ${mins}د)`;
  }
  return `حتى ${dateStr}`;
}
