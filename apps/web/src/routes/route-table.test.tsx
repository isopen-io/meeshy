import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { Suspense } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { compile, match } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import NotFound from './not-found';
import { ROUTES } from './route-table';

/**
 * LES ADRESSES D'AUTHENTIFICATION (#5555, T8) — `/login` et `/signup`
 * s'apparient, et chaque écran est un `import()` (découpage par route, D-3) :
 * un ÉCRAN de plus dans le socle romprait le budget de première peinture que
 * `check-curve.mjs` garde.
 */

describe('ROUTES — /login et /signup', () => {
  test('login s’apparie à /login, pas à autre chose', () => {
    const compiled = compile(ROUTES.login.pattern);
    expect(match(compiled, '/login')).toEqual({});
    expect(match(compiled, '/signup')).toBe(null);
  });

  test('signup s’apparie à /signup', () => {
    const compiled = compile(ROUTES.signup.pattern);
    expect(match(compiled, '/signup')).toEqual({});
  });

  test('progression s’apparie à /me/progression — sous l’espace du profil, et à rien d’autre (#5547)', () => {
    const compiled = compile(ROUTES.progression.pattern);
    expect(match(compiled, '/me/progression')).toEqual({});
    expect(match(compiled, '/me')).toBe(null);
    expect(match(compiled, '/progression')).toBe(null);
  });

  test('chaque route est un import() paresseux, pas un module déjà résolu', () => {
    // On ne les APPELLE PAS : invoquer `screen()` déclenche l'`import()` réel
    // (donc la transpilation JSX du module cible) au lieu de tester la seule
    // FORME de la table — même discipline que `list`/`thread`, jamais
    // exercés ici non plus.
    expect(typeof ROUTES.login.screen).toBe('function');
    expect(typeof ROUTES.signup.screen).toBe('function');
    expect(typeof ROUTES.progression.screen).toBe('function');
  });
});

/**
 * LES QUATRE ADRESSES DE #5816 (T1) — chacune s'apparie à SON motif et à
 * rien d'autre : en particulier `magicLink` ne prend PAS
 * `/auth/magic-link/validate` (le regex de `compile` est ANCRÉ, `router.tsx:102`
 * — sans l'ancrage, un préfixe apparierait aussi son propre suffixe), et
 * `magicLinkValidate` ne prend pas `/auth/magic-link`.
 */
describe('ROUTES — les quatre adresses de #5816', () => {
  test('welcome s’apparie à /welcome', () => {
    const compiled = compile(ROUTES.welcome.pattern);
    expect(match(compiled, '/welcome')).toEqual({});
  });

  test('magicLink s’apparie à /auth/magic-link, jamais à /auth/magic-link/validate', () => {
    const compiled = compile(ROUTES.magicLink.pattern);
    expect(match(compiled, '/auth/magic-link')).toEqual({});
    expect(match(compiled, '/auth/magic-link/validate')).toBe(null);
  });

  test('magicLinkValidate s’apparie à /auth/magic-link/validate, jamais à /auth/magic-link', () => {
    const compiled = compile(ROUTES.magicLinkValidate.pattern);
    expect(match(compiled, '/auth/magic-link/validate')).toEqual({});
    expect(match(compiled, '/auth/magic-link')).toBe(null);
  });

  test('forgotPassword s’apparie à /forgot-password', () => {
    const compiled = compile(ROUTES.forgotPassword.pattern);
    expect(match(compiled, '/forgot-password')).toEqual({});
  });

  test('les quatre screen sont des fonctions (import() paresseux)', () => {
    expect(typeof ROUTES.welcome.screen).toBe('function');
    expect(typeof ROUTES.magicLink.screen).toBe('function');
    expect(typeof ROUTES.magicLinkValidate.screen).toBe('function');
    expect(typeof ROUTES.forgotPassword.screen).toBe('function');
  });
});

/**
 * LE LECTEUR PLEIN ÉCRAN (#5817) — `/story/$post` nomme un POST, jamais une
 * personne (D-5, nomenclature legacy `/story/:postId`) ; l'id d'entrée est
 * calculé par l'APPELANT (rail, liste) — voir `entryStoryId`,
 * `lib/view/story-tray.ts`.
 */
