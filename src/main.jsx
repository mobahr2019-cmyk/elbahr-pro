import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// Update handling: the worker is stamped per build, so a deploy installs a new one.
// When it takes control we reload once, which is what stops a shop from sitting on
// yesterday's bundle after an update.
if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  const startWorker = async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      const checkForUpdate = () => registration.update().catch(() => {});
      checkForUpdate();
      setInterval(checkForUpdate, 15 * 60 * 1000);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            installing.postMessage({ type: 'SKIP_WAITING' });
          }
        });
      });
    } catch {
      /* no service worker: the app still runs from the network */
    }
  };

  if (document.readyState === 'complete') startWorker();
  else window.addEventListener('load', startWorker);
}

// A deploy must reach the shop, not sit behind a cached page. The page knows which build
// it was served from; /build.json knows what is on the server now. When they differ, the
// page reloads itself once for that build.
const RUNNING_BUILD = document.querySelector('meta[name="app-build"]')?.content || '';
const RELOADED_FOR = 'hesabati_reloaded_for_build';

async function checkForNewBuild() {
  if (!RUNNING_BUILD) return;
  try {
    const response = await fetch(`/build.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (!data?.buildId || data.buildId === RUNNING_BUILD) return;
    if (sessionStorage.getItem(RELOADED_FOR) === data.buildId) return;
    sessionStorage.setItem(RELOADED_FOR, data.buildId);
    window.location.reload();
  } catch {
    /* offline: the app keeps running the build it has */
  }
}

window.addEventListener('load', checkForNewBuild);
setInterval(checkForNewBuild, 3 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkForNewBuild();
});
window.addEventListener('online', checkForNewBuild);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
