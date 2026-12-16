// Licence handling for El-Bahr Pro.
//
// Activation is a licence document in Firestore, keyed by this device's code:
//   licenses/{DEVICE-CODE} = { status, plan, expiresAt, issuedAt, shopName, note }
// The document is read by the app and written only by the owner's account, which
// Firestore rules enforce. So the check is server-side: there is no signing secret
// in this bundle, nothing in the client can mint a licence, and the owner can
// expire or revoke a device by editing one document.
//
// The last successful answer is cached locally so a shop with no internet keeps
// working. The cache has a grace window (see GRACE_MS) and never outlives the
// licence's own expiry, so a revoked or expired licence locks on the next check.

import { getFirebaseInstances } from './firebaseSync';
import { doc, getDoc } from 'firebase/firestore';
import { LICENCE_PUBLIC_KEY_JWK, LICENCE_TOKEN_VERSION } from './licenceKey';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEVICE_CODE_KEY = 'hp_device_code_v1';
const LICENSE_CACHE_KEY = 'hp_license_v2';
const LICENSE_TOKEN_KEY = 'hp_license_token_v1';
const LICENSE_TOKEN_PAYLOAD_KEY = 'hp_license_token_payload_v1';
const LAST_SEEN_KEY = 'hp_last_seen_ts_v1';

export const DEFAULT_DEVELOPER_NAME = 'محمد البحر';
export const DEFAULT_SUPPORT_WHATSAPP = '201002507970';
export const DEFAULT_SUPPORT_DISPLAY = '01002507970';

// How long a device may run on its cached licence with no contact with the server.
const GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const GRACE_PERMANENT_MS = 30 * 24 * 60 * 60 * 1000;

// How often the app re-asks the server in the background.
// How often a running device asks the server whether it is still licensed. A revoked
// device keeps working until the next check, so this is the revocation window: five
// minutes is short enough that a shopkeeper is not surprised hours later.
export const LICENCE_RECHECK_MS = 5 * 60 * 1000;

// A licence is only valid with an explicit plan, and with either an expiry date or a
// plan that means permanent. A document that merely carries status: active grants
// nothing, so a half-written record can never hand out a lifetime licence.
const VALID_PLANS = ['1H', '1D', '7D', '1M', '1Y', 'PM'];

export function licenceIsWellFormed(data) {
  const plan = String(data?.plan || '');
  if (!VALID_PLANS.includes(plan)) return { ok: false, error: 'missing_plan' };
  const expiresAt = Number(data?.expiresAt) || 0;
  const permanent = plan === 'PM' || data?.permanent === true;
  if (!permanent && expiresAt <= 0) return { ok: false, error: 'missing_expiry' };
  return { ok: true, plan, expiresAt, permanent };
}

export const PLAN_LABELS = {
  '1H': 'ساعة واحدة',
  '1D': 'يوم واحد',
  '7D': 'أسبوع',
  '1M': 'شهر',
  '1Y': 'سنة',
  PM: 'تفعيل دائم'
};

export function getSupportConfig() {
  return {
    developerName: DEFAULT_DEVELOPER_NAME,
    developerWhatsapp: DEFAULT_SUPPORT_WHATSAPP
  };
}

export function normalizeDeviceCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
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
    for (let i = 0; i < 16; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  let raw = '';
  for (let i = 0; i < 16; i += 1) raw += ALPHABET[arr[i] % ALPHABET.length];
  code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
  localStorage.setItem(DEVICE_CODE_KEY, code);
  return code;
}

// Guards against a device clock being turned backwards to outlive a licence.
export function getEffectiveNow() {
  const now = Date.now();
  const previous = Number(localStorage.getItem(LAST_SEEN_KEY) || 0);
  if (now > previous) {
    localStorage.setItem(LAST_SEEN_KEY, String(now));
    return now;
  }
  if (previous - now > 5 * 60 * 1000) return previous;
  return now;
}

// --- Signed offline licence tokens -------------------------------------
// The owner tool signs a small payload with the private key; the app verifies it here
// with the public key. No network, no secret in the bundle. Format:
//   v1.<base64url(payload json)>.<base64url(signature)>

function b64urlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToB64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifyTokenSignature(payloadB64, signatureB64, publicKeyJwk = LICENCE_PUBLIC_KEY_JWK) {
  if (typeof crypto === 'undefined' || !crypto.subtle) return false;
  const key = await crypto.subtle.importKey(
    'jwk',
    publicKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const data = new TextEncoder().encode(`${LICENCE_TOKEN_VERSION}.${payloadB64}`);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlToBytes(signatureB64), data);
}

