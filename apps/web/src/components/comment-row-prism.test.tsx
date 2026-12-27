import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { type PostComment } from '@/lib/api/publication-comments';
import { chooseContentLanguage, clearTranslationChoices } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { withAutomaticTranslation } from '@/test-support/automatic-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentRow } from './comment-row';

/**
 * **SUR UN COMMENTAIRE, LE PRISME S'ANNONCE ET L'ORIGINAL S'OUVRE AU GESTE**
 * (#7141, critères 1 et 3).
 *
 * La rangée SERVAIT déjà la bonne traduction et posait `lang` — la voix était
 * juste. Mais rien ne DISAIT au lecteur qui VOIT que le texte est une
 * traduction, et **aucun geste n'ouvrait l'original**. `PrismPastille` existe
 * dans ce dépôt, documentée comme « l'indicateur discret du Prisme », servie
 * par le fil ; l'écran des publications en était la seule surface de contenu
 * traduit dépourvue — même produit, deux comportements.
 *
 * ## LE CORPUS SE LIT SUR UN RANG ≠ 1 (leçon 261)
 *
 * Au rang 1, une descente juste et un résolveur qui ne lit que le premier rang
 * rendent le MÊME verdict : le témoin ne peut pas tomber. Le commentaire est
 * donc ESPAGNOL, traduit en ANGLAIS seulement, pour un lecteur qui préfère
 * `['fr','en']` — le français n'existe pas.
 *
 * | ce qui lit | ce qu'il sert |
 * |---|---|
 * | la descente juste | **Good morning** (rang 2, `en`) |
 * | un résolveur arrêté au rang 1 | Buenos días (l'original) |
 *
 * Les deux textes DIFFÈRENT : le témoin distingue donc « le bon rang » de
 * « aucune descente ».
 *
 * ## ET IL MESURE L'EFFET, PAS L'ANNONCE (loi 4)
 *
 * Le défaut qui a coûté `PostCard` au dépôt (cycle 123 du `CLAUDE.md` racine)
 * n'était pas une pastille absente : c'était une pastille qui ANNONÇAIT une
 * langue sans la SERVIR — un contrôle inerte, pire qu'une surface non câblée.
 * L'assertion qui l'attrape n'interroge ni le rang ni le prisme : **cliquer
 * change-t-il le texte LU ?**
 */

withAutomaticTranslation();

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(async () => {
  clearTranslationChoices();
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const ORIGINAL_ES = 'Buenos días';
const SERVI_EN = 'Good morning';
const SERVI_FR = 'Bonjour';

const commentaire = (patch: Partial<PostComment> = {}): PostComment =>
  ({
    id: 'c-prisme',
    content: ORIGINAL_ES,
    createdAt: '2026-09-19T11:58:00.000Z',
    author: { id: 'u1', displayName: 'Noa Berger', username: 'noa' },
    originalLanguage: 'es',
    translations: { en: { text: SERVI_EN, translationModel: 'nllb', createdAt: '2026-09-19T11:59:00.000Z' } },
    ...patch,
  }) as PostComment;

/** Traduit dans la langue de l'interface : c'est elle que l'action propose. */
const enFrancais = (): PostComment => commentaire({ translations: { fr: { text: SERVI_FR } } });

const monter = async (comment: PostComment): Promise<HTMLDivElement> => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <ul>
        <CommentRow
          comment={comment}
          postId="p-1"
          language="fr"
          preferredLanguages={['fr', 'en']}
          locale="fr-FR"
          now={new Date('2026-09-19T12:00:00.000Z')}
        />
      </ul>,
    ),
  );
  return container;
};

const texteLu = (host: ParentNode): string =>
  host.querySelector('[data-comment-row] p')?.textContent?.trim() ?? '';

const action = (host: ParentNode): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('[data-content-translation] button');

