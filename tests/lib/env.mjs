// Browser-ish globals the sync engine expects: localStorage and a stable device id.
class LocalStorageMock {
  constructor() {
    this.map = new Map();
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get length() {
    return this.map.size;
  }

  dump() {
    return JSON.stringify([...this.map.entries()]);
  }

  load(serialized) {
    this.map = new Map(JSON.parse(serialized));
  }
}

export const storage = new LocalStorageMock();

export function installEnv() {
  globalThis.localStorage = storage;
  if (typeof globalThis.navigator === 'undefined') {
    globalThis.navigator = { onLine: true };
  }
}

// Simulates a browser reload: everything in memory goes, localStorage stays.
export function simulateReload() {
  const snapshot = storage.dump();
  storage.clear();
  storage.load(snapshot);
  return snapshot;
}
