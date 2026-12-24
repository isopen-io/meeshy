import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { pendingAttachmentOf } from '@/lib/send/attachments';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { BeforeSend } from './use-held-send';
import { useVoiceConsentBeforeSend } from './use-voice-consent-send';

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

type Load = NonNullable<Parameters<typeof useVoiceConsentBeforeSend>[0]['load']>;
type Invite = Awaited<ReturnType<Load>>;

async function rig(params: { readonly sealed?: boolean; readonly invite: Invite }) {
  let before!: BeforeSend;
  let loads = 0;
  const isSealed = () => params.sealed === true;
  const announce = () => undefined;
  const load: Load = async () => {
    loads += 1;
    return params.invite;
  };
  function Host() {
    before = useVoiceConsentBeforeSend({ isSealed, announce, load });
    return null;
  }
  await mount(<Host />);
  return { before: (type: string) => before(pieces(type)), loads: () => loads };
}

describe('useVoiceConsentBeforeSend', () => {
  test('un vocal attend que l’invite se règle', async () => {
    const asked: boolean[] = [];
    const { before } = await rig({
      invite: ({ endToEnd }) => {
        asked.push(endToEnd);
        return Promise.resolve();
      },
    });
    const waiting = before('audio/webm');
    expect(waiting).not.toBeNull();
    await waiting;
    expect(asked).toEqual([false]);
  });

  test('une fois l’invite chargée, un accord déjà connu n’attend plus rien', async () => {
    const { before, loads } = await rig({ invite: () => null });
    await before('audio/webm');
    expect(before('audio/webm')).toBeNull();
    expect(loads()).toBe(1);
  });

  test('sans vocal, rien n’attend et rien ne se charge', async () => {
    const { before, loads } = await rig({ invite: () => null });
    expect(before('image/jpeg')).toBeNull();
    expect(loads()).toBe(0);
  });

  test('conversation chiffrée de bout en bout : aucune invite, rien ne se charge', async () => {
    const { before, loads } = await rig({ sealed: true, invite: () => Promise.resolve() });
    expect(before('audio/webm')).toBeNull();
    expect(loads()).toBe(0);
  });
});
