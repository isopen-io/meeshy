import { useEffect } from 'react';

import '@/styles/setting-highlight.css';

import { focusSettingWhenReady, SETTING_FOCUS_PARAM, SETTING_HIGHLIGHT_MS, settingRequestedIn, type SettingFocusTarget } from './setting-focus';

export const SETTING_HIGHLIGHT_ATTRIBUTE = 'data-setting-highlight';

/** Allume et éteint une rangée ou une section : le voile de `setting-highlight.css`, pour la durée de l'allumage. */
export const highlightRow = (row: HTMLElement) => (on: boolean): void => {
  if (!on) return row.removeAttribute(SETTING_HIGHLIGHT_ATTRIBUTE);
  row.style.setProperty('--setting-highlight-ms', `${SETTING_HIGHLIGHT_MS}ms`);
  row.setAttribute(SETTING_HIGHLIGHT_ATTRIBUTE, '');
};

function settingTarget(key: string): SettingFocusTarget | null {
  const control = document.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (control === null) return null;
  const row = control.parentElement ?? control;
  return {
    reveal: () => row.scrollIntoView({ block: 'center' }),
    focus: () => control.focus({ preventScroll: true }),
    highlight: highlightRow(row),
  };
}

export function requestSettingFocus(key: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(SETTING_FOCUS_PARAM, key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export function forgetRequest(param: string = SETTING_FOCUS_PARAM): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(param);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

/**
 * L'écran des réglages lit le réglage demandé sur son adresse (#16339), le
 * met en évidence, et OUBLIE la demande : un rechargement ou un retour ne
 * rallume rien.
 */
export function useSettingFocusFromAddress(): void {
  useEffect(() => {
    const key = settingRequestedIn(window.location.search);
    if (key === null) return undefined;
    forgetRequest();
    return focusSettingWhenReady({
      find: () => settingTarget(key),
      schedule: (run, delayMs) => void setTimeout(run, delayMs),
      now: () => Date.now(),
    });
  }, []);
}
