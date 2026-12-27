import { describe, expect, test } from 'bun:test';

import { createStore } from 'zustand/vanilla';

import { CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS, type ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';
import type { ConversationTranslationDisplay } from '@meeshy/shared/utils/translation-display';
import type { TranslationEngineDecision } from '@meeshy/shared/utils/translation-engine';

import type { ConversationOfferGesture } from './conversation-offer-port';
import { openConversationOfferVisit } from './conversation-offer-visit';

/**
 * LA VISITE D'UN FIL (#26427) — ce que l'hôte tient autour de la loi : les suites traduites d'un geste, la mémoire
 * de la conversation, l'horloge de la confirmation, et l'écriture que la loi demande.
 */
const MEESHY: TranslationEngineDecision = { use: 'meeshy' };

function visitOf(over: { readonly wasShown?: boolean; readonly accepts?: boolean } = {}) {
  const world = { at: 1_000, hasBand: true, shown: over.wasShown ?? false, writes: [] as ConversationTranslationDisplay[], timers: [] as { run: () => void; due: number }[] };
  const state = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));
  const visit = openConversationOfferVisit({
    state,
    hasBand: () => world.hasBand,
    wasShown: () => world.shown,
    remember: () => void (world.shown = true),
    write: async (display) => {
      world.writes.push(display);
      return over.accepts ?? true;
    },
    now: () => world.at,
    schedule: (run, delay) => {
      const timer = { run, due: world.at + delay };
      world.timers.push(timer);
      return () => void world.timers.splice(world.timers.indexOf(timer), 1);
    },
  });
  const elapse = (ms: number) => {
    world.at += ms;
    for (const timer of world.timers.filter(({ due }) => due <= world.at)) {
      world.timers.splice(world.timers.indexOf(timer), 1);
      timer.run();
    }
  };
  const translate = (suite: readonly string[], engine = MEESHY, settings: { readonly conversationDisplay?: unknown; readonly accountDisplay?: unknown } = {}) =>
    visit.translated({ suite, engine, ...settings });
  return { visit, world, elapse, translate, kind: () => state.getState().kind };
}
const offered = (over: Parameters<typeof visitOf>[0] = {}) => {
  const bench = visitOf(over);
  bench.translate(['m-1']);
  bench.translate(['m-3']);
  return bench;
};

describe('le compte des suites traduites d’un geste', () => {
  test('la première ne propose rien, la deuxième propose et la conversation s’en souvient', () => {
    const { translate, kind, world } = visitOf();
    translate(['m-1']);
    expect([kind(), world.shown]).toEqual(['none', false]);
    translate(['m-3']);
    expect([kind(), world.shown]).toEqual(['offer', true]);
  });

  test('deux messages d’une même suite comptent pour une, même si elle s’est allongée entre les deux', () => {
    const { translate, kind } = visitOf();
    translate(['m-1', 'm-2']);
    translate(['m-1', 'm-2']);
    translate(['m-0', 'm-1', 'm-2']);
    expect(kind()).toBe('none');
    translate(['m-9']);
    expect(kind()).toBe('offer');
  });

  test('un refus du moteur ne consomme pas l’offre : elle paraît au geste suivant', () => {
    const { translate, kind, world } = visitOf();
    translate(['m-1']);
    translate(['m-3'], { use: 'none', reason: 'offline' });
    expect([kind(), world.shown]).toEqual(['none', false]);
    translate(['m-5']);
    expect(kind()).toBe('offer');
  });

  test('sans bande à l’écran pour la montrer, l’occasion passe sans être consommée', () => {
    const { translate, kind, world } = visitOf();
    world.hasBand = false;
    translate(['m-1']);
    translate(['m-3']);
    expect([kind(), world.shown]).toEqual(['none', false]);
    world.hasBand = true;
    translate(['m-5']);
    expect(kind()).toBe('offer');
  });

  test('une nouvelle visite recompte depuis zéro, et une conversation déjà sollicitée ne l’est plus', () => {
    const { visit, translate, kind } = visitOf();
    translate(['m-1']);
    visit.leave();
    translate(['m-3']);
    expect(kind()).toBe('none');
    expect(offered({ wasShown: true }).kind()).toBe('none');
  });
});

describe('Activer, Annuler, et l’échéance', () => {
  test('Activer écrit le réglage de la conversation et confirme ; à l’échéance, la confirmation part et le réglage reste', () => {
    const { visit, world, kind, elapse } = offered();
    visit.tell('activate');
    expect([kind(), world.writes]).toEqual(['confirmation', ['translated']]);
    elapse(CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS - 1);
    expect(kind()).toBe('confirmation');
    elapse(1);
    expect([kind(), world.writes]).toEqual(['none', ['translated']]);
  });

  test('Annuler remet « Comme le réglage général », et plus rien n’attend', () => {
    const { visit, world, kind } = offered();
    visit.tell('activate');
    visit.tell('undo');
    expect([kind(), world.writes, world.timers.length]).toEqual(['none', ['translated', 'inherit'], 0]);
  });

  test('l’écriture refusée : la confirmation, devenue fausse, s’en va', async () => {
    const { visit, kind } = offered({ accepts: false });
    visit.tell('activate');
    expect(kind()).toBe('confirmation');
    await Promise.resolve();
    await Promise.resolve();
    expect(kind()).toBe('none');
  });

  test('le réglage tranché ailleurs retire l’offre ; l’activation, elle, garde sa confirmation', () => {
    const elsewhere = offered();
    elsewhere.visit.settingsChanged({ conversationDisplay: 'original' });
    expect(elsewhere.kind()).toBe('none');
    const here = offered();
    here.visit.tell('activate');
    here.visit.settingsChanged({ conversationDisplay: 'translated' });
    expect(here.kind()).toBe('confirmation');
  });
});

describe('une fois, sans insister', () => {
  for (const gesture of ['typed', 'sent', 'closed'] satisfies readonly ConversationOfferGesture[])
    test(`« ${gesture} » la retire, et un nouveau geste ne la ramène pas`, () => {
      const { visit, kind, translate, world } = offered();
      visit.tell(gesture);
      translate(['m-7']);
      expect([kind(), world.writes]).toEqual(['none', []]);
    });

  test('quitter le fil la retire et arrête l’horloge', () => {
    const { visit, kind, world } = offered();
    visit.tell('activate');
    visit.leave();
    expect([kind(), world.timers.length]).toEqual(['none', 0]);
  });
});