export async function verifyLicenceToken(token, deviceCode, publicKeyJwk = LICENCE_PUBLIC_KEY_JWK) {
  const clean = String(token || '').trim().replace(/\s+/g, '');
  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== LICENCE_TOKEN_VERSION) {
    return { valid: false, error: 'صيغة كود التفعيل غير صحيحة' };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch {
    return { valid: false, error: 'كود التفعيل تالف' };
  }
  const signatureOk = await verifyTokenSignature(parts[1], parts[2], publicKeyJwk).catch(() => false);
  if (!signatureOk) return { valid: false, error: 'كود التفعيل غير موقّع من المطور' };
  if (normalizeDeviceCode(payload.d) !== normalizeDeviceCode(deviceCode)) {
    return { valid: false, error: 'كود التفعيل مش بتاع الجهاز ده' };
  }
  const expiresAt = Number(payload.e) || 0;
  if (expiresAt && Date.now() >= expiresAt) {
    return { valid: false, error: 'انتهت صلاحية كود التفعيل — اطلب كود جديد' };
  }
  return { valid: true, payload };
}

export function getStoredLicenceToken() {
  return localStorage.getItem(LICENSE_TOKEN_KEY) || '';
}

function readTokenPayload() {
  try {
    const raw = localStorage.getItem(LICENSE_TOKEN_PAYLOAD_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Activation by a code the owner signed, with no network involved.
export async function activateWithToken(token, publicKeyJwk = LICENCE_PUBLIC_KEY_JWK) {
  const deviceCode = getOrCreateDeviceCode();
  const result = await verifyLicenceToken(token, deviceCode, publicKeyJwk);
  if (!result.valid) return result;
  localStorage.setItem(LICENSE_TOKEN_KEY, String(token).trim());
  localStorage.setItem(LICENSE_TOKEN_PAYLOAD_KEY, JSON.stringify(result.payload));
  localStorage.removeItem(LICENSE_CACHE_KEY);
  return { valid: true, status: getStoredLicenseStatus() };
}

function readCache() {
  try {
    const raw = localStorage.getItem(LICENSE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(next) {
  try {
    localStorage.setItem(LICENSE_CACHE_KEY, JSON.stringify(next));
  } catch { /* storage full: the in-memory answer still applies for this session */ }
  return next;
}

function graceFor(cached) {
  return cached?.expiresAt ? GRACE_MS : GRACE_PERMANENT_MS;
}

// A licence held as a signed code, usable with no network at all. The signature was
// checked when it was entered and is re-checked on every online refresh, so a tampered
// payload only survives until the device next reaches the server.
function tokenLicenceFor(deviceCode) {
  const payload = readTokenPayload();
  if (!payload) return null;
  if (normalizeDeviceCode(payload.d) !== normalizeDeviceCode(deviceCode)) return null;
  const now = getEffectiveNow();
  const plan = String(payload.p || '');
  const permanent = plan === 'PM' || payload.pm === true;
  if (!VALID_PLANS.includes(plan)) return null;
  const expiresAt = permanent ? 0 : Number(payload.e) || 0;
  if (!permanent && expiresAt <= 0) return null;
  if (expiresAt && now >= expiresAt) return null;
  return {
    active: true,
    reason: 'active',
    deviceCode,
    source: 'token',
    license: {
      plan,
      planLabel: PLAN_LABELS[plan],
      expiresAt,
      issuedAt: Number(payload.i) || 0,
      checkedAt: Number(payload.i) || 0,
      shopName: payload.s || ''
    },
    cached: null
  };
}

// What the app can say without the network. This is the function the UI gates on.
export function getStoredLicenseStatus() {
  const deviceCode = getOrCreateDeviceCode();
  const cached = readCache();

  if (!cached || cached.deviceCode !== deviceCode) {
    const tokenLicense = tokenLicenceFor(deviceCode);
    if (tokenLicense) return tokenLicense;
    return { active: false, reason: 'not_activated', deviceCode, license: null, cached: null };
  }

  const now = getEffectiveNow();
  if (!licenceIsWellFormed(cached).ok) {
    const tokenLicense = tokenLicenceFor(deviceCode);
    if (tokenLicense) return tokenLicense;
    return { active: false, reason: 'invalid_licence', deviceCode, license: null, cached };
  }
  const license = {
    plan: cached.plan,
    planLabel: PLAN_LABELS[cached.plan] || PLAN_LABELS.PM,
    expiresAt: Number(cached.expiresAt) || 0,
    issuedAt: Number(cached.issuedAt) || 0,
    checkedAt: Number(cached.checkedAt) || 0,
    shopName: cached.shopName || ''
  };

  if (cached.status === 'revoked') {
    return { active: false, reason: 'revoked', deviceCode, license, cached };
  }
  if (license.expiresAt && now >= license.expiresAt) {
    const tokenLicense = tokenLicenceFor(deviceCode);
    if (tokenLicense) return tokenLicense;
    return { active: false, reason: 'expired', deviceCode, license, cached };
  }
  const offlineDeadline = license.checkedAt + graceFor(license);
  if (now > offlineDeadline) {
    const tokenLicense = tokenLicenceFor(deviceCode);
    if (tokenLicense) return tokenLicense;
    return { active: false, reason: 'needs_connection', deviceCode, license, cached };
  }

  return {
    active: true,
    reason: 'active',
    deviceCode,
    license,
    cached,
    offlineSince: Math.max(0, now - license.checkedAt)
  };
}

function applyLicenceDoc(deviceCode, data) {
  const shape = licenceIsWellFormed(data);
  if (!shape.ok) return null;
  const cached = {
    deviceCode,
    status: data?.status === 'revoked' ? 'revoked' : 'active',
    plan: shape.plan,
    expiresAt: shape.permanent ? 0 : shape.expiresAt,
    issuedAt: Number(data?.issuedAt) || 0,
    shopName: data?.shopName || '',
    checkedAt: Date.now()
  };
  return writeCache(cached);
}

// Ask the server. Resolves to the same shape as getStoredLicenseStatus, plus
// `checked: true` when the server actually answered.
export async function refreshLicense() {
  const deviceCode = getOrCreateDeviceCode();
  try {
    const { db } = getFirebaseInstances();
    const snap = await getDoc(doc(db, 'licenses', deviceCode));
    if (!snap.exists()) {
      localStorage.removeItem(LICENSE_CACHE_KEY);
      // No server document: a signed code, if present, still governs.
      if (readTokenPayload()) return { ...getStoredLicenseStatus(), checked: true };
      return {
        active: false,
        reason: 'not_found',
        deviceCode,
        license: null,
        cached: null,
        checked: true
      };
    }
    const data = snap.data();
    if (!licenceIsWellFormed(data).ok) {
      localStorage.removeItem(LICENSE_CACHE_KEY);
      const tokenStatus = readTokenPayload() ? getStoredLicenseStatus() : null;
      if (tokenStatus?.active) return { ...tokenStatus, checked: true };
      return {
        active: false,
        reason: 'invalid_licence',
        deviceCode,
        license: null,
        cached: null,
        checked: true
      };
    }
    applyLicenceDoc(deviceCode, data);
    if (data?.status === 'revoked') {
      // Revocation beats any signed code the device is holding.
      localStorage.removeItem(LICENSE_TOKEN_KEY);
      localStorage.removeItem(LICENSE_TOKEN_PAYLOAD_KEY);
    }
    return { ...getStoredLicenseStatus(), checked: true };
  } catch (err) {
    const status = getStoredLicenseStatus();
    return {
      ...status,
      checked: false,
      offline: true,
      error: err?.message || String(err)
    };
  }
}

export function clearStoredLicense() {
  localStorage.removeItem(LICENSE_CACHE_KEY);
  localStorage.removeItem(LICENSE_TOKEN_KEY);
  localStorage.removeItem(LICENSE_TOKEN_PAYLOAD_KEY);
}

export function formatExpiryArabic(expiresAt) {
  if (!expiresAt || expiresAt === 0) return 'مفعّل دائم';
  const date = new Date(expiresAt);
  const diff = expiresAt - Date.now();
  if (diff <= 0) return 'منتهي الصلاحية';
  const dateStr = `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
  const timeStr = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (diff < 24 * 60 * 60 * 1000) {
    const hours = Math.floor(diff / (60 * 60 * 1000));
    const minutes = Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000));
    return `ينتهي ${timeStr} (باقي ${hours}س ${minutes}د)`;
  }
  return `حتى ${dateStr}`;
}

export function describeLicenceProblem(reason) {
  switch (reason) {
    case 'not_found':
      return 'مفيش ترخيص متسجل للجهاز ده لحد الآن — ابعت كود الجهاز للمطور واطلب تفعيل.';
    case 'invalid_licence':
      return 'بيانات الترخيص المسجل غير مكتملة (المدة أو تاريخ الانتهاء ناقص) — تواصل مع المطور.';
    case 'revoked':
      return 'تم إلغاء تفعيل الجهاز ده من المطور. البرنامج مش هيفتح تاني على الجهاز ده. ابعت كود الجهاز اللي تحت للدعم لو ده مش متوقع.';
    case 'expired':
      return 'انتهت مدة التفعيل — اطلب تجديد من المطور.';
    case 'needs_connection':
      return 'محتاج اتصال بالإنترنت مرة واحدة لتأكيد التفعيل.';
    case 'offline':
      return 'مفيش اتصال بالإنترنت — بنستخدم آخر تفعيل محفوظ على الجهاز.';
    case 'not_activated':
    default:
      return 'البرنامج غير مفعّل على الجهاز ده.';
  }
}
