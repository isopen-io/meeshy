import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import { BUILT_IN_MODELS } from '@/lib/export/message-card-models';
import type { MessageCardSubject } from '@/lib/export/message-card-subject';
import { CARD_LINKS, CARD_PALETTE_IDS, CARD_TYPEFACE_IDS } from '@/lib/export/message-card-templates';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { facetsOf, imagerSheetBench, isChecked, memoryStorage, messageSubject as subject, openedFacet, photosSubject, sectionsOf, valuesOf } from '@/test-support/imager-sheet-harness';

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

const outputsOf = (host: HTMLElement) => valuesOf(host, 'output');

describe('Style', () => {
  test('« Modèles » montre les huit maquettes, et en choisir une habille la carte de son allure et de son décor (#18673)', async () => {
    const { host, harness } = await mountSheet();
    const shown = Array.from(host.querySelectorAll('[data-export-model]')).map((node) => node.getAttribute('data-export-model'));
    expect(shown).toEqual(BUILT_IN_MODELS.map((model) => model.id));
    await tap(host, '[data-export-model="epure"]');
    const painted = harness.painted.at(-1);
    expect(painted?.template).toBe('ardoise.systeme.silence');
    expect(painted?.aspect).toBe('square');
    expect(painted?.decor).toEqual({ alignment: 'center', frame: 'border', ornament: 'none' });
  });

  test('couleurs, polices et liaisons : chaque facette porte tous ses choix, le courant allumé', async () => {
    const { host } = await mountSheet();
    await openFacet(host, 'palette');
    expect(valuesOf(host, 'palette')).toEqual([...CARD_PALETTE_IDS]);
    expect(isChecked(host, 'palette', 'aurore')).toBe(true);
    await openFacet(host, 'typeface');
    expect(valuesOf(host, 'typeface')).toEqual([...CARD_TYPEFACE_IDS]);
    await openFacet(host, 'connector');
    expect(valuesOf(host, 'link')).toEqual([...CARD_LINKS]);
    expect([isChecked(host, 'link', 'orbite'), isChecked(host, 'link', 'bulles')]).toEqual([true, false]);
  });

  test('chaque case de liaison montre sa liaison posée sur la palette de la carte (#18809)', async () => {
    const { host } = await mountSheet();
    await openFacet(host, 'connector');
    const drawings = CARD_LINKS.map((link) => {
      const sketch = host.querySelector(`[data-export-link="${link}"] [data-link-sketch="${link}"]`);
      expect(sketch?.querySelector('svg')?.childElementCount ?? 0).toBeGreaterThanOrEqual(4);
      expect((sketch as HTMLElement | null)?.style.background ?? '').toContain('linear-gradient');
      return sketch?.innerHTML ?? '';
    });
    expect(new Set(drawings).size).toBe(CARD_LINKS.length);
  });

  test('changer une dimension garde les deux autres et repeint la carte', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'connector');
    await tap(host, '[data-export-link="bulles"]');
    await openFacet(host, 'palette');
    await tap(host, '[data-export-palette="neige"]');
    await openFacet(host, 'typeface');
    await tap(host, '[data-export-typeface="didone"]');
    expect(harness.painted.map((input) => input.template)).toEqual(['aurore.rond.orbite', 'aurore.rond.bulles', 'neige.rond.bulles', 'neige.didone.bulles']);
  });

  test('une maquette ne propose que ses liaisons, et le hasard garde la sienne', async () => {
    const { host, harness } = await mountSheet({ random: () => 0.5 });
    await tap(host, '[data-export-model="bulles"]');
    await openFacet(host, 'connector');
    expect(Array.from(host.querySelectorAll('[data-export-link]')).map((node) => node.getAttribute('data-export-link'))).toEqual(['bulles']);
    await tap(host, '[data-export-random]');
    expect(harness.painted.at(-1)?.template.endsWith('.bulles')).toBe(true);
  });

  test('le décor : centré, cadre et ornement sur une seule ligne', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'decor');
    await tap(host, '[data-export-decor-center]');
    await tap(host, '[data-export-decor-frame="border"]');
    await tap(host, '[data-export-decor-ornament="quoteMark"]');
    expect(harness.painted.at(-1)?.decor).toEqual({ alignment: 'center', frame: 'border', ornament: 'quoteMark' });
  });
});

