import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { pendingAttachmentOf } from '@/lib/send/attachments';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { BeforeSend } from './use-held-send';
import { useVoiceConsentBeforeSend, type LiveVoiceInvite } from './use-voice-consent-send';

/** L'invite au premier vocal (#16352) : ce qui l'attend, et ce qui n'attend rien. */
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

const pieces = (type: string) => [pendingAttachmentOf(new File(['a'], 'piece', { type }))];

async function rig(params: { readonly sealed?: boolean; readonly broken?: boolean } = {}) {
  let sut!: BeforeSend;
  const seen = { loads: 0, warmed: 0, asked: 0 };
  const isSealed = () => params.sealed === true;
  const announce = () => undefined;
  const invite: LiveVoiceInvite = {
    warm: () => void (seen.warmed += 1),
    announceWith: () => undefined,
    before: () => {
      seen.asked += 1;
      return Promise.resolve();
    },
  };
  const load = async () => {
    seen.loads += 1;
    if (params.broken === true) throw new Error('chunk');
    return invite;
  };
  function Host() {
    sut = useVoiceConsentBeforeSend({ isSealed, announce, load });
    return null;
  }
  await mount(<Host />);
  const warm = async () => {
    sut.warm();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { seen, warm, settle: () => sut.settle(pieces('audio/webm')) };
}

describe('useVoiceConsentBeforeSend', () => {
  test('un vocal se prépare : l’invite se charge et lit d’avance, puis se pose à l’envoi', async () => {
    const { seen, warm, settle } = await rig();
    await warm();
    expect(settle()).not.toBeNull();
    expect(seen).toEqual({ loads: 1, warmed: 1, asked: 1 });
  });

  test('l’invite pas encore chargée, ou introuvable, ne retient jamais l’envoi', async () => {
    const cold = await rig();
    expect(cold.settle()).toBeNull();
    const broken = await rig({ broken: true });
    await broken.warm();
    expect(broken.settle()).toBeNull();
  });

  test('conversation chiffrée de bout en bout : rien ne se charge, rien ne se demande', async () => {
    const { seen, warm, settle } = await rig({ sealed: true });
    await warm();
    expect(settle()).toBeNull();
    expect(seen).toEqual({ loads: 0, warmed: 0, asked: 0 });
  });
});
