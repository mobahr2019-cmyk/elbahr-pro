import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export const DEFAULT_FIREBASE_CONFIG = {
  projectId: 'modeer-mobile-shop-26',
  appId: '1:423200180940:web:4c22c290d556083e0c5069',
  storageBucket: 'modeer-mobile-shop-26.firebasestorage.app',
  apiKey: 'AIzaSyC_fEe-e9lWXeECFFpHbs8jXMT8J2tgQRQ',
  authDomain: 'modeer-mobile-shop-26.firebaseapp.com',
  messagingSenderId: '423200180940'
};

let appInstance = null;
let authInstance = null;
let dbInstance = null;

export function getFirebaseInstances() {
  if (!appInstance) {
    const existing = getApps().find((a) => a.name === 'hesabati-cloud');
    appInstance = existing || initializeApp(DEFAULT_FIREBASE_CONFIG, 'hesabati-cloud');
    authInstance = getAuth(appInstance);
    dbInstance = getFirestore(appInstance);
  }
  return { app: appInstance, auth: authInstance, db: dbInstance };
}

// Convert any username (English or Arabic) or email into a valid Firebase Auth email
export function usernameToFirebaseEmail(rawInput) {
  const clean = String(rawInput || '').trim().toLowerCase();
  if (!clean) throw new Error('اكتب اسم المستخدم أو الإيميل');
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return clean;
  if (/^[a-z0-9._-]+$/.test(clean)) {
    return `${clean}@hesabati.app`;
  }
  const bytes = new TextEncoder().encode(clean);
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `u_${hex}@hesabati.app`;
}

function mapFirebaseAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/email-already-in-use') return 'اسم المستخدم ده مسجّل قبل كده — اختار «تسجيل دخول» أو اسم تاني';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'اسم المستخدم أو الباسورد غلط';
  }
  if (code === 'auth/weak-password') return 'الباسورد لازم يكون 6 حروف أو أرقام على الأقل';
  if (code === 'auth/network-request-failed') return 'مفيش اتصال بالإنترنت — تأكد من الشبكة وحاول تاني';
  if (code === 'auth/too-many-requests') return 'محاولات كتير في وقت قصير — استنى شوية وحاول تاني';
  return `حصل خطأ في الاتصال: ${err?.message || code}`;
}

export async function registerCloudAccount({ username, password }) {
  const { auth } = getFirebaseInstances();
  const email = usernameToFirebaseEmail(username);
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    return { uid: cred.user.uid, email, username: username.trim() };
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function loginCloudAccount({ username, password }) {
  const { auth } = getFirebaseInstances();
  const email = usernameToFirebaseEmail(username);
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return {
      uid: cred.user.uid,
      email,
      username: username.trim()
    };
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function logoutCloudAccount() {
  try {
    const { auth } = getFirebaseInstances();
    await signOut(auth);
  } catch { /* ignore */ }
}

// Proves the shop's own cloud credentials with a plain request, so recovery can check
// them without opening or disturbing a session on this device.
export async function verifyShopCredentials(email, password) {
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${DEFAULT_FIREBASE_CONFIG.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email || '').trim(), password: String(password || ''), returnSecureToken: true })
      }
    );
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.localId) return { ok: true, uid: data.localId };
    return { ok: false, reason: data?.error?.message || 'UNKNOWN' };
  } catch (err) {
    return { ok: false, reason: 'network' };
  }
}

export function onCloudAuthChange(callback) {
  const { auth } = getFirebaseInstances();
  return onAuthStateChanged(auth, callback);
}