describe('Contenu', () => {
  test('le titre, la date et les heures s’ajoutent à côté des éléments', async () => {
    const { host, harness } = await mountSheet();
    expect(harness.painted[0]?.title ?? null).toBeNull();
    await openFacet(host, 'parts');
    await tap(host, '[data-export-option="showConversationTitle"]');
    await tap(host, '[data-export-option="showDate"]');
    await tap(host, '[data-export-option="showTimes"]');
    const last = harness.painted.at(-1);
    expect([last?.title, last?.date]).toEqual(['Soirée de lancement', '28 septembre 2026']);
    expect(last?.reply.time ?? '').not.toBe('');
  });

  test('une conversation sans titre n’offre pas l’option du titre', async () => {
    const { host } = await mountSheet({ title: null });
    await openFacet(host, 'parts');
    expect(valuesOf(host, 'option')).toEqual(['showDate', 'showTimes']);
  });

  test('chaque auteur se masque séparément, et le filigrane reste', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'quotedName');
    await tap(host, '[data-export-identity="anonymous"]');
    expect([harness.painted.at(-1)?.quoted?.author, harness.painted.at(-1)?.reply.author]).toEqual(['Anonyme', 'Jacques']);
    await openFacet(host, 'names');
    await tap(host, '[data-export-identity="anonymous"]');
    const both = harness.painted.at(-1);
    expect([both?.quoted?.author, both?.reply.author, both?.handle]).toEqual(['Anonyme', 'Anonyme', 'jacques']);
  });

  test('sans citation, son auteur ne se règle pas ; sans nom, la signature non plus', async () => {
    const alone = await mountSheet({ subject: { ...subject, quoted: null } });
    await openFacet(alone.host, 'names');
    expect(facetsOf(alone.host)).toEqual(['parts', 'names', 'signature']);
    expect(valuesOf(alone.host, 'identity')).toEqual(['name', 'handle', 'anonymous', 'blur', 'strike', 'particles', 'hidden']);
    await tap(alone.host, '[data-export-identity="hidden"]');
    expect(alone.harness.painted.at(-1)?.reply.author).toBe('');
    expect(facetsOf(alone.host)).toEqual(['parts', 'names']);
  });

  test('flouté, barré ou en particules : le nom peint n’est jamais le vrai', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'names');
    for (const mask of ['blur', 'strike', 'particles'] as const) {
      await tap(host, `[data-export-identity="${mask}"]`);
      expect(harness.painted.at(-1)?.reply.mask).toBe(mask);
      expect(JSON.stringify(harness.painted.at(-1)?.reply)).not.toContain('Jacques');
    }
  });

  test('sans pseudo connu, « Pseudo » ne s’offre pas', async () => {
    const { host } = await mountSheet({ subject: { ...subject, reply: { ...subject.reply, handle: null } } });
    await openFacet(host, 'names');
    expect(valuesOf(host, 'identity')).not.toContain('handle');
  });

  test('une publication montre son type en icône, en mot ou les deux ; un message n’en a pas', async () => {
    expect(facetsOf((await mountSheet()).host)).not.toContain('kind');
    const { host, harness } = await mountSheet({ subject: { ...subject, kind: 'reel' } });
    expect(harness.painted[0]?.kind).toBeUndefined();
    await openFacet(host, 'kind');
    expect(valuesOf(host, 'kind-badge')).toEqual(['none', 'label', 'icon', 'full']);
    await tap(host, '[data-export-kind-badge="full"]');
    expect(harness.painted.at(-1)?.kind).toEqual({ kind: 'reel', icon: true, label: 'Réel' });
    await tap(host, '[data-export-kind-badge="icon"]');
    expect(harness.painted.at(-1)?.kind).toEqual({ kind: 'reel', icon: true, label: null });
  });

  test('le pseudo au lieu du nom, et les noms signés à la fin', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'names');
    await tap(host, '[data-export-identity="handle"]');
    await openFacet(host, 'quotedName');
    await tap(host, '[data-export-identity="handle"]');
    await openFacet(host, 'signature');
    await tap(host, '[data-export-authors-at="end"]');
    const last = harness.painted.at(-1);
    expect([last?.reply.author, last?.quoted?.author, last?.frame?.authors]).toEqual(['@jacques', '@awa', 'end']);
  });

  test('la carte part comme je la lis, ou dans une langue choisie ; une seule langue n’offre pas le choix', async () => {
    const english: MessageCardSubject = { ...subject, quoted: { author: 'Awa', text: 'Where do we meet tonight?', handle: 'awa' }, reply: { author: 'Jacques', text: 'At Lina’s, 8 pm!', handle: 'jacques' } };
    const { host, harness } = await mountSheet({ exportLanguages: { codes: ['fr', 'en'], subjectIn: (language) => (language === 'en' ? english : subject) } });
    await openFacet(host, 'language');
    expect(valuesOf(host, 'language')).toEqual(['', 'fr', 'en']);
    expect(isChecked(host, 'language', '')).toBe(true);
    await tap(host, '[data-export-language="en"]');
    expect([harness.painted.at(-1)?.quoted?.text, harness.painted.at(-1)?.reply.text]).toEqual(['Where do we meet tonight?', 'At Lina’s, 8 pm!']);
    const single = await mountSheet();
    await openSection(single.host, 'content');
    expect(facetsOf(single.host)).not.toContain('language');
  });
});