describe('ROUTES — le lecteur de stories (#5817)', () => {
  /** LE DÉTAIL D'UNE PUBLICATION (#6278, D-49) — `/post/$post` est l'adresse
   * que la passerelle range dans ses liens suivis (`PostService.ts:1742`) et
   * que le legacy sert déjà (`apps/web/app/post/[postId]`) ; `/feeds/post/$post`
   * est celle des liens profonds d'iOS (`DeepLinkRouter.swift:106`) et du
   * partage (`share-url.ts`). Deux portes, UN écran. */
  test('post s’apparie à /post/<id>, et /feeds/post/<id> ouvre le MÊME écran', () => {
    expect(match(compile(ROUTES.post.pattern), '/post/abc123')).toEqual({ post: 'abc123' });
    expect(match(compile(ROUTES.postDeepLink.pattern), '/feeds/post/abc123')).toEqual({ post: 'abc123' });
    expect(match(compile(ROUTES.post.pattern), '/post/')).toBe(null);
    expect(ROUTES.postDeepLink.screen).toBe(ROUTES.post.screen);
  });

  test('story s’apparie à /story/<id> et en extrait le paramètre `post`', () => {
    const compiled = compile(ROUTES.story.pattern);
    expect(match(compiled, '/story/abc123')).toEqual({ post: 'abc123' });
    expect(match(compiled, '/story/')).toBe(null);
    expect(match(compiled, '/stories')).toBe(null);
  });

  test('story est un import() paresseux', () => {
    expect(typeof ROUTES.story.screen).toBe('function');
  });
});

/**
 * L'ÉCRAN D'ADRESSE INCONNUE (#6341) — ses deux textes viennent du catalogue
 * d'interface, plus « Cette href n’existe pas. » en dur. Le témoin s'écrit en
 * ANGLAIS et en ARABE : en français, le texte en dur d'hier et le catalogue
 * rendraient la même chose pour le titre (mais pas pour le mot « href », qui
 * ne survivrait à aucune des deux).
 */
describe('NotFound — ce qu’il dit vient du catalogue (#6341)', () => {
  beforeAll(async () => {
    ensureHappyDomRegistered();
    await Promise.all([loadInterfaceCatalog('en'), loadInterfaceCatalog('ar'), loadInterfaceCatalog('fr')]);
  });

  afterAll(async () => {
    await releaseHappyDomIfRegistered();
  });

  afterEach(() => {
    document.documentElement.lang = 'fr';
  });

  const render = () => renderToStaticMarkup(<NotFound />);

  test('fr : le titre ne porte plus le mot « href »', () => {
    const html = render();
    expect(html).toContain('Cette adresse n&#x27;existe pas.');
    expect(html).toContain('Revenir aux conversations');
    expect(html).not.toContain('Cette href');
  });

  test('en : titre et retour en anglais', () => {
    document.documentElement.lang = 'en';
    const html = render();
    expect(html).toContain('This address doesn&#x27;t exist.');
    expect(html).toContain('Back to conversations');
    expect(html).not.toContain('adresse');
  });

  test('ar : titre et retour en arabe', () => {
    document.documentElement.lang = 'ar';
    const html = render();
    expect(html).toContain('هذا العنوان غير موجود.');
    expect(html).toContain('العودة إلى المحادثات');
  });

  /**
   * SUSPENSE SANS ROUTE (#6341) — une adresse inconnue n'a, par définition,
   * traversé aucun `screenPrerequisite` : `NotFound` doit donc pouvoir se
   * rendre sous une limite Suspense (celle que `router.tsx` pose déjà autour
   * de chaque écran) SANS jamais laisser fuir l'erreur « catalogue lu avant
   * d'être chargé » — que le catalogue de la langue courante soit déjà en
   * cache ou non. Le comportement de `suspendForInterfaceCatalog` lui-même
   * (jette la promesse en cours puis ne jette plus) est prouvé sans dépendre
   * de l'ordre d'exécution des fichiers de témoins dans `i18n-catalog.test.ts`.
   */
  test('sous Suspense, une adresse inconnue ne laisse jamais fuir l’erreur de catalogue non chargé', () => {
    document.documentElement.lang = 'de';
    expect(() =>
      renderToStaticMarkup(
        <Suspense fallback={<p>…</p>}>
          <NotFound />
        </Suspense>,
      ),
    ).not.toThrow();
  });
});

