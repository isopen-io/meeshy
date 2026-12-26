import { describe, expect, test } from 'bun:test';

import type { SuggestedReplyCandidate, SuggestedReplyThreadItem, SuggestedReplyWitness } from '@meeshy/shared/types/suggested-replies';
import { acceptSuggestedReplies, planSuggestedReplies } from '@meeshy/shared/utils/suggested-replies/index';

import { SUGGESTED_REPLIES_DEADLINE_MS, createSuggestedRepliesCoordinator, type SuggestedRepliesInput } from './coordinator';
import type { SuggestedReplyEngine } from './engine';

const MODEL: readonly SuggestedReplyCandidate[] = [
  { stance: 'positive', text: 'Oui, avec plaisir' },
  { stance: 'neutral', text: 'Je regarde et je te dis' },
  { stance: 'negative', text: 'Pas cette fois' },
];

const incoming = (over: Partial<SuggestedReplyThreadItem> = {}): SuggestedReplyThreadItem => ({
  id: 'm1',
  role: 'other',
  speaker: 'u-awa',
  text: 'Tu viens au cinéma ce soir ?',
  language: 'fr',
  kind: 'text',
  ...over,
});

const input = (over: Partial<SuggestedRepliesInput> = {}): SuggestedRepliesInput => ({
  scope: 'c1|none',
  items: [incoming()],
  witness: {},
  now: 1_000,
  readerLanguage: 'fr',
  enabled: true,
  composerEmpty: true,
  anchorDisplayed: true,
  readOnly: false,
  isGroup: false,
  ...over,
});

/** Le plancher que la loi rend pour cette entrée, sans modèle. */
const floorOf = (value: SuggestedRepliesInput) => {
  const plan = planSuggestedReplies(value);
  if (plan.kind !== 'suggest') throw new Error(`plan silencieux : ${plan.reason}`);
  return acceptSuggestedReplies({ candidates: [], replyLanguage: plan.replyLanguage, incomingText: value.items.at(-1)?.text ?? null, floor: plan.floor });
};

type Pending = { readonly resolve: (candidates: readonly SuggestedReplyCandidate[]) => void; readonly signal: AbortSignal };

const fakeEngine = () => {
  const pending: Pending[] = [];
  const engine: SuggestedReplyEngine = {
    id: 'fake',
    generate: (_context, _language, signal) =>
      new Promise((resolve) => {
        pending.push({ resolve, signal });
      }),
  };
  return { engine, pending };
};

const fakeTimers = () => {
  let now = 0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  return {
    schedule: (run: () => void, ms: number) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    advance: (ms: number) => {
      now += ms;
      timers.filter((timer) => timer.live && timer.at <= now).forEach((timer) => {
        timer.live = false;
        timer.run();
      });
    },
  };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  const { engine, pending } = fakeEngine();
  const timers = fakeTimers();
  const coordinator = createSuggestedRepliesCoordinator({ engine, schedule: timers.schedule });
  return { coordinator, pending, timers };
};

