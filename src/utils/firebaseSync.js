import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  onSnapshot
} from 'firebase/firestore';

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
let unsubscribeSnap = null;

function ensureFirebase() {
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
  // Pure ASCII alphanumeric username
  if (/^[a-z0-9._-]+$/.test(clean)) {
    return `${clean}@hesabati.app`;
  }
  // Arabic or non-ASCII username -> deterministic safe hex encoding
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
  const { auth } = ensureFirebase();
  const email = usernameToFirebaseEmail(username);
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    return { uid: cred.user.uid, email, username: username.trim() };
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function loginCloudAccount({ username, password }) {
  const { auth, db } = ensureFirebase();
  const email = usernameToFirebaseEmail(username);
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const ref = doc(db, 'hesabati_users', cred.user.uid);
    const snap = await getDoc(ref);
    return {
      uid: cred.user.uid,
      email,
      username: username.trim(),
      remoteState: snap.exists() ? snap.data() : null
    };
  } catch (err) {
    throw new Error(mapFirebaseAuthError(err));
  }
}

export async function logoutCloudAccount() {
  stopCloudSync();
  try {
    const { auth } = ensureFirebase();
    await signOut(auth);
  } catch { /* ignore */ }
}

export function onCloudAuthChange(callback) {
  const { auth } = ensureFirebase();
  return onAuthStateChanged(auth, callback);
}

export function stopCloudSync() {
  if (unsubscribeSnap) {
    unsubscribeSnap();
    unsubscribeSnap = null;
  }
}

export function startCloudSync(uid, onRemoteState, onStatus) {
  stopCloudSync();
  if (!uid) {
    onStatus?.({ state: 'offline', label: 'محلي فقط' });
    return;
  }
  const { db } = ensureFirebase();
  onStatus?.({ state: 'connecting', label: 'جاري المزامنة...' });
  const ref = doc(db, 'hesabati_users', uid);

  unsubscribeSnap = onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onRemoteState?.(snap.data());
      }
      const t = new Date();
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
    },
    (err) => {
      onStatus?.({ state: 'error', label: `غير متصل (${err.code || 'offline'})` });
    }
  );
}

export async function pushStateToCloud(uid, state, onStatus) {
  if (!uid) return;
  try {
    const { db } = ensureFirebase();
    const ref = doc(db, 'hesabati_users', uid);
    // Clean payload (avoid undefined values for Firestore)
    const cleanPayload = JSON.parse(JSON.stringify({ ...state, updatedAt: state.updatedAt || Date.now() }));
    await setDoc(ref, cleanPayload);
    const t = new Date();
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    onStatus?.({ state: 'synced', label: `متزامن أونلاين ${hhmm}` });
  } catch (err) {
    onStatus?.({ state: 'error', label: `محفوظ محلياً (بانتظار النت)` });
  }
}