/**
 * L'ADRESSE D'UN RÉEL PARTAGÉ (#7298) — `/reel/:postId`.
 *
 * Elle n'est pas une adresse de plus : la PASSERELLE la grave dans chaque lien
 * de partage de réel (`PostService.shareWithTrackingLink`, `originalUrl =
 * <base>/reel/<id>`), et `/l/:token` y envoie le lecteur par un
 * `location.replace` — une navigation ENTIÈRE, pas un lien interne. Non servie,
 * elle tombait sur `NotFound` pour tous les liens déjà émis, et il s'en
 * fabriquait un de plus à chaque partage.
 *
 * Le témoin interroge l'ADRESSE, jamais la clé : il demande à la table entière
 * qui l'apparie. Écrit `ROUTES.reel.pattern`, il aurait mesuré une entrée dont
 * le nom est libre ; écrit ainsi, il tombe dès que PLUS AUCUNE route ne sert
 * `/reel/<id>` — ce qui est exactement le défaut.
 */
describe('ROUTES — l’adresse d’un réel partagé (#7298)', () => {
  const servedBy = (path: string) =>
    Object.values(ROUTES).filter((route) => match(compile(route.pattern), path) !== null);

  test('/reel/<id> est SERVIE, par une route et une seule', () => {
    const served = servedBy('/reel/507f1f77bcf86cd799439011');
    expect(served).toHaveLength(1);
    expect(match(compile(served[0]!.pattern), '/reel/507f1f77bcf86cd799439011')).toEqual({
      post: '507f1f77bcf86cd799439011',
    });
  });

  test('elle ouvre le MÊME écran que /reels — un seul import(), jamais deux lecteurs à faire diverger', () => {
    expect(servedBy('/reel/abc123')[0]!.screen).toBe(ROUTES.reels.screen);
  });

  test('/reels garde son adresse, et /reel sans identifiant n’en est pas une', () => {
    expect(servedBy('/reels')).toHaveLength(1);
    expect(servedBy('/reels')[0]!.pattern).toBe('/reels');
    expect(servedBy('/reel')).toHaveLength(0);
    expect(servedBy('/reel/')).toHaveLength(0);
  });
});

/**
 * L'ADRESSE D'UNE HUMEUR PARTAGÉE (#7313) — `/mood/:postId`.
 *
 * DERNIÈRE des quatre adresses que `PostService.shareWithTrackingLink` compose
 * (`{ POST: 'post', REEL: 'reel', STORY: 'story', STATUS: 'mood' }`) et la
 * dernière à tomber : `/post` et `/story` étaient servies, `/reel` l'est depuis
 * #7298. Comme pour le réel, `/l/:token` y envoie le lecteur par un
 * `location.replace` — une navigation ENTIÈRE — et chaque partage d'humeur
 * fabriquait un lien mort de plus.
 *
 * C'est un ALIAS, pas un écran : le legacy le déclare en toutes lettres
 * (`apps/web/app/mood/[postId]/page.tsx` est un `export { default } from
 * '@/app/feeds/post/[postId]/page'`), et le client de la v2 « ne distingue que
 * REEL du reste » (`lib/api/feed-pages.ts`) — une humeur EST une publication.
 * D'où la TROISIÈME porte sur `publicationScreen`, jamais une jumelle.
 *
 * Le témoin interroge l'ADRESSE, jamais la clé : il tombe dès que plus aucune
 * route ne sert `/mood/<id>`.
 */
