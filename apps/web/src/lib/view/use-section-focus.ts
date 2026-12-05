import { useEffect } from 'react';

import { focusSettingWhenReady, type SettingFocusTarget } from './setting-focus';
import { forgetRequest, SETTING_HIGHLIGHT_ATTRIBUTE } from './use-setting-focus';

export const SECTION_FOCUS_PARAM = 'section';

export const PROFILE_LANGUAGES_SECTION = 'langues';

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
