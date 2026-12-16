import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Stamps a build id into the copied service worker, so every deploy changes sw.js,
// the browser installs the new worker and drops the old cache.
function stampServiceWorker() {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    closeBundle() {
      const file = resolve(process.cwd(), 'dist/sw.js');
      const buildId = Date.now().toString(36);
      const source = readFileSync(file, 'utf8');
      writeFileSync(file, source.replace('__BUILD_ID__', buildId));

      // The running page carries the build it was served from, and build.json carries the
      // build on the server. When the two differ, the page is old and reloads itself.
      const htmlFile = resolve(process.cwd(), 'dist/index.html');
      const html = readFileSync(htmlFile, 'utf8');
      const tagged = html.includes('name="app-build"')
        ? html
        : html.replace('</head>', `  <meta name="app-build" content="${buildId}" />\n  </head>`);
      writeFileSync(htmlFile, tagged);
      writeFileSync(resolve(process.cwd(), 'dist/build.json'), JSON.stringify({ buildId, builtAt: new Date().toISOString() }));
      console.log(`service worker stamped with build ${buildId}`);
    }
  };
}

export default defineConfig({
  plugins: [react(), stampServiceWorker()],
  server: {
    port: 5173,
    host: true
  }
});
