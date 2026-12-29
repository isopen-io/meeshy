import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { authorPostsInfiniteOptions } from '@/lib/api/author-posts';
import { bookmarkedPostsQuery } from '@/lib/api/bookmarked-posts';
import { communityPostsInfiniteOptions } from '@/lib/api/community-posts';
import { updateCardPost } from '@/lib/api/card-caches';
import { feedQuery } from '@/lib/api/feed';
import type { FeedPost } from '@/lib/api/feed-pages';
import { hashtagInfiniteOptions } from '@/lib/api/hashtag-posts';
import type { HttpTransport } from '@/lib/api/http';
import { postQueryOptions } from '@/lib/api/publication-detail';
import { reelsQuery } from '@/lib/api/reels';

/**
 * **TOUT ÉCRAN QUI MONTE LA CARTE OFFRE LE COMPTEUR QUI MÈNE AU FIL** (#7113).
 *
 * `FeedPostCard` ne rend le compteur de commentaires en BOUTON que si son hôte
 * porte `onComment` — sans hôte, un `<span>` inerte, et c'est juste (loi 4 :
 * un bouton sans effet mentirait). Mais cette prudence a un revers exact :
 * **un écran qui oublie de câbler le rappel ne rougit nulle part.** Il rend une
 * carte complète, bien peinte, dont le chiffre des commentaires ne fait rien —
 * et c'est précisément le défaut que cette issue nomme.
 *
 * Il a déjà été payé deux fois. `user-profile.tsx` l'a porté jusqu'à ce qu'un
 * lot de revue le voie (« la fonction MANQUAIT », doc-comment du fichier), et
 * `hashtag.tsx` — quatrième hôte de la carte, arrivé après — l'a porté
 * jusqu'ici. Aucun témoin unitaire ne pouvait l'attraper : chacun mesure la
 * carte, et la carte est irréprochable.
 *
 * C'est une garde d'INVENTAIRE, et elle ne prétend qu'à ce qu'elle mesure :
 * que tout fichier montant la carte NOMME `onComment`. Elle ne dit pas que la
 * valeur câblée est la bonne — ça, c'est le témoin de `usePostGesture`, qui
 * mesure l'adresse produite. Les deux ensemble couvrent « qui l'offre » et
 * « où il mène » ; séparément, ni l'un ni l'autre.
 *
 * Écrite sur les FICHIERS plutôt que sur une liste recopiée : une liste
 * d'écrans tenue ici serait une troisième lecture, et la plus dangereuse — le
 * cinquième hôte y manquerait par construction.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Les sources écrites à la main, hors témoins — un témoin monte la carte sans
 * hôte EXPRÈS (c'est le témoin de la loi 4), et l'exiger ici l'interdirait. */
function handWrittenSources(): readonly string[] {
  const walk = (directory: string): readonly string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return walk(path);
      if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
      return [path];
    });
  return walk(SRC);
}

/** Lues une fois, au chargement : relues par chaque témoin, elles dépassaient son délai sur une machine chargée. */
const SOURCES = handWrittenSources().map((path) => ({ path, source: readFileSync(path, 'utf8') }));

const MOUNTS_CARD = /<FeedPostCard\b/;

/** L'ouverture d'une balise auto-fermante, du `<Nom` au premier `/>` inclus.
 *  Sans `/>` délimitant, on prend le reste du fichier : le jeton se jugera
 *  sur lui, et une ouverture mal fermée ne masque pas son absence. */
function openingsOf(source: string, component: string): readonly string[] {
  const pattern = new RegExp(`<${component}\\b`, 'g');
  return [...source.matchAll(pattern)].map((match) => {
    const start = match.index ?? 0;
    const end = source.indexOf('/>', start);
    return end === -1 ? source.slice(start) : source.slice(start, end + 2);
  });
}

/** `menu` comme prop de l'ouverture : `menu={…}`, `menu={gestures.menu}` ou
 *  shorthand dans un spread (`{...(visitor ? {} : { menu })}`, `menu:` dans
 *  un objet étalé). La borne de mot exclut `menuHosted` : seul le jeton
 *  compte, pas le nom qui le contient. */
const PASSES_MENU = /\bmenu(?:\s*=|\s*:|\s*[,}])/;

function passesMenu(opening: string): boolean {
  return PASSES_MENU.test(opening);
}

