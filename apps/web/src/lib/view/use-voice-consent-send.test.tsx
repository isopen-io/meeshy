import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { pendingAttachmentOf } from '@/lib/send/attachments';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { ThreadComposeSendInput } from './use-thread-compose';
import { useVoiceConsentSend } from './use-voice-consent-send';

/** L'envoi du fil et l'invite au premier vocal (#16352) : elle précède le vocal, elle ne le retient jamais. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(unmountAll);
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const messageWith = (type: string | null): ThreadComposeSendInput => ({
  text: 'x',
  attachments: type === null ? [] : [pendingAttachmentOf(new File(['a'], 'piece', { type }))],
  language: 'fr',
  protection: {},
  place: null,
});

type Load = NonNullable<Parameters<typeof useVoiceConsentSend>[0]['load']>;

async function rig(params: { readonly sealed?: boolean; readonly load: Load }) {
  const sent: ThreadComposeSendInput[] = [];
  let send!: (input: ThreadComposeSendInput) => void;
  const collect = (input: ThreadComposeSendInput) => void sent.push(input);
  function Host() {
    send = useVoiceConsentSend({ send: collect, isSealed: () => params.sealed === true, announce: () => undefined, load: params.load });
    return null;
  }
  await mount(<Host />);
  return { sent, send: (input: ThreadComposeSendInput) => send(input) };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

describe('useVoiceConsentSend', () => {
  test('le vocal attend que l’invite se règle, puis part une seule fois', async () => {
    let release: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { sent, send } = await rig({ load: async () => () => asked });
    send(messageWith('audio/webm'));
    await settle();
    expect(sent).toHaveLength(0);
    release();
    await settle();
    expect(sent).toHaveLength(1);
  });

  test('l’invite en panne ne retient pas le vocal', async () => {
    const { sent, send } = await rig({ load: () => Promise.reject(new Error('chunk')) });
    send(messageWith('audio/webm'));
    await settle();
    expect(sent).toHaveLength(1);
  });

  test('sans vocal, l’envoi part aussitôt et rien ne se charge', async () => {
    let loads = 0;
    const { sent, send } = await rig({
      load: async () => {
        loads += 1;
        return () => null;
      },
    });
    send(messageWith(null));
    send(messageWith('image/jpeg'));
    expect(sent).toHaveLength(2);
    expect(loads).toBe(0);
  });

  test('conversation chiffrée de bout en bout : aucune invite, rien ne se charge', async () => {
    let loads = 0;
    const { sent, send } = await rig({
      sealed: true,
      load: async () => {
        loads += 1;
        return () => null;
      },
    });
    send(messageWith('audio/webm'));
    expect(sent).toHaveLength(1);
    expect(loads).toBe(0);
  });
});
