// Minimal stand-in for the firebase/app module used by the sync engine tests.
export function initializeApp(config, name = '[DEFAULT]') {
  return { name, options: config };
}

export function getApps() {
  return [];
}

export function getApp() {
  return { name: '[DEFAULT]', options: {} };
}