describe('Format', () => {
  test('la taille, la rotation et l’en-tête — ce dernier seulement s’il est peint', async () => {
    const { host, harness } = await mountSheet();
    expect(harness.painted[0]?.aspect).toBe('auto');
    await openFacet(host, 'aspect');
    expect(valuesOf(host, 'aspect')).toEqual(['auto', 'story', 'portrait', 'square', 'landscape']);
    await tap(host, '[data-export-aspect="landscape"]');
    expect(isChecked(host, 'aspect', 'landscape')).toBe(true);
    await openFacet(host, 'tilt');
    await tap(host, '[data-export-tilt="left"]');
    expect([harness.painted.at(-1)?.aspect, harness.painted.at(-1)?.frame?.tilt]).toEqual(['landscape', 'left']);
    expect(facetsOf(host)).not.toContain('header');
    await openFacet(host, 'parts');
    await tap(host, '[data-export-option="showDate"]');
    await openFacet(host, 'header');
    await tap(host, '[data-export-header="letters"]');
    expect(harness.painted.at(-1)?.frame?.header).toBe('letters');
  });
});

describe('Médias', () => {
  const withVideo: MessageCardSubject = {
    ...subject,
    media: [
      { id: 'v', card: { kind: 'video', width: 1920, height: 1080 }, url: '/v.mp4', mimeType: 'video/mp4', posterUrl: '/v.jpg' },
      { id: 'i', card: { kind: 'image', width: 800, height: 600 }, url: '/i.jpg', mimeType: 'image/jpeg', posterUrl: null },
    ],
  };
  const withVoice: MessageCardSubject = {
    ...subject,
    media: [{ id: 'a', card: { kind: 'audio', durationMs: 8000, name: 'note.m4a', peaks: [1, 2, 3] }, url: '/a.m4a', mimeType: 'audio/mp4', posterUrl: null }],
  };
  const withThree = photosSubject('p1', 'p2', 'p3');

  test('la section n’apparaît que si la carte porte un média', async () => {
    expect(sectionsOf((await mountSheet()).host)).not.toContain('media');
    expect(sectionsOf((await mountSheet({ subject: withVideo })).host)).toContain('media');
  });

  test('les médias partent dans la carte ; leurs pixels arrivent ensuite et la carte se repeint', async () => {
    const loaded: string[][] = [];
    const bitmap = { width: 10, height: 10 } as unknown as CanvasImageSource;
    const { harness } = await mountSheet({
      subject: withVideo,
      loadSources: async (items) => {
        loaded.push(items.map((item) => item.id));
        return { sources: [bitmap, null], failed: [], dispose: () => undefined };
      },
    });
    await mounter.settle();
    expect(loaded).toEqual([['v', 'i']]);
    expect(harness.painted[0]?.media?.map((item) => item.kind)).toEqual(['video', 'image']);
    expect(harness.painted.length).toBeGreaterThanOrEqual(2);
  });

  test('« Imager rapide » attend les pixels des médias : jamais une carte aux cadres vides', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { harness } = await mountSheet({
      subject: withVideo,
      quick: true,
      loadSources: async () => {
        await gate;
        return { sources: [null, null], failed: [], dispose: () => undefined };
      },
    });
    await mounter.settle();
    expect(harness.delivered).toEqual([]);
    (release as (() => void) | null)?.();
    await mounter.settle();
    await mounter.settle();
    expect(harness.delivered).toHaveLength(1);
  });

  test('un média qui ne se charge pas le DIT, et « Réessayer » le recharge (#8901)', async () => {
    const bitmap = { width: 10, height: 10 } as unknown as CanvasImageSource;
    let attempts = 0;
    const { host, harness } = await mountSheet({
      subject: withVideo,
      loadSources: async () => {
        attempts += 1;
        return attempts === 1 ? { sources: [null, bitmap], failed: ['v'], dispose: () => undefined } : { sources: [bitmap, bitmap], failed: [], dispose: () => undefined };
      },
    });
    await mounter.settle();
    const alert = host.querySelector('[data-export-media-failed]');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('Un média n’a pas pu se charger');
    const painted = harness.painted.length;
    await tap(host, '[data-export-media-retry]');
    await mounter.settle();
    expect(attempts).toBe(2);
    expect(host.querySelector('[data-export-media-failed]')).toBeNull();
    expect(harness.painted.length).toBeGreaterThan(painted);
  });

  test('un chargeur qui échoue en bloc dit l’échec de chaque média visuel, jamais un cadre vide muet', async () => {
    const { host } = await mountSheet({ subject: withVideo, loadSources: async () => Promise.reject(new Error('offline')) });
    await mounter.settle();
    await mounter.settle();
    expect(host.querySelector('[data-export-media-failed]')?.textContent).toContain('2 médias n’ont pas pu se charger');
  });

  const withTranscribedVoice: MessageCardSubject = {
    ...subject,
    media: [
      {
        id: 'a',
        card: {
          kind: 'audio',
          durationMs: 9000,
          name: 'note.m4a',
          peaks: [1, 2, 3],
          transcript: { segments: [{ startMs: 0, endMs: 9000, text: 'Hola a todos' }] },
        },
        url: '/a.m4a',
        mimeType: 'audio/mp4',
        posterUrl: null,
      },
    ],
  };

  test('un vocal SANS transcription n’offre que le minuteur ; avec transcription, la bascule et la police de transcription', async () => {
    const plain = await mountSheet({ subject: withVoice });
    await openFacet(plain.host, 'sound');
    expect(valuesOf(plain.host, 'option')).toEqual(['showsTimer']);
    expect(valuesOf(plain.host, 'transcript-typeface')).toEqual([]);

    const { host, harness } = await mountSheet({ subject: withTranscribedVoice });
    await openFacet(host, 'sound');
    expect(valuesOf(host, 'option')).toEqual(['showsTranscript', 'showsTimer']);
    expect(valuesOf(host, 'transcript-typeface')).toEqual([...CARD_TYPEFACE_IDS]);
    await tap(host, '[data-export-transcript-typeface="affiche"]');
    expect(harness.painted.at(-1)?.transcriptTypeface).toBe('affiche');
  });

  test('la police de transcription disparaît quand la bascule de transcription est éteinte', async () => {
    const { host } = await mountSheet({ subject: withTranscribedVoice });
    await openFacet(host, 'sound');
    await tap(host, '[data-export-option="showsTranscript"]');
    expect(valuesOf(host, 'transcript-typeface')).toEqual([]);
  });

  test('pincer la réponse sur l’aperçu l’agrandit dans le format peint ; le fond ne se pince pas', async () => {
    const { host, harness } = await mountSheet({ subject: withTranscribedVoice });
    const pinch = async (selector: string, from: number, to: number) => {
      const zone = host.querySelector<HTMLElement>(selector);
      if (zone === null) throw new Error(`zone introuvable : ${selector}`);
      const event = (type: string, pointerId: number, clientX: number) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: 'touch', clientX, clientY: 100 });
      await act(async () => zone.dispatchEvent(event('pointerdown', 1, 100)));
      await act(async () => zone.dispatchEvent(event('pointerdown', 2, from)));
      await act(async () => zone.dispatchEvent(event('pointermove', 2, to)));
      await act(async () => zone.dispatchEvent(event('pointerup', 2, to)));
      await act(async () => zone.dispatchEvent(event('pointerup', 1, 100)));
      await mounter.settle();
    };
    await pinch('[data-export-part="reply"]', 200, 300);
    expect(harness.painted.at(-1)?.scales).toEqual({ reply: 2 });
    await pinch('[data-export-part="background"]', 200, 300);
    expect(harness.painted.at(-1)?.scales).toEqual({ reply: 2 });
  });

  test('« Imager rapide » ne part pas avec un média en échec : il attend « Réessayer »', async () => {
    const { host, harness } = await mountSheet({ subject: withVideo, quick: true, loadSources: async () => ({ sources: [null, null], failed: ['v', 'i'], dispose: () => undefined }) });
    await mounter.settle();
    await mounter.settle();
    expect(harness.delivered).toEqual([]);
    expect(host.querySelector('[data-export-media-retry]')).not.toBeNull();
  });

  test('le son : ses quatre représentations, au-dessus, en dessous ou en fond', async () => {
    const { host, harness } = await mountSheet({ subject: withVoice });
    await openSection(host, 'media');
    expect(facetsOf(host)).toEqual(['mediaPlace', 'sound']);
    expect(valuesOf(host, 'media-layout')).toEqual(['above', 'below', 'backdrop']);
    await openFacet(host, 'sound');
    expect(valuesOf(host, 'audio-style')).toEqual(['onde', 'spectre', 'pastille', 'etiquette']);
    await tap(host, '[data-export-audio-style="pastille"]');
    expect(harness.painted.at(-1)?.audioStyle).toBe('pastille');
  });

  test('OÙ les médias se posent et COMMENT ils s’agencent, deux facettes (#9236)', async () => {
    const { host, harness } = await mountSheet({ subject: withThree });
    await openFacet(host, 'mediaPlace');
    expect(valuesOf(host, 'media-layout')).toEqual(['above', 'below', 'left', 'right', 'backdrop']);
    expect(isChecked(host, 'media-layout', 'above')).toBe(true);
    await tap(host, '[data-export-media-layout="left"]');
    await openFacet(host, 'arrangement');
    expect(isChecked(host, 'media-arrangement', 'mosaic')).toBe(true);
    await tap(host, '[data-export-media-arrangement="hero"]');
    expect([harness.painted.at(-1)?.mediaLayout, harness.painted.at(-1)?.mediaArrangement]).toEqual(['left', 'hero']);
  });

  test('« Une seule » : « Choix » élit le visuel montré, et ne s’enregistre pas avec le format', async () => {
    const storage = memoryStorage();
    const { host, harness } = await mountSheet({ subject: withThree, storage });
    await openFacet(host, 'arrangement');
    await tap(host, '[data-export-media-arrangement="single"]');
    await openFacet(host, 'pick');
    expect(valuesOf(host, 'featured')).toEqual(['p1', 'p2', 'p3']);
    expect(isChecked(host, 'featured', 'p1')).toBe(true);
    await tap(host, '[data-export-featured="p2"]');
    expect(harness.painted.at(-1)?.featuredMedia).toBe(1);
    expect(isChecked(host, 'featured', 'p2')).toBe(true);
    await tap(host, '[data-export-menu]');
    await tap(host, '[data-export-default]');
    expect(storage.entries.get(MESSAGE_CARD_FORMAT_KEY)).not.toContain('p2');
  });

  test('en mosaïque, « Choix » retire un visuel et le remet ; le dernier reste', async () => {
    const { host, harness } = await mountSheet({ subject: withThree });
    await openFacet(host, 'pick');
    await tap(host, '[data-export-visual="p1"]');
    await tap(host, '[data-export-visual="p3"]');
    expect(harness.painted.at(-1)?.media?.length).toBe(1);
    await tap(host, '[data-export-visual="p2"]');
    expect(harness.painted.at(-1)?.media?.length).toBe(1);
    await tap(host, '[data-export-visual="p1"]');
    expect(harness.painted.at(-1)?.media?.length).toBe(2);
  });

  test('« En fond » : plus d’agencement à choisir, le visuel montré oui, son auteur jamais', async () => {
    const { host, harness } = await mountSheet({ subject: withThree });
    await openFacet(host, 'names');
    expect(host.querySelector('[data-export-option="showsMediaAuthor"]')).not.toBeNull();
    await openFacet(host, 'mediaPlace');
    await tap(host, '[data-export-media-layout="backdrop"]');
    expect(facetsOf(host)).toEqual(['mediaPlace', 'pick', 'framing']);
    await openFacet(host, 'pick');
    expect(valuesOf(host, 'featured')).toHaveLength(3);
    await openFacet(host, 'names');
    expect(host.querySelector('[data-export-option="showsMediaAuthor"]')).toBeNull();
    expect(harness.painted.at(-1)?.mediaLayout).toBe('backdrop');
  });

  test('« Auteur du média » signe chaque visuel du nom de qui l’a posté', async () => {
    const { host, harness } = await mountSheet({ subject: withThree });
    await openFacet(host, 'names');
    await tap(host, '[data-export-option="showsMediaAuthor"]');
    expect(harness.painted.at(-1)?.media?.map((item) => (item.kind === 'audio' ? null : item.credit))).toEqual(['Jacques', 'Awa', 'Jacques']);
  });

  test('un seul visuel sans auteur n’offre ni agencement, ni choix, ni auteur', async () => {
    const { host } = await mountSheet({ subject: { ...withThree, media: withThree.media.slice(0, 1).map(({ author: _author, ...item }) => item) } });
    await openSection(host, 'media');
    expect(facetsOf(host)).toEqual(['mediaPlace', 'framing']);
    await openFacet(host, 'names');
    expect(host.querySelector('[data-export-option="showsMediaAuthor"]')).toBeNull();
  });
});