/** La même marque que sous un message (#26315) : « Voir l'original », puis « Voir en anglais ». */
describe('Une rangée de commentaire traduite ANNONCE le Prisme', () => {
  test('le texte servi est celui du rang 2 — et le témoin le distingue de l’original', async () => {
    const host = await monter(commentaire());

    expect(texteLu(host)).toBe(SERVI_EN);
    expect(texteLu(host)).not.toBe(ORIGINAL_ES);
  });

  test('la rangée porte « Voir l’original »', async () => {
    const host = await monter(enFrancais());

    expect(action(host)?.textContent).toBe('Voir l’original');
  });

  /** LE CONTRE-TÉMOIN — une rangée non traduite n'annonce rien. */
  test('une rangée NON traduite n’annonce rien : il n’y a pas de traduction à dire', async () => {
    const host = await monter(commentaire({ originalLanguage: 'fr', content: 'Bonjour', translations: {} }));

    expect(texteLu(host)).toBe('Bonjour');
    expect(action(host)).toBe(null);
  });
});

describe('Et l’original s’ouvre AU GESTE — c’est l’effet qui est mesuré, pas l’annonce', () => {
  test('« Voir l’original » change le texte LU', async () => {
    const host = await monter(enFrancais());
    expect(texteLu(host)).toBe(SERVI_FR);

    await act(async () => action(host)?.click());

    expect(texteLu(host)).toBe(ORIGINAL_ES);
  });

  test('la toucher de nouveau revient à la traduction — le geste est réversible', async () => {
    const host = await monter(enFrancais());

    await act(async () => action(host)?.click());
    expect(texteLu(host)).toBe(ORIGINAL_ES);

    await act(async () => action(host)?.click());
    expect(texteLu(host)).toBe(SERVI_FR);
  });

  /**
   * LA VOIX SUIT LE TEXTE. `lang` disait la langue SERVIE ; si le geste ouvre
   * l'original sans le corriger, un lecteur d'écran prononce l'espagnol avec
   * une voix anglaise — le défaut que `lang` existe pour empêcher, déplacé
   * d'un cran.
   */
  test('`lang` suit ce qui est RÉELLEMENT rendu, des deux côtés du geste', async () => {
    const host = await monter(enFrancais());
    const paragraphe = () => host.querySelector('[data-comment-row] p');

    expect(paragraphe()?.getAttribute('lang')).toBe('fr');

    await act(async () => action(host)?.click());

    expect(paragraphe()?.getAttribute('lang')).toBe('es');
  });
});

describe('Un commentaire VOCAL porte la même action (#16541)', () => {
  test('la piste jouée suit la version choisie', async () => {
    const host = await monter(
      commentaire({
        content: '',
        translations: {},
        media: [
          {
            id: 'pm-voice',
            mimeType: 'audio/mp4',
            fileUrl: '/voice-es.m4a',
            transcription: { text: 'Hola a todos', language: 'es' },
            translations: { fr: { type: 'audio', transcription: 'Salut tout le monde', url: '/voice-fr.m4a' } },
          } as unknown as NonNullable<PostComment['media']>[number],
        ],
      }),
    );
    const piste = () => host.querySelector('[data-comment-media] audio')?.getAttribute('src') ?? '';

    expect(piste()).toContain('voice-fr.m4a');
    await act(async () => action(host)?.click());
    expect(piste()).toContain('voice-es.m4a');
  });
});

