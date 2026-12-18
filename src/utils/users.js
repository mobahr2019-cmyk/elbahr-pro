// Who is using the shop on this device, and the PIN that proves it.
//
// The PIN never leaves the device in a readable form: only a salted hash is stored on the
// employee record, so syncing the shop between phones never carries a PIN with it. This is
// a lock on the shop's own phone, not bank-grade security - a short PIN cannot be.

const SESSION_KEY = 'hesabati_session_user_v1';
// The session is remembered per device, but a fresh launch asks for the PIN again: this
// flag lives only for the life of the tab/app launch.
const VERIFIED_KEY = 'hesabati_session_verified_v1';
const PIN_ITERATIONS = 120000;

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toHex(bytes.buffer);
}

async function derive(pin, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: PIN_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return toHex(bits);
}

// Returns the two fields to store on the employee record, or throws when the PIN is too
// short to be worth anything.
export async function makePinRecord(pin) {
  const clean = String(pin || '').trim();
  if (clean.length < 4) throw new Error('الرقم السري لازم 4 أرقام على الأقل');
  const salt = randomSalt();
  return { pinHash: await derive(clean, salt), pinSalt: salt };
}

export async function verifyPin(pin, employee) {
  if (!employee?.pinHash || !employee?.pinSalt) return false;
  try {
    return (await derive(String(pin || '').trim(), employee.pinSalt)) === employee.pinHash;
  } catch {
    return false;
  }
}

export function getSessionUserId() {
  try {
    return localStorage.getItem(SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function markSessionVerified() {
  try {
    sessionStorage.setItem(VERIFIED_KEY, '1');
  } catch {
    /* storage blocked: the gate will simply ask again */
  }
}

export function isSessionVerified() {
  try {
    return sessionStorage.getItem(VERIFIED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSessionUserId(id) {
  try {
    localStorage.setItem(SESSION_KEY, id || '');
  } catch {
    /* a blocked storage just means the picker shows again */
  }
}

export function clearSessionUserId() {
  try {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(VERIFIED_KEY);
  } catch {
    /* ignore */
  }
}