describe('les sorties', () => {
  const withVideo: MessageCardSubject = {
    ...subject,
    media: [
      { id: 'v', card: { kind: 'video', width: 1920, height: 1080 }, url: '/v.mp4', mimeType: 'video/mp4', posterUrl: '/v.jpg' },
      { id: 'i', card: { kind: 'image', width: 800, height: 600 }, url: '/i.jpg', mimeType: 'image/jpeg', posterUrl: null },
    ],
  };
  const withVoice: MessageCardSubject = {
    ...subject,
    media: [{ id: 'a', card: { kind: 'audio', durationMs: 8000, name: 'note.m4a', peaks: [1, 2, 3] }, url: '/a.m4a', mimeType: 'audio/mp4', posterUrl: null }],
  };

  test('les sorties offertes suivent les médias PEINTS ; une sortie qui ne l’est plus retombe sur l’image', async () => {
    const { host, harness } = await mountSheet({ subject: withVideo });
    expect(outputsOf(host)).toEqual(['image', 'gif', 'video']);
    await tap(host, '[data-export-output="gif"]');
    await openFacet(host, 'arrangement');
    await tap(host, '[data-export-media-arrangement="single"]');
    await openFacet(host, 'pick');
    await tap(host, '[data-export-featured="i"]');
    expect(outputsOf(host)).toEqual([]);
    await tap(host, '[data-export-save]');
    expect(harness.delivered.every((name) => name.endsWith('.png'))).toBe(true);
    expect(harness.delivered).toHaveLength(1);
  });

  test('l’export animé décode la vidéo MONTRÉE, pas la première du message', async () => {
    const recorded: string[] = [];
    const twoClips: MessageCardSubject = {
      ...subject,
      media: [
        { id: 'v1', card: { kind: 'video', width: 1920, height: 1080 }, url: '/v1.mp4', mimeType: 'video/mp4', posterUrl: null },
        { id: 'i', card: { kind: 'image', width: 800, height: 600 }, url: '/i.jpg', mimeType: 'image/jpeg', posterUrl: null },
        { id: 'v2', card: { kind: 'video', width: 1920, height: 1080 }, url: '/v2.mp4', mimeType: 'video/mp4', posterUrl: null },
      ],
    };
    const { host } = await mountSheet({
      subject: twoClips,
      recordMotion: async ({ clip }) => {
        recorded.push(`${clip?.item.id}@${clip?.index}`);
        return new Blob(['v'], { type: 'video/mp4' });
      },
    });
    await openFacet(host, 'mediaPlace');
    await tap(host, '[data-export-media-layout="backdrop"]');
    await openFacet(host, 'pick');
    await tap(host, '[data-export-featured="v2"]');
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-save]');
    expect(recorded).toEqual(['v2@2']);
  });

  test('avant d’enregistrer : Image · GIF · Vidéo pour une vidéo, Image · Vidéo pour un audio, rien pour un texte', async () => {
    expect(outputsOf((await mountSheet()).host)).toEqual([]);
    expect(outputsOf((await mountSheet({ subject: withVideo })).host)).toEqual(['image', 'gif', 'video']);
    expect(outputsOf((await mountSheet({ subject: withVoice })).host)).toEqual(['image', 'video']);
  });

  test('« Vidéo » fabrique la vidéo de la carte, la livre sous son extension, et ne la refilme pas au second geste', async () => {
    const recorded: string[] = [];
    const { host, harness } = await mountSheet({
      subject: withVoice,
      delivery: 'expired',
      recordMotion: async ({ output, clip }) => {
        recorded.push(`${output}:${clip?.item.id}`);
        return new Blob(['v'], { type: 'video/mp4' });
      },
    });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-save]');
    await tap(host, '[data-export-save]');
    expect(recorded).toEqual(['video:a']);
    expect(harness.delivered.every((name) => name.endsWith('.mp4'))).toBe(true);
    expect(harness.delivered).toHaveLength(2);
  });

  test('un navigateur qui ne sait pas animer le dit, sans rien livrer', async () => {
    const { host, harness } = await mountSheet({ subject: withVideo, recordMotion: async () => null });
    await tap(host, '[data-export-output="gif"]');
    await tap(host, '[data-export-save]');
    expect(harness.delivered).toEqual([]);
    expect(harness.announced).toContain('Ce navigateur ne sait pas créer cette animation');
  });

  test('la miniature montre la carte ENTIÈRE — rien de rogné, le séparateur compris', async () => {
    const original = globalThis.IntersectionObserver;
    /* Un observateur qui voit tout : chaque vignette entre à l'écran aussitôt observée. */
    class SeeingObserver {
      constructor(private readonly callback: (entries: { readonly isIntersecting: boolean }[]) => void) {}
      observe() {
        this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    }
    globalThis.IntersectionObserver = SeeingObserver as unknown as typeof IntersectionObserver;
    try {
      const { host } = await mountSheet();
      await mounter.settle();
      await mounter.settle();
      const thumb = host.querySelector('[data-export-model] img');
      expect(thumb?.className.includes('object-contain')).toBe(true);
      expect(thumb?.className.includes('object-cover')).toBe(false);
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });
});

