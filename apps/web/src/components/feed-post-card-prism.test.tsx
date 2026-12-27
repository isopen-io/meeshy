import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { TranslationRequest } from '@meeshy/shared/types/translation-request';

import type { FeedPost } from '@/lib/api/feed-pages';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { chooseContentLanguage, clearTranslationChoices } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { useContentChoices } from '@/lib/view/use-display-languages';
import { withAutomaticTranslation } from '@/test-support/automatic-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';

/**
 * **SUR LE CORPS D'UNE PUBLICATION, LE PRISME S'ANNONCE ET L'ORIGINAL S'OUVRE
 * AU GESTE** (#7141, critères 1 et 3) — la moitié qui manquait à la rangée de
 * commentaire.
 *
 * La mesure d'origine de l'issue le disait en deux lignes :
 *
 * ```
 * 2A corps du POST (espagnol, lu en fr) :: TRADUIT
 * 2B la CARTE offre-t-elle un accès au Prisme ? :: {"selecteurs":[], …}
 * ```
 *
 * Le texte était donc JUSTE et MUET : traduit sans le dire, sans aucun chemin
 * vers l'original.
 *
 * ## LE CORPUS SE LIT SUR UN RANG ≠ 1 (leçon 261)
 *
 * Publication ESPAGNOLE, traduite en ANGLAIS seulement, lecteur `['fr','en']` —
 * le français n'existe pas. La descente juste sert l'anglais (rang 2) ; un
 * résolveur arrêté au rang 1 servirait l'espagnol. Les deux textes diffèrent,
 * donc le témoin peut tomber.
 *
 * ## ET IL MESURE L'EFFET (loi 4)
 *
 * `PostCard` a déjà coûté au dépôt une zone « traductions disponibles »
 * cliquable dont le clic ne changeait RIEN (cycle 123 du `CLAUDE.md` racine).
 * L'assertion qui attrape ce défaut n'interroge ni le rang ni le prisme :
 * **cliquer change-t-il le texte lu ?**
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

const ORIGINAL_ES = 'Buenos días a todos';
const SERVI_EN = 'Good morning everyone';

const Carte = ({ post }: { readonly post: Partial<FeedPost> & { readonly content: string } }) => (
  <FeedPostCard
    model={resolveFeedCardModel(
      {
        id: 'p-prisme',
        type: 'POST',
        createdAt: '2026-09-18T11:55:00.000Z',
        author: { id: 'u-nour', displayName: 'Nour', username: 'nour' },
        ...post,
      } as FeedPost,
      { preferredLanguages: ['fr', 'en'], chosen: useContentChoices(), now: new Date('2026-09-18T12:00:00.000Z') },
    )}
  />
);

const monter = async (post: Partial<FeedPost> & { readonly content: string }): Promise<HTMLDivElement> => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(<Carte post={post} />));
  return container;
};

const SERVI_FR = 'Bonjour à tous et à toutes';
/** Traduit dans la langue de l'interface : c'est elle que l'action propose. */
const enFrancais = { content: ORIGINAL_ES, originalLanguage: 'es', translations: { fr: { text: SERVI_FR } } };

const traduit = { content: ORIGINAL_ES, originalLanguage: 'es', translations: { en: { text: SERVI_EN } } };

const corps = (host: ParentNode): string => host.querySelector('[data-feed-text]')?.textContent?.trim() ?? '';

const action = (host: ParentNode): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-content-translation] button');

describe('Le corps d’une publication traduite ANNONCE le Prisme', () => {
  test('le texte servi est celui du rang 2 — distinct de l’original', async () => {
    const host = await monter(traduit);

    expect(corps(host)).toContain(SERVI_EN);
    expect(corps(host)).not.toContain(ORIGINAL_ES);
  });

  test('la carte porte « Voir l’original »', async () => {
    const host = await monter(enFrancais);

    expect(action(host)?.textContent).toBe('Voir l’original');
  });

  /** LE CONTRE-TÉMOIN — sans lui, le cas ci-dessus verdirait sur une action
      posée inconditionnellement, qui mentirait sur toute publication non
      enFrancaise. */
  test('une publication NON enFrancaise n’annonce rien', async () => {
    const host = await monter({ content: 'Bonjour à tous', originalLanguage: 'fr', translations: {} });

    expect(corps(host)).toContain('Bonjour à tous');
    expect(action(host)).toBe(null);
  });
});

describe('Et l’original s’ouvre AU GESTE', () => {
  test('la toucher change le texte LU', async () => {
    const host = await monter(enFrancais);
    expect(corps(host)).toContain(SERVI_FR);

    await act(async () => action(host)?.click());

    expect(corps(host)).toContain(ORIGINAL_ES);
    expect(corps(host)).not.toContain(SERVI_FR);
  });

  test('re-cliquer revient à la langue du lecteur', async () => {
    const host = await monter(enFrancais);

    await act(async () => action(host)?.click());
    expect(corps(host)).toContain(ORIGINAL_ES);

    await act(async () => action(host)?.click());
    expect(corps(host)).toContain(SERVI_FR);
  });

  /** LA VOIX SUIT LE TEXTE — sinon un lecteur d'écran prononce l'espagnol avec
      une voix anglaise, le défaut que `lang` existe pour empêcher. */
  test('`lang` suit ce qui est RÉELLEMENT rendu, des deux côtés du geste', async () => {
    const host = await monter(enFrancais);
    const noeud = () => host.querySelector('[data-feed-text]');

    expect(noeud()?.getAttribute('lang')).toBe('fr');

    await act(async () => action(host)?.click());

    expect(noeud()?.getAttribute('lang')).toBe('es');
  });
});

/** Ce que le serveur dit d'une demande vers l'allemand, sur ce contenu. */
const versLAllemand = (target: TranslationRequest['target'], state: 'running' | 'failed'): TranslationRequest => ({
  target, sourceLanguage: 'es', targetLanguage: 'de', contentVersion: 'v1', engine: 'meeshy',
  stages: [{ kind: 'text', state }], state, failure: state === 'failed' ? 'timeout' : null,
  requestedAt: '2026-09-19T12:00:00.000Z', updatedAt: '2026-09-19T12:00:00.000Z',
});

describe('Une autre langue choisie, dont la demande échoue (#26433)', () => {
  test('le corps et la marque reviennent ensemble au réglage : elle ne propose jamais ce qu’on lit déjà', async () => {
    translationRequestStore.bind('u-moi');
    const host = await monter(enFrancais);
    await act(async () => chooseContentLanguage('p-prisme', 'de'));
    await act(async () => translationRequestStore.receive(versLAllemand({ kind: 'post', id: 'p-prisme' }, 'running')));
    expect([corps(host), action(host)?.textContent]).toEqual([ORIGINAL_ES, 'Traduction en cours…']);
    await act(async () => translationRequestStore.receive(versLAllemand({ kind: 'post', id: 'p-prisme' }, 'failed')));
    expect([corps(host), action(host)?.textContent]).toEqual([SERVI_FR, 'Voir l’original']);
    translationRequestStore.bind(null);
  });
});

describe('la bascule du texte d’une publication se fond', () => {
  test('au repos le texte est posé ; après le geste il entre en fondu', async () => {
    const host = await monter(enFrancais);
    expect(host.querySelector('[data-feed-text]')?.className).not.toContain('kit-fade-in');
    await act(async () => action(host)?.click());
    expect(host.querySelector('[data-feed-text]')?.className).toContain('kit-fade-in');
  });
});
