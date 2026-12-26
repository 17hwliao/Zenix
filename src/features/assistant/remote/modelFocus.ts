let pendingUntil = 0;

/**
 * Navigates to the in-app Model / API Settings section across both Desktop
 * (ZenixShell embedded assistant workspace) and Mobile (FeatureWorkbench modal),
 * leaving a short-lived marker so lazy-mounted ModelSettings scrolls into view.
 */
export function requestOpenModelSettings(): void {
  pendingUntil = Date.now() + 6000;
  window.dispatchEvent(new CustomEvent('zenix-open-workbench', {detail: {tab: 'assistant', section: 'model'}}));
  window.dispatchEvent(new Event('zenix-focus-model-settings'));
}

export function consumePendingModelFocus(): boolean {
  if (Date.now() > pendingUntil) {
    pendingUntil = 0;
    return false;
  }
  pendingUntil = 0;
  return true;
}
