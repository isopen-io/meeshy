import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ParticipantPermissions } from '@meeshy/shared/types/participant';

import { requestVoicemail, voicemailIntentStore } from '@/lib/calls/voicemail-offer';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { useComposerAccess } from '@/lib/send/use-composer-access';
import type { SessionState } from '@/lib/api/session';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

/**
 * **LE FIL PREND LA MESSAGERIE DEMANDÉE** (#21180) — « Laisser un message »
 * ouvre le fil de l'appel ; son composeur lance aussitôt le dictaphone pour
 * CET appel, une seule fois, et seulement s'il peut enregistrer ici.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };

afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.container?.remove();
  voicemailIntentStore.setState({ intent: null });
  Reflect.deleteProperty(globalThis, 'MediaRecorder');
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

function microphoneAsked(): { count: number } {
  const asked = { count: 0 };
  Object.defineProperty(globalThis, 'MediaRecorder', { value: class {}, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia: () => {
        asked.count += 1;
        return Promise.reject(new DOMException('micro', 'NotAllowedError'));
      },
    },
    configurable: true,
  });
  return asked;
}

const SESSION = { status: 'authenticated' } as unknown as SessionState;

function ThreadComposer({ conversationId, rights }: { readonly conversationId: string; readonly rights?: ParticipantPermissions }) {
  const access = useComposerAccess({ session: SESSION, conversationId, conversation: undefined, viewerId: 'u-caller', rights });
  return <Composer onSend={() => {}} {...access} />;
}

async function mount(node: ReactElement): Promise<void> {
  mounted.container = document.createElement('div');
  document.body.appendChild(mounted.container);
  mounted.root = createRoot(mounted.container);
  await act(async () => {
    mounted.root?.render(node);
    await Promise.resolve();
  });
}

describe('le composeur du fil et la messagerie (#21180)', () => {
  test('la demande pour CETTE conversation lance le dictaphone une fois, puis s’efface', async () => {
    const asked = microphoneAsked();
    requestVoicemail({ callId: 'call-1', conversationId: 'c-vm' });
    await mount(<ThreadComposer conversationId="c-vm" />);
    expect(asked.count).toBe(1);
    expect(voicemailIntentStore.getState().intent).toBeNull();
  });

  test('le fil d’une autre conversation ne la prend pas', async () => {
    const asked = microphoneAsked();
    requestVoicemail({ callId: 'call-1', conversationId: 'c-vm' });
    await mount(<ThreadComposer conversationId="c-autre" />);
    expect(asked.count).toBe(0);
    expect(voicemailIntentStore.getState().intent).not.toBeNull();
  });

  test('sans le droit d’envoyer un audio, la demande s’efface sans ouvrir le micro', async () => {
    const asked = microphoneAsked();
    requestVoicemail({ callId: 'call-1', conversationId: 'c-vm' });
    await mount(<ThreadComposer conversationId="c-vm" rights={{ canSendAudios: false } as ParticipantPermissions} />);
    expect(asked.count).toBe(0);
    expect(voicemailIntentStore.getState().intent).toBeNull();
  });
});
