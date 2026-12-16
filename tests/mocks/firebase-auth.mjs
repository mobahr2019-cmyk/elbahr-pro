// Minimal stand-in for the firebase/auth module. The sync tests never sign in;
// they only need the imports in firebaseSync.js to resolve.
export function getAuth() {
  return {};
}

export function createUserWithEmailAndPassword() {
  return Promise.reject(new Error('auth mock: not implemented'));
}

export function signInWithEmailAndPassword() {
  return Promise.reject(new Error('auth mock: not implemented'));
}

export function signOut() {
  return Promise.resolve();
}

export function onAuthStateChanged(_auth, cb) {
  return () => {};
}
