import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import { ALL_TEMPLATE_IDS, CARD_TYPEFACE_IDS } from '@/lib/export/message-card-templates';
import { MESSAGE_CARD_USAGE_KEY } from '@/lib/export/message-card-usage';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { facetsOf, imagerSheetBench, memoryStorage, messageSubject as subject, openedFacet, sectionsOf, storedFormat } from '@/test-support/imager-sheet-harness';
import { stubReducedMotion } from '@/test-support/match-media';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const { mountSheet, tap, openFacet, openSection } = imagerSheetBench(mounter);

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadExportCardCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const previewTemplate = (host: HTMLElement): string | null => host.querySelector('[data-export-preview]')?.getAttribute('data-export-preview') ?? null;
const lineOf = (host: HTMLElement): number => host.querySelectorAll('[data-export-options]').length;

describe('l’atelier « Imagine » — un seul réglage à la fois (#25965)', () => {
  test('l’atelier est titré « Imagine »', async () => {
    const { host } = await mountSheet();
    expect(host.ownerDocument.body.textContent?.includes('Imagine')).toBe(true);
  });

  test('la carte est peinte à l’ouverture dans le template par défaut, signée du seul pseudo', async () => {
    const { host, harness } = await mountSheet();
    expect(previewTemplate(host)).toBe('aurore.rond.orbite');
    expect(harness.painted[0]?.handle).toBe('jacques');
    expect(harness.painted[0]?.quoted?.text).toBe('On se retrouve où ce soir ?');
    expect(host.textContent?.includes('Exporté par')).toBe(false);
  });

  test('il s’ouvre sur Style, Modèles, et ne montre que la ligne de la facette ouverte', async () => {
    const { host } = await mountSheet();
    expect(openedFacet(host)).toBe('models');
    expect(host.querySelector('[data-export-section="style"]')?.getAttribute('aria-selected')).toBe('true');
    expect(lineOf(host)).toBe(1);
    for (const facet of ['palette', 'typeface', 'connector', 'decor', 'backdrop', 'parts', 'names', 'signature', 'aspect', 'tilt'] as const) {
      await openFacet(host, facet);
      expect([facet, lineOf(host)]).toEqual([facet, 1]);
    }
  });

  test('un texte simple n’offre ni Médias, ni Lien, ni Liaison, ni Langue, ni En-tête', async () => {
    const { host } = await mountSheet({ subject: { ...subject, quoted: null, media: [] } });
    expect(sectionsOf(host)).toEqual(['style', 'content', 'format']);
    expect(facetsOf(host)).toEqual(['models', 'palette', 'backdrop', 'typeface', 'decor']);
    await openSection(host, 'content');
    expect(facetsOf(host)).toEqual(['parts', 'names', 'signature']);
    await openSection(host, 'format');
    expect(facetsOf(host)).toEqual(['aspect', 'tilt']);
  });

  test('rouvrir une section rend sa dernière facette', async () => {
    const { host } = await mountSheet();
    await openFacet(host, 'typeface');
    await openSection(host, 'format');
    expect(openedFacet(host)).toBe('aspect');
    await openSection(host, 'style');
    expect(openedFacet(host)).toBe('typeface');
  });

  test('la zone des réglages garde sa hauteur : une section à une seule facette rend la place de ses puces', async () => {
    const { host } = await mountSheet({ subject: { ...subject, reply: { ...subject.reply, text: 'Lis https://example.org/article' } }, storage: storedFormat({ linkForm: 'text' }) });
    const zone = () => parseInt((host.querySelector('[data-export-open-facet]') as HTMLElement).style.height, 10);
    const chips = () => (host.querySelector('[data-export-facet]') === null ? 0 : 48);
    const before = zone() + chips();
    await openSection(host, 'link');
    expect(facetsOf(host)).toEqual([]);
    expect(openedFacet(host)).toBe('linkForm');
    expect(zone() + chips()).toBe(before);
  });

  test('toucher une partie de la carte ouvre son réglage, et la signale', async () => {
    const { host } = await mountSheet({ storage: storedFormat({ showDate: true, showConversationTitle: true }) });
    expect(host.querySelector('[data-export-hint]')).not.toBeNull();
    const cases = [
      ['background', 'palette'],
      ['link', 'connector'],
      ['quote', 'typeface'],
      ['reply', 'typeface'],
      ['header', 'header'],
    ] as const;
    for (const [part, facet] of cases) {
      await tap(host, `[data-export-part="${part}"]`);
      expect([part, openedFacet(host)]).toEqual([part, facet]);
      expect(host.querySelector(`[data-export-part="${part}"]`)?.getAttribute('aria-pressed')).toBe('true');
    }
    expect(host.querySelector('[data-layer-motion]:not([data-leaving]) > [data-export-hint]')).toBeNull();
  });

  test('l’en-tête n’est une zone que s’il est peint', async () => {
    const { host } = await mountSheet();
    expect(host.querySelector('[data-export-part="header"]')).toBeNull();
    await openFacet(host, 'parts');
    await tap(host, '[data-export-option="showConversationTitle"]');
    expect(host.querySelector('[data-export-part="header"]')).not.toBeNull();
  });
});