describe('le compteur de commentaires est offert partout où la carte est montée', () => {
  test('chaque hôte de `FeedPostCard` câble `onComment` — aucun chiffre inerte', () => {
    const manquants = SOURCES.filter(({ source }) => MOUNTS_CARD.test(source) && !source.includes('onComment'))
      .map(({ path }) => path.slice(SRC.length + 1));

    expect(manquants).toEqual([]);
  });

  /**
   * LA CONTRE-ÉPREUVE, dans le témoin plutôt qu'à côté : sans elle, un
   * inventaire qui ne trouverait PLUS AUCUN hôte (un glob cassé, un
   * renommage du composant) rendrait la même liste vide, et cette garde
   * deviendrait verte pour toujours en ayant cessé de regarder.
   */
  test('l’inventaire VOIT bien les hôtes de la carte — une liste vide serait un inventaire mort', () => {
    const hotes = SOURCES.filter(({ source }) => MOUNTS_CARD.test(source))
      .map(({ path }) => path.slice(SRC.length + 1))
      .sort();

    expect(hotes).toEqual([
      'components/publication-detail-sheet.tsx',
      'routes/bookmarks.tsx',
      'routes/community-posts.tsx',
      'routes/feed.tsx',
      'routes/hashtag.tsx',
      'routes/post.tsx',
      'routes/user-profile-posts.tsx',
    ]);
  });
});

/**
 * **TOUT ÉCRAN QUI MONTE LA CARTE OFFRE LE BOUTON QUI REPARTAGE** (#6278 c,
 * T11) — même motif que `onComment` ci-dessus : `repostCount` ne devient un
 * bouton que si son hôte porte `onRepost` (loi 4), et l'oubli ne rougirait
 * nulle part sans cette garde d'INVENTAIRE.
 */
describe('le bouton de repartage est offert partout où la carte est montée', () => {
  test('chaque hôte de `FeedPostCard` câble `onRepost` — aucun chiffre inerte', () => {
    const manquants = SOURCES.filter(({ source }) => MOUNTS_CARD.test(source) && !source.includes('onRepost'))
      .map(({ path }) => path.slice(SRC.length + 1));

    expect(manquants).toEqual([]);
  });
});

/**
 * **TOUT ÉCRAN QUI MONTE LA CARTE LUI PASSE LE MENU « ⋯ »** (#7868, suivi de
 * #7534 § 9 Q6) — même motif que `onComment` et `onRepost` ci-dessus : sans
 * `menu`, `CardMenu` rend `null` (loi 4), et l'oubli ne rougissait nulle part.
 *
 * La fiche `routes/post.tsx` l'a porté de #7533 à #7534 alors que les quatre
 * autres hôtes le passaient — aucun témoin ne l'a vu. Cette garde mesure le
 * JETON dans l'ouverture de chaque `<FeedPostCard … />`, pas la valeur
 * câblée (déjà gardée par `use-post-gesture`) : `source.includes('menu')`
 * serait trop faible, car `ModelPostMenu`, les commentaires et `menuHosted`
 * de `post.tsx` la rendraient verte sans `menu` de prop.
 *
 * **LE VISITEUR COMPTÉ** : le jeton dans un spread conditionnel
 * (`{...(visitor ? {} : { menu })}`) ne suffit pas — à l'exécution, le
 * visiteur n'a AUCUN « ⋯ » sur la fiche, alors que les Réels lui passent
 * `menu` (`ReelsMoreMenu`, avec les gestes remplacés par `ask`) et que
 * `postMenuEntries` lui offre des entrées sûres (`open`, `copyText`,
 * `share`). La fiche passe donc `menu` sans condition, comme les Réels.
 *
 * **LA SEULE EXCEPTION TRANCHÉE** : `routes/reels.tsx` monte `<ReelPage>`
 * sans `menu` — le rail n'offre pas le « ⋯ » par décision #6484, et le menu
 * y est porté par la frame (`ReelsMoreMenu`, `menu={menu}`) ; #7535 doit
 * l'y poser. Toute autre ouverture sans `menu` rougit, et la liste des
 * exceptions ne grandit pas sans être nommée ici.
 */