describe('le coordinateur — UNE liste par ancre, prête ou rien', () => {
  test('rien ne se montre pendant que le modèle travaille : aucune attente dessinée', () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    expect(pending.length).toBe(1);
    expect(coordinator.row()).toBeNull();
  });

  test('le modèle arrivé à temps et accepté par la loi donne la rangée, dans la langue de réponse', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    pending[0]?.resolve(MODEL);
    await flush();
    expect(coordinator.row()).toEqual({ anchorId: 'm1', language: 'fr', replies: MODEL });
  });

  test('à l’échéance, le plancher se montre et le modèle est annulé ; sa réponse tardive est ignorée', async () => {
    const { coordinator, pending, timers } = setup();
    coordinator.update(input());
    timers.advance(SUGGESTED_REPLIES_DEADLINE_MS);
    const floor = floorOf(input());
    expect(floor?.length).toBeGreaterThanOrEqual(2);
    expect(coordinator.row()?.replies).toEqual(floor ?? []);
    expect(pending[0]?.signal.aborted).toBe(true);
    pending[0]?.resolve(MODEL);
    await flush();
    expect(coordinator.row()?.replies).toEqual(floor ?? []);
  });

  test('une sortie du modèle que la loi refuse (chiffres, lien) laisse le plancher', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    pending[0]?.resolve([
      { stance: 'positive', text: 'Oui à 18h' },
      { stance: 'neutral', text: 'Regarde www.cine.fr' },
      { stance: 'negative', text: 'Tu viens au cinéma ce soir ?' },
    ]);
    await flush();
    expect(coordinator.row()?.replies).toEqual(floorOf(input()) ?? []);
  });

  test('la première frappe annule la génération en cours ; rien ne se montre', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    coordinator.update(input({ composerEmpty: false }));
    expect(pending[0]?.signal.aborted).toBe(true);
    pending[0]?.resolve(MODEL);
    await flush();
    expect(coordinator.row()).toBeNull();
  });

  test('une rangée prête s’efface à la frappe et revient, la même, quand le champ est vidé', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    pending[0]?.resolve(MODEL);
    await flush();
    const shown = coordinator.row();
    coordinator.update(input({ composerEmpty: false }));
    expect(coordinator.row()).toBeNull();
    coordinator.update(input());
    expect(coordinator.row()).toBe(shown);
    expect(pending.length).toBe(1);
  });

  test('une seule rangée par ancre : de nouveaux rendus ne la changent pas et ne relancent rien', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    pending[0]?.resolve(MODEL);
    await flush();
    const shown = coordinator.row();
    coordinator.update(input({ now: 2_000 }));
    coordinator.update(input({ items: [incoming({ id: 'old', text: 'Coucou' }), incoming()] }));
    expect(coordinator.row()).toBe(shown);
    expect(pending.length).toBe(1);
  });

  test('rien quand le dernier message est le mien : aucune génération', () => {
    const { coordinator, pending } = setup();
    coordinator.update(input({ items: [incoming(), incoming({ id: 'm2', role: 'me', speaker: 'u-me', text: 'Oui !' })] }));
    expect(pending.length).toBe(0);
    expect(coordinator.row()).toBeNull();
  });

  test('une nouvelle ancre annule la précédente et repart', async () => {
    const { coordinator, pending } = setup();
    coordinator.update(input());
    pending[0]?.resolve(MODEL);
    await flush();
    coordinator.update(input({ items: [incoming(), incoming({ id: 'm2', text: 'Merci pour hier !' })] }));
    expect(coordinator.row()).toBeNull();
    expect(pending.length).toBe(2);
  });

  test('le départ du fil et le changement de régime de chiffrement annulent et oublient', async () => {
    const left = setup();
    left.coordinator.update(input());
    left.coordinator.dispose();
    expect(left.pending[0]?.signal.aborted).toBe(true);

    const regime = setup();
    regime.coordinator.update(input());
    regime.pending[0]?.resolve(MODEL);
    await flush();
    regime.coordinator.update(input({ scope: 'c1|e2ee' }));
    expect(regime.pending.length).toBe(2);
    expect(regime.coordinator.row()).toBeNull();
  });

  test('un flou du contexte re-voilé emporte la rangée, qui ne revient pas pour cette ancre', async () => {
    const { coordinator, pending } = setup();
    const items = [incoming({ id: 'secret', text: 'Le film commence tôt', blurred: true }), incoming()];
    const revealed: SuggestedReplyWitness = { revealed: ['secret'] };
    coordinator.update(input({ items, witness: revealed }));
    pending[0]?.resolve(MODEL);
    await flush();
    expect(coordinator.row()).not.toBeNull();
    coordinator.update(input({ items, witness: {} }));
    expect(coordinator.row()).toBeNull();
    coordinator.update(input({ items, witness: {} }));
    expect(pending.length).toBe(1);
  });

  test('l’échéance la plus proche du contexte emporte la rangée', async () => {
    const { coordinator, pending, timers } = setup();
    const items = [incoming({ nature: 'timed-flame', expiresAt: 1_000 + 30_000 })];
    coordinator.update(input({ items, witness: { displayed: ['m1'] } }));
    pending[0]?.resolve(MODEL);
    await flush();
    expect(coordinator.row()).not.toBeNull();
    timers.advance(30_000);
    expect(coordinator.row()).toBeNull();
  });

  test('les abonnés sont prévenus quand la rangée paraît puis disparaît', async () => {
    const { coordinator, pending } = setup();
    let calls = 0;
    const stop = coordinator.subscribe(() => {
      calls += 1;
    });
    coordinator.update(input());
    pending[0]?.resolve(MODEL);
    await flush();
    coordinator.update(input({ composerEmpty: false }));
    stop();
    expect(calls).toBe(2);
  });
});
