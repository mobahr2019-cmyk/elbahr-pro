import { useEffect, useRef } from 'react';

// The back button belongs to the app, not to the browser. One helper decides what a back
// press should close, and one hook lets an inline panel say "I closed something" so the
// press stops there instead of also moving a screen.
export const APP_BACK_EVENT = 'app-back';

export function nextBackAction({ tabStack = [], hasSheet = false, hasModal = false } = {}) {
  if (hasSheet) return { type: 'sheet' };
  if (hasModal) return { type: 'modal' };
  if (Array.isArray(tabStack) && tabStack.length > 1) {
    return { type: 'tab', to: tabStack[tabStack.length - 2] };
  }
  // Root of the app: nothing to close, nothing to leave. Stay put.
  return { type: 'none' };
}

// Ask every open inline panel to close. Returns true when one of them did.
export function askInlinePanelsToClose() {
  const event = new CustomEvent(APP_BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

export function useAppBack(handler, active = true) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!active) return undefined;
    const listener = (event) => {
      if (handlerRef.current?.()) event.preventDefault();
    };
    window.addEventListener(APP_BACK_EVENT, listener);
    return () => window.removeEventListener(APP_BACK_EVENT, listener);
  }, [active]);
}
