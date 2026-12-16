// Module resolve hook: redirect the firebase SDK to local in-memory mocks and
// resolve the extensionless relative imports Vite allows but plain Node does not.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = new URL('./mocks/', import.meta.url);
const MAP = {
  'firebase/app': new URL('firebase-app.mjs', base).href,
  'firebase/auth': new URL('firebase-auth.mjs', base).href,
  'firebase/firestore': new URL('firebase-firestore.mjs', base).href
};

const CANDIDATES = ['.js', '.mjs', '/index.js', '/index.mjs'];

export async function resolve(specifier, context, next) {
  if (MAP[specifier]) return { url: MAP[specifier], shortCircuit: true, format: 'module' };

  if (specifier.startsWith('.') && !/\.[cm]?js$/.test(specifier) && context.parentURL) {
    for (const suffix of CANDIDATES) {
      const candidate = new URL(specifier + suffix, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true, format: 'module' };
      }
    }
  }

  return next(specifier, context);
}
