// Extension resolution only: the app uses Vite-style extensionless imports, which
// plain Node does not resolve. Nothing is mocked here, so the real firebase SDK runs.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CANDIDATES = ['.js', '.mjs', '/index.js', '/index.mjs'];

export async function resolve(specifier, context, next) {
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