describe('le menu « ⋯ » est offert partout où la carte est montée', () => {
  test('chaque ouverture de `FeedPostCard` porte `menu` — aucune carte sans « ⋯ »', () => {
    const manquants = SOURCES.flatMap(({ path, source }) =>
      openingsOf(source, 'FeedPostCard')
        .map((opening, index) => ({ opening, index }))
        .filter(({ opening }) => !passesMenu(opening))
        .map(({ index }) => `${path.slice(SRC.length + 1)} #${index + 1}`),
    );

    expect(manquants).toEqual([]);
  });

  test('la fiche passe `menu` sans condition — le visiteur a aussi son « ⋯ »', () => {
    const fiche = readFileSync(join(SRC, 'routes/post.tsx'), 'utf8');
    const ouvertures = openingsOf(fiche, 'FeedPostCard');

    expect(ouvertures).toHaveLength(1);
    // `menu={menu}` inconditionnel : un spread conditionné par `visitor`
    // laisserait le visiteur sans « ⋯ », contrairement aux Réels.
    expect(ouvertures[0]).toContain('menu={menu}');
  });

  test('seul le rail des réels monte `ReelPage` sans `menu` — la frame porte le « ⋯ »', () => {
    const sansMenu = SOURCES.flatMap(({ path, source }) =>
      openingsOf(source, 'ReelPage')
        .filter((opening) => !passesMenu(opening))
        .map(() => path.slice(SRC.length + 1)),
    );

    expect(sansMenu).toEqual(['routes/reels.tsx']);

    // La compensation est exigée sur CHAQUE frame montée, pas sur l'une
    // d'elles : une seconde `ReelsMoreMenu` sans `menu` rougirait ici.
    const frames = SOURCES.flatMap(({ source }) => openingsOf(source, 'ReelsMoreMenu'));
    expect(frames.length).toBeGreaterThanOrEqual(1);
    expect(frames.filter((opening) => !passesMenu(opening))).toEqual([]);
  });

  /**
   * LA FRAME JUSQU'AU « ⋯ » : `ReelsMoreMenu` et l'en-tête de la fiche ne
   * rendent le « ⋯ » que via `ModelPostMenu`. Garder `menu` sur l'ouverture
   * de `ReelsMoreMenu` ne suffit pas — retirer `menu` de son
   * `ModelPostMenu` intérieur ferait disparaître le « ⋯ » sans rougir.
   * Chaque `ModelPostMenu` monté en production reçoit donc `menu`, et
   * l'inventaire exact des trois montages prouve que la garde les voit.
   */
  test('chaque `ModelPostMenu` monté reçoit `menu` — la frame et la fiche jusque dans le « ⋯ »', () => {
    const manquants = SOURCES.flatMap(({ path, source }) =>
      openingsOf(source, 'ModelPostMenu')
        .map((opening, index) => ({ opening, index }))
        .filter(({ opening }) => !passesMenu(opening))
        .map(({ index }) => `${path.slice(SRC.length + 1)} #${index + 1}`),
    );

    expect(manquants).toEqual([]);

    const ouvertures = SOURCES.flatMap(({ path, source }) =>
      openingsOf(source, 'ModelPostMenu').map(() => path.slice(SRC.length + 1)),
    ).sort();

    expect(ouvertures).toEqual([
      'components/feed-post-card.tsx',
      'routes/post.tsx',
      'routes/reels.tsx',
    ]);
  });

  /**
   * LA CONTRE-ÉPREUVE, au niveau des OUVER-TURES : le test d'en-haut
   * (`manquants` vide) passerait aussi si `openingsOf` ne trouvait plus
   * rien. On exige donc que l'extraction voie encore exactement les
   * sept ouvertures, une par hôte.
   */
  test('l’inventaire des ouvertures VOIT les sept cartes — une extraction morte ne garde rien', () => {
    const ouvertures = SOURCES.flatMap(({ path, source }) =>
      openingsOf(source, 'FeedPostCard').map(() => path.slice(SRC.length + 1)),
    ).sort();

    expect(ouvertures).toEqual([
      'components/publication-detail-sheet.tsx',
      'routes/bookmarks.tsx',
      'routes/community-posts.tsx',
      'routes/feed.tsx',
      'routes/hashtag.tsx',
      'routes/post.tsx',
      'routes/user-profile-posts.tsx',
    ]);
  });
});