describe('un commentaire VOCAL se lit comme le vocal d’un message (#24125)', () => {
  const vocal = () =>
    commentaire({
      content: '',
      translations: {},
      media: [
        {
          id: 'pm-voice',
          mimeType: 'audio/mp4',
          fileUrl: '/voice-es.m4a',
          duration: 2_000,
          transcription: { text: 'Hola a todos', language: 'es', segments: [{ startMs: 0, endMs: 900, text: 'Hola' }, { startMs: 900, endMs: 2_000, text: 'a todos' }] },
          translations: {
            fr: { type: 'audio', transcription: 'Salut tout le monde', url: '/voice-fr.m4a', segments: [{ startMs: 0, endMs: 700, text: 'Salut' }, { startMs: 700, endMs: 1_800, text: 'tout le monde' }] },
          },
        } as unknown as NonNullable<PostComment['media']>[number],
      ],
    });
  const transcript = (host: HTMLElement) => host.querySelector('[data-comment-media] [data-comment-transcript]');
  const segment = (host: HTMLElement, text: string) =>
    [...host.querySelectorAll<HTMLElement>('[data-comment-media] [data-karaoke]')].find((node) => node.textContent === text) ?? null;

  test('la transcription servie s’affiche sous le lecteur, dans la langue de la piste', async () => {
    const host = await monter(vocal());
    expect(transcript(host)?.textContent).toContain('Salut');
    expect(transcript(host)?.textContent).toContain('tout le monde');
    expect(transcript(host)?.getAttribute('lang')).toBe('fr');
  });

  test('choisir l’original change la piste ET le texte, et remonte un élément audio neuf', async () => {
    const host = await monter(vocal());
    const before = host.querySelector('[data-comment-media] audio');
    await act(async () => action(host)?.click());
    const after = host.querySelector('[data-comment-media] audio');
    expect(after?.getAttribute('src')).toContain('voice-es.m4a');
    expect(after).not.toBe(before);
    expect(transcript(host)?.textContent).toContain('Hola');
    expect(transcript(host)?.getAttribute('lang')).toBe('es');
  });

  test('toucher un segment y amène la lecture et la lance', async () => {
    const host = await monter(vocal());
    const audio = host.querySelector('[data-comment-media] audio') as HTMLAudioElement;
    let plays = 0;
    audio.play = () => {
      plays += 1;
      return Promise.resolve();
    };
    await act(async () => segment(host, 'tout le monde')?.click());
    expect(audio.currentTime).toBeCloseTo(0.7, 5);
    expect(plays).toBe(1);
  });
});

/** Ce que le serveur dit d'une demande vers l'allemand, sur ce contenu. */
const versLAllemand = (target: TranslationRequest['target'], state: 'running' | 'failed'): TranslationRequest => ({
  target, sourceLanguage: 'es', targetLanguage: 'de', contentVersion: 'v1', engine: 'meeshy',
  stages: [{ kind: 'text', state }], state, failure: state === 'failed' ? 'timeout' : null,
  requestedAt: '2026-09-19T12:00:00.000Z', updatedAt: '2026-09-19T12:00:00.000Z',
});

describe('Une autre langue choisie, dont la demande échoue (#26433)', () => {
  test('le texte et la marque reviennent ensemble au réglage', async () => {
    translationRequestStore.bind('u-moi');
    const host = await monter(enFrancais());
    await act(async () => chooseContentLanguage('c-prisme', 'de'));
    await act(async () => translationRequestStore.receive(versLAllemand({ kind: 'comment', id: 'c-prisme' }, 'running')));
    expect([texteLu(host), action(host)?.textContent]).toEqual([ORIGINAL_ES, 'Traduction en cours…']);
    await act(async () => translationRequestStore.receive(versLAllemand({ kind: 'comment', id: 'c-prisme' }, 'failed')));
    expect([texteLu(host), action(host)?.textContent]).toEqual([SERVI_FR, 'Voir l’original']);
    translationRequestStore.bind(null);
  });
});

describe('la bascule original ↔ traduction se fond, comme sur iOS', () => {
  test('au repos le texte est posé ; après le geste il entre en fondu', async () => {
    const host = await monter(enFrancais());
    expect(host.querySelector('[data-comment-row] p')?.className).not.toContain('kit-fade-in');
    await act(async () => action(host)?.click());
    expect(host.querySelector('[data-comment-row] p')?.className).toContain('kit-fade-in');
  });
});