describe('la barre : au hasard, et le menu « ⋯ »', () => {
  test('« Au hasard » tire un template parmi tous', async () => {
    const { host, harness } = await mountSheet({ random: () => 0.9999 });
    await tap(host, '[data-export-random]');
    expect(harness.painted.at(-1)?.template).toBe(ALL_TEMPLATE_IDS[ALL_TEMPLATE_IDS.length - 1] ?? '');
  });

  test('« Tous les styles » ouvre la galerie, comme le bout de la rangée des modèles', async () => {
    const { host } = await mountSheet();
    await tap(host, '[data-export-menu]');
    expect([...host.querySelectorAll('[role="menuitem"]')].length).toBe(2);
    await tap(host, '[data-export-all-styles]');
    expect(host.querySelector('[data-export-gallery-sheet]')).not.toBeNull();
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  test('« Utiliser comme format par défaut » ne s’offre que si le format diffère, l’enregistre et le dit', async () => {
    const storage = memoryStorage({ [MESSAGE_CARD_FORMAT_KEY]: JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT) });
    const { host, harness } = await mountSheet({ storage });
    await tap(host, '[data-export-menu]');
    expect(host.querySelector('[data-export-default]')).toBeNull();
    await tap(host, '[data-export-menu]');
    await openFacet(host, 'palette');
    await tap(host, '[data-export-palette="editorial"]');
    await tap(host, '[data-export-menu]');
    await tap(host, '[data-export-default]');
    expect(JSON.parse(storage.entries.get(MESSAGE_CARD_FORMAT_KEY) ?? '{}').template).toBe('editorial.rond.orbite');
    expect(harness.announced).toEqual(['Format par défaut enregistré']);
    await tap(host, '[data-export-menu]');
    expect(host.querySelector('[data-export-default]')).toBeNull();
  });

  test('la feuille s’ouvre dans le format par défaut enregistré', async () => {
    const { harness } = await mountSheet({ storage: storedFormat({ template: 'manuscrit.plume.fil', showConversationTitle: true, replyIdentity: 'anonymous' }) });
    expect(harness.painted[0]?.template).toBe('manuscrit.plume.fil');
    expect(harness.painted[0]?.title).toBe('Soirée de lancement');
    expect(harness.painted[0]?.reply.author).toBe('Anonyme');
  });

  test('la galerie montre les vraies cartes, se cherche et applique le style touché', async () => {
    const { host, harness } = await mountSheet();
    await tap(host, '[data-export-gallery]');
    expect(host.querySelector('[data-export-count]')?.getAttribute('data-export-count')).toBe(String(ALL_TEMPLATE_IDS.length));
    mounter.type(host, '[data-export-search]', 'pêche flèche');
    await mounter.settle();
    const found = Array.from(host.querySelectorAll('[data-export-gallery-template]')).map((node) => node.getAttribute('data-export-gallery-template'));
    expect(found.length).toBe(CARD_TYPEFACE_IDS.length);
    expect(found.every((id) => id?.startsWith('peche.') === true && id.endsWith('.fleche'))).toBe(true);
    await tap(host, '[data-export-gallery-template="peche.plume.fleche"]');
    expect(host.querySelector('[data-export-gallery-sheet]:not([data-leaving])')).toBeNull();
    expect(harness.painted.at(-1)?.template).toBe('peche.plume.fleche');
  });

  test('le retour et Échap referment la galerie seule : la feuille et ses réglages restent', async () => {
    const { host, harness } = await mountSheet();
    const opened = () => host.querySelector('[data-export-gallery-sheet]:not([data-leaving])') !== null;
    const leave = [
      () => window.dispatchEvent(new PopStateEvent('popstate')),
      () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })),
    ];
    for (const gesture of leave) {
      await tap(host, '[data-export-gallery]');
      expect(opened()).toBe(true);
      act(() => void gesture());
      await mounter.settle();
      expect(opened()).toBe(false);
      expect(harness.closed.count).toBe(0);
    }
  });

  test('une recherche qui ne nomme rien le dit', async () => {
    const { host } = await mountSheet();
    await tap(host, '[data-export-gallery]');
    mounter.type(host, '[data-export-search]', 'zzz');
    await mounter.settle();
    expect(host.querySelector('[data-export-gallery-empty]') !== null).toBe(true);
  });

  test('les tons filtrent la galerie : sombres ou clairs', async () => {
    const { host } = await mountSheet();
    await tap(host, '[data-export-gallery]');
    await tap(host, '[data-export-tone="light"]');
    expect(host.querySelector('[data-export-count]')?.getAttribute('data-export-count')).toBe(String(ALL_TEMPLATE_IDS.length / 2));
  });
});