/**
 * **TOUT ÉCRAN QUI MONTE LA CARTE OUVRE LA PUBLICATION** (#7284), second
 * inventaire, même motif — et la raison pour laquelle il a une autre FORME que
 * celui du compteur mérite d'être dite, parce que c'est elle qui supprime le
 * défaut plutôt que de le surveiller.
 *
 * Le compteur de commentaires DÉPEND d'un rappel : sans hôte, la carte rend un
 * `<span>` inerte, et deux écrans sur quatre l'ont oublié. Le geste
 * d'ouverture, lui, n'a besoin de RIEN de l'hôte — la carte connaît
 * `model.id`, et l'adresse `/post/$post` se compose sans lui (même choix que
 * le lien du RÉEL, `FeedReelCard`, et que l'avatar qui mène au profil). Elle
 * le porte donc elle-même : **un hôte ne peut pas l'oublier, il peut seulement
 * le RETIRER**, et la seule raison légitime de le retirer est d'ÊTRE la
 * destination.
 *
 * Cette garde mesure exactement ça : `isDetail` n'est déclaré que par les
 * deux DESTINATIONS du geste — la page `routes/post.tsx` et sa feuille
 * (`components/publication-detail-sheet.tsx`, #21167 : la carte d'un contenu
 * en conversation ouvre le détail au-dessus du fil). Un autre hôte qui le recopierait — par imitation,
 * parce qu'il monte la carte « comme le détail » — rendrait une carte dont le
 * corps ne mène nulle part, et c'est le seul chemin qui reste vers le défaut
 * que #7284 nomme.
 */
describe('le geste d’ouverture est offert partout où la carte est montée', () => {
  test('seule la FICHE, page ou feuille, se déclare destination — aucun autre hôte ne retire le geste', () => {
    const retirent = SOURCES.filter(({ source }) => MOUNTS_CARD.test(source) && source.includes('isDetail'))
      .map(({ path }) => path.slice(SRC.length + 1))
      .sort();

    expect(retirent).toEqual(['components/publication-detail-sheet.tsx', 'routes/post.tsx']);
  });

  /**
   * LA CONTRE-ÉPREUVE, ici aussi : sans elle, la liste ci-dessus deviendrait
   * verte le jour où `isDetail` serait renommé — plus aucun hôte ne le
   * nommerait, et `[]` ne vaudrait pas `['routes/post.tsx']`… mais un
   * renommage qui retirerait AUSSI la ligne de `post.tsx` passerait. On exige
   * donc que la carte PORTE encore la porte de sortie qu'on prétend garder.
   */
  test('la carte porte encore le lien et sa porte de sortie — une garde sans sujet ne garde rien', () => {
    const carte = readFileSync(join(SRC, 'components/feed-post-card.tsx'), 'utf8');

    expect(carte).toContain('isDetail');
    expect(carte).toContain('to="post"');
    expect(carte).toContain('data-feed-post-open');
  });
});

/**
 * **TOUT ÉCRAN QUI MONTE LA CARTE LA PEINT DEPUIS UNE CAISSE DU REGISTRE**
 * (#7341), troisième inventaire, même motif.
 *
 * La page d'un hashtag et les publications d'un profil montaient la carte
 * depuis LEUR caisse, qu'aucun geste ni aucun écho n'écrivait : le cœur y
 * partait au serveur et la carte ne bougeait pas. Aucun témoin ne pouvait le
 * voir — la carte est irréprochable, le geste aussi ; le défaut était ENTRE
 * l'écran et la liste des caisses que le geste parcourt.
 *
 * La garde tient trois affirmations, chacune mesurée :
 *  1. les hôtes de la carte (`<FeedPostCard` ou `<ReelPage`, trouvés dans les
 *     FICHIERS) sont EXACTEMENT ceux que la table déclare — un septième écran
 *     qui monterait la carte rougit ici tant qu'il n'a pas dit d'où il la lit ;
 *  2. chaque hôte NOMME bien la requête que la table lui prête ;
 *  3. la clé que cette requête sert est ATTEINTE par le registre : une carte
 *     posée à cette clé bascule quand `updateCardPost` passe — une mesure de
 *     comportement, pas une comparaison de chaînes.
 *
 * **CE QU'ELLE NE MESURE PAS, DIT À VOIX HAUTE** : qu'un hôte ne lise pas, EN
 * PLUS de la requête déclarée, une seconde caisse de cartes qu'il ne nomme
 * pas ; et que `useFeed` / `usePost` (`lib/api/query.ts`) servent bien
 * `feedQuery` / `postQueryOptions`. La table est un fil de déclenchement, pas
 * une preuve d'exhaustivité.
 */
