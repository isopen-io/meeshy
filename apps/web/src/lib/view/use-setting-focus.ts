import { useEffect } from 'react';

import { focusSettingWhenReady, SETTING_FOCUS_PARAM, settingRequestedIn, type SettingFocusTarget } from './setting-focus';

export const SETTING_HIGHLIGHT_ATTRIBUTE = 'data-setting-highlight';

function settingTarget(key: string): SettingFocusTarget | null {
  const control = document.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (control === null) return null;
  const row = control.parentElement ?? control;
  return {
    reveal: () => row.scrollIntoView({ block: 'center' }),
    focus: () => control.focus({ preventScroll: true }),
    highlight: (on) => (on ? row.setAttribute(SETTING_HIGHLIGHT_ATTRIBUTE, '') : row.removeAttribute(SETTING_HIGHLIGHT_ATTRIBUTE)),
  };
}

export function requestSettingFocus(key: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(SETTING_FOCUS_PARAM, key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export const SECTION_FOCUS_PARAM = 'section';

function forgetRequest(param: string = SETTING_FOCUS_PARAM): void {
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

function sectionTarget(headingId: string): SettingFocusTarget | null {
  const heading = document.getElementById(headingId);
  if (heading === null) return null;
  const section = heading.closest('section') ?? heading;
  return {
    reveal: () => section.scrollIntoView({ block: 'start' }),
    focus: () => {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    },
    highlight: (on) => (on ? section.setAttribute(SETTING_HIGHLIGHT_ATTRIBUTE, '') : section.removeAttribute(SETTING_HIGHLIGHT_ATTRIBUTE)),
  };
}

/**
 * Une rangée des réglages qui mène à une SECTION d'un autre écran
 * (`?section=<nom>`, #21807) : l'écran attend la section, y défile, donne le
 * focus à son titre, et oublie la demande comme `useSettingFocusFromAddress`.
 */
export function useSectionFocusFromAddress(sections: Readonly<Record<string, string>>): void {
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get(SECTION_FOCUS_PARAM);
    const headingId = requested === null ? undefined : sections[requested];
    if (requested !== null) forgetRequest(SECTION_FOCUS_PARAM);
    if (headingId === undefined) return undefined;
    return focusSettingWhenReady({
      find: () => sectionTarget(headingId),
      schedule: (run, delayMs) => void setTimeout(run, delayMs),
      now: () => Date.now(),
    });
  }, []);
}