describe('le fond choisi et la vidéo qui défile (#18672, #18671)', () => {
  const pickFile = async (host: HTMLElement, file: File) => {
    const input = host.querySelector<HTMLInputElement>('[data-export-backdrop-file]');
    if (input === null) throw new Error('champ de fichier absent');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await mounter.settle();
    await mounter.settle();
  };

  test('une photo choisie dans « Fond » passe sous la carte, voilée ; « Retirer le fond » la retire', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'backdrop');
    expect(host.querySelector('[data-export-backdrop-pick]')?.textContent).toBe('Photo ou vidéo en fond');
    await pickFile(host, new File(['x'], 'plage.jpg', { type: 'image/jpeg' }));
    expect(harness.painted.at(-1)?.chosenBackdrop).toEqual({ video: false, veil: 0.55 });
    expect(host.querySelector('[data-export-backdrop-pick]')?.textContent).toBe('Changer le fond');
    expect(host.querySelector('[data-export-backdrop-veil]')).not.toBeNull();
    await tap(host, '[data-export-backdrop-remove]');
    expect(harness.painted.at(-1)?.chosenBackdrop).toBeUndefined();
  });

  test('un fichier qui n’est ni une photo ni une vidéo est refusé, et le dit', async () => {
    const { host, harness } = await mountSheet();
    await openFacet(host, 'backdrop');
    await pickFile(host, new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(host.querySelector('[data-export-backdrop-failed]')?.textContent).toBe('Impossible d’utiliser ce fond');
    expect(harness.painted.at(-1)?.chosenBackdrop).toBeUndefined();
  });

  test('une vidéo choisie en fond offre l’export en vidéo', async () => {
    const { host, harness } = await mountSheet();
    expect(host.querySelector('[data-export-output="video"]')).toBeNull();
    await openFacet(host, 'backdrop');
    await pickFile(host, new File(['x'], 'mer.mp4', { type: 'video/mp4' }));
    await mounter.click(host.querySelector('[data-export-output="video"]'));
    await tap(host, '[data-export-save]');
    expect(harness.films[0]?.backdropVideoUrl).toBe('blob:card');
    expect(harness.films[0]?.scrollDuration).toBeNull();
    expect(harness.delivered[0]?.endsWith('.mp4')).toBe(true);
  });

  test('une carte trop longue défile en vidéo, à la vitesse choisie, et sa durée se lit avant d’enregistrer', async () => {
    const { host, harness } = await mountSheet({ scrollHeights: { contentHeight: 1920 + 540, viewportHeight: 1920 } });
    await openSection(host, 'format');
    expect(facetsOf(host)).not.toContain('scroll');
    await tap(host, '[data-export-output="video"]');
    expect(openedFacet(host)).toBe('scroll');
    expect(host.querySelectorAll('[data-export-scroll-speed]').length).toBe(9);
    expect(host.querySelector('[data-export-scroll-speed="1"]')?.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-export-scroll-duration]')?.textContent).toContain('14');
    await mounter.click(host.querySelector('[data-export-scroll-speed="2"]'));
    expect(host.querySelector('[data-export-scroll-duration]')?.textContent).toContain('9');
    await tap(host, '[data-export-save]');
    expect(harness.films[0]?.scrollDuration).toBeCloseTo(5, 5);
    expect(harness.films[0]?.durationMs).toBeCloseTo(8500, 5);
    expect(harness.films[0]?.backdropVideoUrl).toBeNull();
  });
});