describe('toute caisse qui peint une carte est atteinte par le registre', () => {
  const deps = { source: 'fixtures' as const, transport: {} as HttpTransport };

  type Source = { readonly names: string; readonly queryKey: QueryKey; readonly holds: 'pages' | 'card' };

  const PAINTS_FROM: Readonly<Record<string, readonly Source[]>> = {
    'routes/feed.tsx': [{ names: 'useFeed', queryKey: feedQuery(deps).queryKey, holds: 'pages' }],
    'routes/reels.tsx': [
      { names: 'feedQuery', queryKey: feedQuery(deps).queryKey, holds: 'pages' },
      { names: 'postQueryOptions', queryKey: postQueryOptions({ ...deps, postId: 'p' }).queryKey, holds: 'card' },
      { names: 'reelsQuery', queryKey: reelsQuery(deps, 'graine').queryKey, holds: 'pages' },
    ],
    'routes/post.tsx': [{ names: 'usePost', queryKey: postQueryOptions({ ...deps, postId: 'p' }).queryKey, holds: 'card' }],
    'components/publication-detail-sheet.tsx': [{ names: 'usePost', queryKey: postQueryOptions({ ...deps, postId: 'p' }).queryKey, holds: 'card' }],
    'routes/bookmarks.tsx': [{ names: 'bookmarkedPostsQuery', queryKey: bookmarkedPostsQuery(deps).queryKey, holds: 'pages' }],
    'routes/hashtag.tsx': [{ names: 'hashtagInfiniteOptions', queryKey: hashtagInfiniteOptions({ ...deps, tag: 'voyage' }).queryKey, holds: 'pages' }],
    'routes/user-profile-posts.tsx': [
      { names: 'authorPostsInfiniteOptions', queryKey: authorPostsInfiniteOptions({ ...deps, authorId: 'u' }).queryKey, holds: 'pages' },
    ],
    'routes/community-posts.tsx': [
      { names: 'communityPostsInfiniteOptions', queryKey: communityPostsInfiniteOptions({ ...deps, communityId: 'c' }).queryKey, holds: 'pages' },
    ],
  };

  const PAINTS_CARD = /<(FeedPostCard|ReelPage)\b/;

  test('les hôtes de la carte sont EXACTEMENT ceux que la table déclare', () => {
    const hotes = SOURCES.filter(({ source }) => PAINTS_CARD.test(source))
      .map(({ path }) => path.slice(SRC.length + 1))
      .sort();

    expect(hotes).toEqual(Object.keys(PAINTS_FROM).sort());
  });

  test('chaque hôte nomme la requête d’où la table dit qu’il peint', () => {
    const muets = Object.entries(PAINTS_FROM).flatMap(([host, sources]) => {
      const source = readFileSync(join(SRC, host), 'utf8');
      return sources.filter(({ names }) => !source.includes(names)).map(({ names }) => `${host} › ${names}`);
    });

    expect(muets).toEqual([]);
  });

  test('une carte posée à chacune de ces clés bascule quand le registre passe', () => {
    const card: FeedPost = { id: 'p', type: 'POST', createdAt: '2026-09-21T10:00:00.000Z', likeCount: 0 };
    const inertes = Object.entries(PAINTS_FROM).flatMap(([host, sources]) =>
      sources
        .filter(({ queryKey, holds }) => {
          const queryClient = new QueryClient();
          queryClient.setQueryData(queryKey, holds === 'card' ? card : { pages: [{ posts: [card] }], pageParams: [undefined] });
          updateCardPost(queryClient, 'p', (post) => ({ ...post, likeCount: 1 }));
          const held = queryClient.getQueryData<FeedPost | { readonly pages: readonly { readonly posts: readonly FeedPost[] }[] }>(queryKey);
          const painted = held !== undefined && 'pages' in held ? held.pages[0]?.posts[0] : held;
          return painted?.likeCount !== 1;
        })
        .map(({ names }) => `${host} › ${names}`),
    );

    expect(inertes).toEqual([]);
  });
});
