import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { TALKIE_CLIENT_EVENTS, TALKIE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/talkie-event-names';

import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';
import type { WatchRealtime } from '@/lib/api/watch-realtime';
import { PHONE_REACHABILITY_STATES_QUERY_KEY } from '@/lib/phone-reachability/phone-reachability-live';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import type { SocketClient } from '@/lib/net/socket';
import type { TalkieCaptureFactory, TalkieVoiceCopy } from '@/lib/talkie/talkie-sender';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileTalkieRow, ProfileTalkieRowView } from './user-profile-talkie';

/**
 * PARLER EN TALKIE DEPUIS LA FICHE D'UN PROCHE (#16641) — le bouton existe dès
 * Proche, là où le navigateur encode l'AAC ; on maintient, on parle, on relâche.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

const PROCHE = '64b000000000000000000001';
const noop = () => undefined;

const link = (effectiveLevel: RelationLink['effectiveLevel']): RelationLink => ({
  userId: PROCHE,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 3, needed: 4, missing: [] },
  eligibleFor: null,
});

const view = (
  props: { readonly supported?: boolean; readonly phase?: 'idle' | 'starting' | 'talking' | 'recording-copy'; readonly waking?: boolean; readonly voiceMessage?: boolean } = {},
) =>
  renderToStaticMarkup(
    <ProfileTalkieRowView
      language="fr"
      name="Ada"
      supported={props.supported ?? true}
      phase={props.phase ?? 'idle'}
      waking={props.waking ?? false}
      voiceMessage={props.voiceMessage ?? false}
      onPress={noop}
      onRelease={noop}
    />,
  );

describe('ProfileTalkieRowView', () => {
  test('le bloc n’a ni fond ni enveloppe : au repos, aucun spectre (#24075)', () => {
    const html = view();
    const row = /<div data-talkie-row=""[^>]*>/.exec(html)?.[0] ?? '';
    expect(row).not.toContain('background');
    expect(row).not.toContain('px-3.5');
    expect(html).not.toContain('data-talkie-field');
  });

  test('tant que je parle, le spectre de ma voix occupe tout le bloc, né du bouton, muet au lecteur d’écran', () => {
    (['starting', 'talking', 'recording-copy'] as const).forEach((phase) => {
      const html = view({ phase });
      expect(html).toContain('data-talkie-field=""');
      expect(html).toMatch(/<span aria-hidden="true" data-talkie-field="" class="talkie-field"[^>]*--talkie-field-origin:50% 100%/);
      expect(html).toContain('<canvas class="talkie-field__canvas"');
    });
  });

  test('au repos : « Maintenir pour parler », nommé pour le lecteur d’écran avec le geste clavier', () => {
    const html = view();
    expect(html).toContain('Maintenir pour parler');
    expect(html).toContain('aria-label="Maintenir pour parler à Ada — au clavier, gardez Espace enfoncé"');
    expect(html).toContain('aria-pressed="false"');
  });

  test('pendant la prise de parole : « Vous parlez à Ada… », annoncé', () => {
    const html = view({ phase: 'talking' });
    expect(html).toContain('Vous parlez à Ada…');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-pressed="true"');
  });

  test('un destinataire réveillé par push : « Réveil de Ada… » (#17144)', () => {
    const html = view({ phase: 'talking', waking: true });
    expect(html).toContain('Réveil de Ada…');
    expect(html).not.toContain('Vous parlez à Ada…');
  });

  test('le (i) est un bouton de 48 px, nommé et fermé au repos', () => {
    const html = view();
    expect(html).toContain('data-talkie-info=""');
    expect(html).toContain('aria-label="À propos du talkie d’urgence"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('width:48px;height:48px');
    expect(html).not.toContain('extrême urgence');
  });

  test('téléphone injoignable (#20241) : « Laisser un message vocal », nommé pour le lecteur d’écran', () => {
    const html = view({ voiceMessage: true });
    expect(html).toContain('Laisser un message vocal');
    expect(html).toContain('aria-label="Laisser un message vocal à Ada"');
    expect(html).toContain('Le téléphone de Ada est injoignable');
    expect(html).not.toContain('Maintenir pour parler');
    expect(html).not.toContain('sans décrocher');
  });

  test('téléphone injoignable, pendant l’enregistrement : « Enregistrement du message vocal… »', () => {
    const html = view({ voiceMessage: true, phase: 'recording-copy' });
    expect(html).toContain('Enregistrement du message vocal…');
    expect(html).not.toContain('Le talkie ne passe pas');
  });

  test('navigateur sans AAC : AUCUN bouton, le message vocal est proposé', () => {
    const html = view({ supported: false });
    expect(html).not.toContain('data-talkie-send');
    expect(html).toContain('envoyez plutôt un message vocal');
  });
});

function harness(ack: unknown) {
  const emitted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const fire = (event: string, payload: unknown): void => {
    for (const handler of listeners.get(event) ?? []) handler(payload);
  };
  const socket: SocketClient = {
    connected: true,
    connect: noop,
    disconnect: noop,
    on: (event, handler) => {
      listeners.set(event, [...(listeners.get(event) ?? []), handler as (payload: unknown) => void]);
    },
    off: (event, handler) => {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((candidate) => candidate !== (handler as (payload: unknown) => void)),
      );
    },
    emit: (event, payload) => {
      emitted.push({ event, payload });
    },
    emitWithAck: async (event, payload) => {
      emitted.push({ event, payload });
      return ack;
    },
  };
  const watch: WatchRealtime = (watcher) => watcher(socket);
  const capture: TalkieCaptureFactory = async ({ onFrame }) => {
    onFrame(new Uint8Array([0xff, 0xf1, 7]), 21);
    return { stop: async () => undefined };
  };
  const copies: TalkieVoiceCopy[] = [];
  const transport = (async () => ({ ok: true, data: null })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, data: appQueryClient.getQueryData(RELATION_LINKS_QUERY_KEY) ?? [] })) as HttpTransport['request'];
  const notices: string[] = [];
  const tones: boolean[] = [];
  const row = (
    <ProfileTalkieRow
      language="fr"
      person={{ id: PROCHE, username: 'ada', displayName: 'Ada', avatar: null }}
      onNotice={(message, failed) => {
        notices.push(message);
        tones.push(failed);
      }}
      deps={{ source: 'gateway', transport }}
      watch={watch}
      capture={capture}
      supported={async () => true}
      copier={async (copy) => {
        copies.push(copy);
        return true;
      }}
    />
  );
  return { row, emitted, notices, tones, copies, fire };
}

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const press = async (node: HTMLElement) => {
  const button = node.querySelector<HTMLButtonElement>('[data-talkie-send]');
  await act(async () => {
    button?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  await settle();
  await settle();
};

const release = async (node: HTMLElement) => {
  const button = node.querySelector<HTMLButtonElement>('[data-talkie-send]');
  await act(async () => {
    button?.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
  });
  await settle();
  await settle();
};

describe('ProfileTalkieRow', () => {
  test('absent sous Proche : un Ami n’a pas le talkie', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('FRIEND')]);
    const { row } = harness({ success: true });
    const node = await mount(row);
    await settle();
    expect(node.querySelector('[data-talkie-send]')).toBeNull();
  });

  test('dès Proche : maintenir Espace ouvre talkie:start vers ce Proche', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { row, emitted } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    expect(node.querySelector('[data-talkie-send]')).not.toBeNull();
    await press(node);
    expect(emitted[0]).toEqual({ event: TALKIE_CLIENT_EVENTS.TALKIE_START, payload: { toUserId: PROCHE, codec: 'aac-adts' } });
    expect(node.textContent).toContain('Vous parlez à Ada…');
  });

  test('la limite servie par la passerelle coupe à quinze secondes : l’avis dit quinze, comme une information', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    // Une passerelle ancienne sert encore 30 000 ms : l’émetteur borne à 15 s,
    // et l’avis doit donc dire quinze, pas trente.
    const { row, emitted, notices, tones, fire } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    await press(node);
    expect(node.textContent).toContain('Vous parlez à Ada…');
    await act(async () => {
      fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, { talkieId: 'a'.repeat(24), fromUserId: 'me', toUserId: PROCHE, reason: 'limit', endedAt: '2026-11-07T10:00:15.000Z' });
    });
    await settle();
    await settle();
    expect(notices).toEqual(['Quinze secondes au plus : votre voix est partie.']);
    expect(tones).toEqual([false]);
    expect(node.querySelector('[data-talkie-send]')).not.toBeNull();
    expect(emitted.filter((entry) => entry.event === TALKIE_CLIENT_EVENTS.TALKIE_END)).toEqual([]);
  });

  test('une prise de parole coupée reste une erreur sur la fiche, contrairement à la limite', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { row, notices, tones, fire } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 15_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    await press(node);
    await act(async () => {
      fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, { talkieId: 'a'.repeat(24), fromUserId: 'me', toUserId: PROCHE, reason: 'cut', endedAt: '2026-11-07T10:00:05.000Z' });
    });
    await settle();
    await settle();
    expect(notices).toEqual(['Le talkie n’a pas pu partir.']);
    expect(tones).toEqual([true]);
  });

  test('TALKIE_NOT_ALLOWED retire le bouton, sans rien dire', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('BLOOD')]);
    const { row, notices } = harness({ success: false, error: 'x', code: 'TALKIE_NOT_ALLOWED' });
    const node = await mount(row);
    await settle();
    await press(node);
    expect(node.querySelector('[data-talkie-send]')).toBeNull();
    expect(notices).toEqual([]);
  });

  test('un blocage se dit comme un repli : la voix s’enregistre, part en message vocal, et l’issue est une INFORMATION', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { row, notices, tones, copies } = harness({ success: false, error: 'x', code: 'TALKIE_BLOCKED' });
    const node = await mount(row);
    await settle();
    await press(node);
    expect(node.textContent).toContain('Le talkie ne passe pas : votre voix part en message vocal');
    expect(notices).toEqual([]);
    await release(node);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.toUserId).toBe(PROCHE);
    expect(notices).toEqual(['L’utilisateur n’est pas disponible pour un accès d’urgence. Un message sera créé et envoyé dans votre conversation la plus récente avec lui.']);
    expect(tones).toEqual([false]);
    expect(node.querySelector('[data-talkie-send]')).not.toBeNull();
  });

  test('le (i) s’ouvre au toucher et dit à qui le talkie est destiné', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { row } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    const info = node.querySelector<HTMLButtonElement>('[data-talkie-info]');
    await act(async () => {
      info?.click();
    });
    expect(info?.getAttribute('aria-expanded')).toBe('true');
    expect(node.querySelector('[data-talkie-info-text]')?.textContent).toBe(
      'Disponible pour vos très proches. À utiliser en cas d’extrême urgence : votre voix sort chez eux même si Meeshy est en arrière-plan.',
    );
  });

  test('le (i) entre en fondu et, refermé, reste le temps de sa sortie, inerte (#18320)', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    const { row } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    const info = node.querySelector<HTMLButtonElement>('[data-talkie-info]');
    await act(async () => {
      info?.click();
    });
    const text = () => node.querySelector('[data-talkie-info-text]');
    expect(text()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(text()?.hasAttribute('data-leaving')).toBe(false);
    await act(async () => {
      info?.click();
    });
    expect(info?.getAttribute('aria-expanded')).toBe('false');
    expect(text()?.hasAttribute('data-leaving')).toBe(true);
    expect(text()?.hasAttribute('inert')).toBe(true);
  });

  test('téléphone injoignable depuis cinq minutes (#20241) : le même geste laisse un message vocal dans le direct, sans talkie', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    appQueryClient.setQueryData(PHONE_REACHABILITY_STATES_QUERY_KEY, {
      [PROCHE]: { userId: PROCHE, unreachableSince: new Date(Date.now() - 10 * 60_000).toISOString(), cause: 'network', receivedAt: Date.now() },
    });
    const { row, emitted, notices, tones, copies } = harness({ success: true, data: { talkieId: 'a'.repeat(24), maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    const node = await mount(row);
    await settle();
    const button = node.querySelector<HTMLButtonElement>('[data-talkie-send]');
    expect(button?.getAttribute('aria-label')).toBe('Laisser un message vocal à Ada');
    await press(node);
    expect(emitted).toEqual([]);
    expect(node.textContent).toContain('Enregistrement du message vocal…');
    await release(node);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ toUserId: PROCHE, conversationId: null, directOnly: true });
    expect(notices).toEqual(['Parti en message vocal']);
    expect(tones).toEqual([false]);
  });

  test('un silence de moins de cinq minutes ne change rien : maintenir pour parler', async () => {
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link('CLOSE')]);
    appQueryClient.setQueryData(PHONE_REACHABILITY_STATES_QUERY_KEY, {
      [PROCHE]: { userId: PROCHE, unreachableSince: new Date(Date.now() - 60_000).toISOString(), cause: 'network', receivedAt: Date.now() },
    });
    const { row } = harness({ success: true });
    const node = await mount(row);
    await settle();
    expect(node.querySelector('[data-talkie-send]')?.getAttribute('aria-label')).toContain('Maintenir pour parler à Ada');
  });
});
