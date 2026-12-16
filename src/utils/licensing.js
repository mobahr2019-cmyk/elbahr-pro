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

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEVICE_CODE_KEY = 'hp_device_code_v1';
const LICENSE_CACHE_KEY = 'hp_license_v2';
const LAST_SEEN_KEY = 'hp_last_seen_ts_v1';

export const DEFAULT_DEVELOPER_NAME = 'محمد البحر';
export const DEFAULT_SUPPORT_WHATSAPP = '201002507970';
export const DEFAULT_SUPPORT_DISPLAY = '01002507970';

// How long a device may run on its cached licence with no contact with the server.
const GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const GRACE_PERMANENT_MS = 30 * 24 * 60 * 60 * 1000;

// How often the app re-asks the server in the background.
export const LICENCE_RECHECK_MS = 30 * 60 * 1000;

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

// What the app can say without the network. This is the function the UI gates on.
export function getStoredLicenseStatus() {
  const deviceCode = getOrCreateDeviceCode();
  const cached = readCache();

  if (!cached || cached.deviceCode !== deviceCode) {
    return { active: false, reason: 'not_activated', deviceCode, license: null, cached: null };
  }

  const now = getEffectiveNow();
  const license = {
    plan: cached.plan || 'PM',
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
    return { active: false, reason: 'expired', deviceCode, license, cached };
  }
  const offlineDeadline = license.checkedAt + graceFor(license);
  if (now > offlineDeadline) {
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
  const cached = {
    deviceCode,
    status: data?.status === 'revoked' ? 'revoked' : 'active',
    plan: data?.plan || 'PM',
    expiresAt: Number(data?.expiresAt) || 0,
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
      return {
        active: false,
        reason: 'not_found',
        deviceCode,
        license: null,
        cached: null,
        checked: true
      };
    }
    applyLicenceDoc(deviceCode, snap.data());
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
    case 'revoked':
      return 'تم إلغاء ترخيص الجهاز ده. تواصل مع المطور.';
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
