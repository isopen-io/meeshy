import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { CONSENTS_QUERY_KEY, type GrantedConsents } from '@/lib/api/consents';
import { messagesOf } from '@/lib/api/fixtures';
import { MEDIA_CONVERSATION_ID, MEDIA_VOICE_EN_WITNESS_ID } from '@/lib/api/fixtures-media';
import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadVoiceRightsCatalog } from '@/lib/i18n-voice-rights-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Attachments } from './attachment-blocks';

/**
 * LA NOTE BRANCHÉE SOUS LE VOCAL (#16419) — `Attachments` la pose sous MES
 * vocaux seulement, quand les consentements LUS disent qu'un droit manque.
 */

const before = sessionStore.getState();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadVoiceRightsCatalog('fr')]);
  sessionStore.setState({
    session: { status: 'authenticated', user: { id: 'u-moi', username: 'moi', displayName: 'Moi' }, token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER },
  } as Parameters<typeof sessionStore.setState>[0]);
});

afterEach(async () => {
  await unmountAll();
  appQueryClient.removeQueries({ queryKey: CONSENTS_QUERY_KEY });
});

afterAll(async () => {
  sessionStore.setState(before, true);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const voice = (): Attachment => {
  const found = messagesOf(MEDIA_CONVERSATION_ID).find((m) => m.id === MEDIA_VOICE_EN_WITNESS_ID)?.attachments?.[0];
  if (found === undefined) throw new Error('témoin introuvable');
  return found;
};

const silent = { request: async () => ({ ok: false, status: 0, error: 'hors témoin' }) } as unknown as HttpTransport;

const html = async (params: { readonly isMine: boolean; readonly granted: GrantedConsents }) => {
  appQueryClient.setQueryData<GrantedConsents>(CONSENTS_QUERY_KEY, params.granted);
  const host = await mount(
    <Attachments attachments={[voice()]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" isMine={params.isMine} deps={{ source: 'gateway', transport: silent }} />,
  );
  return host.innerHTML;
};

describe('la note de consentement sous un vocal', () => {
  test('mon vocal, un droit manque : la note est là', async () => {
    expect(await html({ isMine: true, granted: [] })).toContain('data-voice-consent-notice');
  });

  test('le vocal d’un autre : jamais de note', async () => {
    expect(await html({ isMine: false, granted: [] })).not.toContain('data-voice-consent-notice');
  });

  test('mon vocal, transcription et traduction accordées : aucune note', async () => {
    expect(await html({ isMine: true, granted: ['data-processing', 'voice-data', 'voice-profile'] })).not.toContain('data-voice-consent-notice');
  });
});
