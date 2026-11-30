import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { settingFocusPath } from '@/lib/view/setting-focus';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { VoiceConsentNoticeView } from './voice-consent-notice';

/**
 * LA NOTE SOUS MON VOCAL (#16419) — miroir d'`AudioConsentNotice` (iOS) :
 * quand un droit manque pour que mes vocaux soient transcrits et traduits,
 * une note le dit sous MON vocal, et son action ouvre Réglages › Voix sur la
 * rangée qui manque, mise en évidence.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadVoiceRightsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

describe('la note de consentement sous mon vocal', () => {
  test('un droit manque : la note le dit, et son action ouvre la rangée qui manque', async () => {
    const opened: string[] = [];
    const host = await mount(<VoiceConsentNoticeView language="fr" missing="voice-translation" onOpen={(path) => opened.push(path)} />);
    const notice = host.querySelector('[data-voice-consent-notice]');
    expect(notice?.textContent).toContain('Activez le consentement vocal pour que vos vocaux soient transcrits et traduits.');
    const action = host.querySelector<HTMLButtonElement>('[data-voice-consent-action]');
    expect(action?.textContent).toBe('Configurer ma voix');
    if (action !== null) await click(action);
    expect(opened).toEqual([settingFocusPath('voice-translation')]);
    expect(opened[0]).toBe('/settings?reglage=voice-translation');
  });

  test('rien ne manque (ou rien n’est connu) : aucune note', async () => {
    const host = await mount(<VoiceConsentNoticeView language="fr" missing={null} onOpen={() => undefined} />);
    expect(host.querySelector('[data-voice-consent-notice]')).toBeNull();
  });
});