describe('ROUTES — l’adresse d’une humeur partagée (#7313)', () => {
  const servedBy = (path: string) =>
    Object.values(ROUTES).filter((route) => match(compile(route.pattern), path) !== null);

  test('/mood/<id> est SERVIE, par une route et une seule', () => {
    const served = servedBy('/mood/507f1f77bcf86cd799439011');
    expect(served).toHaveLength(1);
    expect(match(compile(served[0]!.pattern), '/mood/507f1f77bcf86cd799439011')).toEqual({
      post: '507f1f77bcf86cd799439011',
    });
  });

  /* DEPUIS #10813, `/mood/<id>` ouvre la PAGE DE L'HUMEUR — et elle DÉLÈGUE au
     détail de publication pour un visiteur sans compte ou une publication qui
     n'est pas une humeur (`routes/mood.tsx`, témoins `mood-page.test.tsx`) :
     l'adresse partagée sert toujours quelque chose, jamais un écran vide. */
  test('elle ouvre la page de l’humeur ; /post et /feeds/post restent un seul écran', async () => {
    const screen = await servedBy('/mood/abc123')[0]!.screen();
    expect(screen.default.name).toBe('MoodScreen');
    expect(ROUTES.postDeepLink.screen).toBe(ROUTES.post.screen);
  });

  test('/mood sans identifiant n’est pas une adresse', () => {
    expect(servedBy('/mood')).toHaveLength(0);
    expect(servedBy('/mood/')).toHaveLength(0);
  });
});

/**
 * `/download` — L'ADRESSE DE L'INVITATION (#7297).
 *
 * L'app publiée l'envoie par SMS (`DiscoverViewModel.swift:285`,
 * `PhonebookViewModel.swift:282`, gardée côté iOS par
 * `DiscoverViewModelTests.swift:271`) : elle est dans un binaire déjà
 * distribué, elle ne se corrige pas côté iOS, et c'est la PREMIÈRE chose que
 * voit quelqu'un qui ne connaît pas encore Meeshy. Non servie, elle tombait
 * sur `NotFound`.
 *
 * Le témoin interroge l'ADRESSE, jamais la clé — il tombe dès que plus aucune
 * route ne sert `/download`, ce qui est exactement le défaut.
 */
describe('ROUTES — l’adresse de l’invitation (#7297)', () => {
  const servedBy = (path: string) =>
    Object.values(ROUTES).filter((route) => match(compile(route.pattern), path) !== null);

  test('/download est SERVIE, par une route et une seule', () => {
    const served = servedBy('/download');
    expect(served).toHaveLength(1);
    expect(match(compile(served[0]!.pattern), '/download')).toEqual({});
  });

  test('elle est LITTÉRALE — elle n’avale pas `/download/<quelque-chose>`', () => {
    expect(servedBy('/download/ios')).toHaveLength(0);
  });
});

/**
 * **LES QUATRE ADRESSES D'UN PARTAGE, TENUES ENSEMBLE** (#7319).
 *
 * `PostService.shareWithTrackingLink` (passerelle) compose l'adresse d'un lien
 * de partage depuis le TYPE de la publication, et cette table-ci est la seule
 * du dépôt qui décide si elle mène quelque part :
 *
 * ```
 * const webPath = ({ POST: 'post', REEL: 'reel', STORY: 'story', STATUS: 'mood' })[post.type];
 * const originalUrl = `${baseUrl}/${webPath}/${postId}`;
 * ```
 *
 * TROIS des quatre ont été mortes, découvertes une par une : `/reel` (#7298),
 * `/mood` (#7313), et avant elles la famille n'avait jamais été énumérée. Le
 * coût était le même à chaque fois — `/l/:token` ouvre `originalUrl` par un
 * `location.replace`, donc un `webPath` non servi fait tomber sur « adresse
 * inconnue » TOUS les liens déjà émis pour ce type, ceux qui dorment dans
 * `TrackingLink.originalUrl` compris. Rien en amont ne les répare : c'est
 * toujours ici que ça se corrige.
 *
 * **CE TÉMOIN N'APPARTIENT À AUCUN DES LOTS QU'IL COUVRE, seulement à leur
 * réunion.** #7314 (`/reel`) et #7318 (`/mood`) sont partis du MÊME `dev`, donc
 * il aurait été rouge dans celui qui serait arrivé le premier — quel qu'il
 * soit — et vert dans le second par accident de l'ordre de fusion. Il se pose
 * une fois les deux fusionnés, jamais avant. C'est la forme générale des gardes
 * d'INVENTAIRE : aucun lot parallèle ne les joue, parce qu'aucun ne les
 * contient.
 *
 * Il interroge la table ENTIÈRE — « quelle route apparie ce chemin ? » — et
 * jamais une clé : `ROUTES.mood` prouverait qu'une entrée porte ce nom, pas que
 * l'adresse est atteignable. Et il tombe sur CHACUN de ses quatre membres, ce
 * qui est la seule chose qui distingue un inventaire d'une liste décorative :
 * retirer n'importe laquelle des quatre lignes de `ROUTES` le fait rougir, en
 * NOMMANT l'adresse manquante.
 *
 * La famille est CLOSE : l'inventaire des adresses web composées par la
 * passerelle (2026-09-21) ne rend aucune cinquième. Le travail de ce témoin est
 * donc d'empêcher une régression, pas d'attendre un membre.
 */