describe('enregistrer et partager', () => {
  test('« Enregistrer » dépose l’image dans la galerie, l’annonce, compte le template et referme', async () => {
    const storage = memoryStorage();
    const { host, harness } = await mountSheet({ delivery: 'gallery', storage });
    await tap(host, '[data-export-save]');
    expect(harness.delivered.length).toBe(1);
    expect(harness.delivered[0]?.endsWith('.png')).toBe(true);
    expect(harness.intents).toEqual(['save']);
    expect(harness.announced).toEqual(['Image enregistrée dans la galerie']);
    expect(JSON.parse(storage.entries.get(MESSAGE_CARD_USAGE_KEY) ?? '{}')).toEqual({ 'aurore.rond.orbite': 1 });
    expect(harness.closed.count).toBe(1);
  });

  test('une feuille de partage fermée garde la carte ouverte, et ne compte rien', async () => {
    const storage = memoryStorage();
    const { host, harness } = await mountSheet({ delivery: 'cancelled', storage });
    await tap(host, '[data-export-save]');
    expect(harness.announced).toEqual(['Export annulé']);
    expect(harness.closed.count).toBe(0);
    expect(storage.entries.has(MESSAGE_CARD_USAGE_KEY)).toBe(false);
  });

  test('une carte qui ne se peint pas le dit, et n’offre rien à enregistrer', async () => {
    const { host } = await mountSheet({ paintFails: true });
    expect(host.querySelector('[data-export-failed]') !== null).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[data-export-save]')?.getAttribute('aria-disabled')).toBe('true');
  });

  test('« Export rapide » enregistre la carte dès qu’elle est peinte, sans autre geste', async () => {
    const { harness } = await mountSheet({ storage: storedFormat({ template: 'editorial.didone.guillemets', showDate: true }), quick: true });
    expect(harness.painted.map((input) => input.template)).toEqual(['editorial.didone.guillemets']);
    expect(harness.delivered.length).toBe(1);
    expect(harness.closed.count).toBe(1);
  });

  test('deux boutons à la fin : « Sauvegarder » et « Partager »', async () => {
    const { host } = await mountSheet();
    expect(host.querySelector('[data-export-save]')?.textContent).toBe('Sauvegarder');
    expect(host.querySelector('[data-export-share]')?.textContent).toBe('Partager');
  });

  test('les deux boutons sont ceux du kit : Sauvegarder à l’accent, Partager en verre, pleine largeur', async () => {
    const { host } = await mountSheet();
    const save = host.querySelector('[data-export-save]');
    const share = host.querySelector('[data-export-share]');
    expect(save?.getAttribute('data-kit-button')).toBe('');
    expect(save?.getAttribute('data-kind')).toBe('accent');
    expect(share?.getAttribute('data-kind')).toBe('glass');
    expect([save?.getAttribute('data-width'), share?.getAttribute('data-width')]).toEqual(['fill', 'fill']);
  });

  test('« Partager » ouvre la feuille du système, compte le template et referme', async () => {
    const storage = memoryStorage();
    const { host, harness } = await mountSheet({ delivery: 'shared', storage });
    await tap(host, '[data-export-share]');
    expect(harness.intents).toEqual(['share']);
    expect(harness.announced).toEqual(['Image prête']);
    expect(JSON.parse(storage.entries.get(MESSAGE_CARD_USAGE_KEY) ?? '{}')).toEqual({ 'aurore.rond.orbite': 1 });
    expect(harness.closed.count).toBe(1);
  });
});

describe('l’atelier change de vue en mouvement (#18324)', () => {
  const layerDone = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40));
    });
  const gallery = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-export-gallery-sheet]');

  test('la galerie entre en fondu ; refermée, elle s’efface, inerte, puis s’en va', async () => {
    const { host } = await mountSheet();
    await tap(host, '[data-export-gallery]');
    expect(gallery(host)?.hasAttribute('data-layer-motion')).toBe(true);
    expect(gallery(host)?.hasAttribute('data-leaving')).toBe(false);
    await tap(host, '[data-export-gallery-close]');
    expect(gallery(host)?.hasAttribute('data-leaving')).toBe(true);
    expect(gallery(host)?.hasAttribute('inert')).toBe(true);
    await layerDone();
    expect(gallery(host)).toBeNull();
  });

  test('pendant que la galerie s’efface, le retour est à la feuille', async () => {
    const { host, harness } = await mountSheet();
    await tap(host, '[data-export-gallery]');
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    expect(gallery(host)?.hasAttribute('data-leaving')).toBe(true);
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    expect(harness.closed.count).toBe(1);
  });

  test('les réglages d’une autre facette arrivent en fondu, à hauteur constante', async () => {
    const { host } = await mountSheet();
    const before = host.querySelector<HTMLElement>('[data-export-open-facet]');
    await openFacet(host, 'typeface');
    const after = host.querySelector<HTMLElement>('[data-export-open-facet]');
    expect(after).not.toBe(before);
    expect(after?.hasAttribute('data-layer-motion')).toBe(true);
    expect(after?.style.height).toBe(before?.style.height ?? '');
  });

  test('le mot posé sur l’aperçu s’efface au premier toucher, sans rien intercepter', async () => {
    const { host } = await mountSheet();
    await tap(host, '[data-export-part="background"]');
    const layer = host.querySelector('[data-export-hint]')?.closest('[data-layer-motion]');
    expect(layer?.hasAttribute('data-leaving')).toBe(true);
    expect(layer?.hasAttribute('inert')).toBe(true);
    await layerDone();
    expect(host.querySelector('[data-export-hint]')).toBeNull();
  });

  test('sous « Réduire les animations », la galerie part tout de suite', async () => {
    const rendre = stubReducedMotion(true);
    try {
      const { host } = await mountSheet();
      await tap(host, '[data-export-gallery]');
      await tap(host, '[data-export-gallery-close]');
      expect(gallery(host)).toBeNull();
    } finally {
      rendre();
    }
  });
});