describe('ROUTES — les quatre adresses de partage de la passerelle (#7319)', () => {
  const servedBy = (path: string) =>
    Object.values(ROUTES).filter((route) => match(compile(route.pattern), path) !== null);

  /** `PostService.shareWithTrackingLink` : `Post.type` → segment de l'adresse. */
  const WEB_PATH_PAR_TYPE = { POST: 'post', REEL: 'reel', STORY: 'story', STATUS: 'mood' } as const;

  const POST_ID = '507f1f77bcf86cd799439011';

  test('chacune des quatre mène à un écran, et un seul', () => {
    const mortes = Object.entries(WEB_PATH_PAR_TYPE).flatMap(([type, webPath]) =>
      servedBy(`/${webPath}/${POST_ID}`).length === 1 ? [] : [`${type} ⇒ /${webPath}/<id>`],
    );
    expect(mortes).toEqual([]);
  });

  test('chacune en extrait l’identifiant de la publication, et pas autre chose', () => {
    for (const webPath of Object.values(WEB_PATH_PAR_TYPE)) {
      const [route] = servedBy(`/${webPath}/${POST_ID}`);
      expect(match(compile(route!.pattern), `/${webPath}/${POST_ID}`)).toEqual({ post: POST_ID });
    }
  });

  test('aucune n’apparie son segment nu — `/reel` n’est pas l’adresse d’un réel', () => {
    for (const webPath of Object.values(WEB_PATH_PAR_TYPE)) {
      expect(servedBy(`/${webPath}/`)).toHaveLength(0);
    }
  });
});

describe('ROUTES — les positions partagées (#16984)', () => {
  test('sharedLocations s’apparie à /positions et à rien d’autre, en import() paresseux', () => {
    const compiled = compile(ROUTES.sharedLocations.pattern);
    expect(match(compiled, '/positions')).toEqual({});
    expect(match(compiled, '/positions/x')).toBe(null);
    expect(typeof ROUTES.sharedLocations.screen).toBe('function');
  });
});

describe('ROUTES — « Mes amis » (#21589)', () => {
  test('myFriends s’apparie à /discover/friends et à rien d’autre, en import() paresseux', () => {
    const compiled = compile(ROUTES.myFriends.pattern);
    expect(match(compiled, '/discover/friends')).toEqual({});
    expect(match(compiled, '/discover')).toBe(null);
    expect(match(compiled, '/discover/friends/x')).toBe(null);
    expect(match(compile(ROUTES.discover.pattern), '/discover/friends')).toBe(null);
    expect(typeof ROUTES.myFriends.screen).toBe('function');
  });
});

/**
 * `/invitations/opt-out` (#19321) — la page du lien « Ne plus recevoir
 * d'invitation » que `invitationOptOutUrl()` grave dans chaque e-mail
 * d'invitation : sans elle, le lien mène à « adresse inconnue » et personne
 * ne se désinscrit. Publique, sans session, comme `revokeSessions`.
 */
describe('ROUTES — la désinscription des invitations (#19321)', () => {
  test('invitationOptOut s’apparie à /invitations/opt-out et à rien d’autre, en import() paresseux', () => {
    const compiled = compile(ROUTES.invitationOptOut.pattern);
    expect(match(compiled, '/invitations/opt-out')).toEqual({});
    expect(match(compiled, '/invitations/opt-out/x')).toBe(null);
    expect(match(compiled, '/invitations')).toBe(null);
    expect(match(compiled, '/invitations/email/opt-out')).toBe(null);
    expect(typeof ROUTES.invitationOptOut.screen).toBe('function');
  });

  test('elle est SERVIE, par une route et une seule', () => {
    const served = Object.values(ROUTES).filter((route) => match(compile(route.pattern), '/invitations/opt-out') !== null);
    expect(served).toHaveLength(1);
  });
});
