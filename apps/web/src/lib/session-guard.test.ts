import { describe, expect, test } from 'bun:test';

import { ROUTES } from '@/routes/route-table';
import { landingAfterSession, resolveRouteAccess, safeNextPath, type RouteKey } from './session-guard';
import { SECRET_RETURN_PATHS } from '../test-support/email-link-secret-paths';

/**
 * LA PORTE (#5555, T7) — pure. Fixtures ⇒ toujours `allow` (les captures et le
 * POC ne changent pas) ; passerelle réelle ⇒ les routes PRIVÉES exigent une
 * session, les routes PUBLIQUES d'authentification en refusent une active.
 */

/** `conversationsNew` (#5652, revue) — créer une conversation est un geste de
 * MEMBRE ; la route est arrivée avec son écran sans être déclarée privée.
 * `stories`/`storyCompose`/`story` (#5817) rejoignent le même correctif : leurs
 * ports sont tous `requiredAuth`. `feed` (#5893) de même — `scope=home` exige
 * une session malgré `optionalAuth` à la porte. */
const PRIVATE_ROUTES: readonly RouteKey[] = [
  'list',
  'thread',
  'conversationsNew',
  'progression',
  'progressionLigue',
  'progressionLigueSemaine',
  'progressionSaison',
  'progressionSaisonNumero',
  'progressionVitrine',
  'progressionAtlas',
  'progressionPrestige',
  'progressionReglages',
  'progressionConcept',
  'progressionTableau',
  'bookmarks',
  'starredMessages',
  'soundsMine',
  'stories',
  'storiesMine',
  'storyCompose',
  'feed',
  /* LES PORTES DE COMPOSITION (#7449, #7462) — leurs raisons sont écrites
     UNE fois, sur `RouteKey` dans `session-guard.ts` ; la famille `/…/new`
     est en outre dérivée de `ROUTES` plus bas, pour qu'elle ne dépende pas
     de cette liste. */
  'statusCompose',
  'postCompose',
  'shareLinkNew',
  'communityNew',
  'notifications',
  'profile',
  'settings',
  'hashtag',
  'myFriends',
  /**
   * LES QUATRE ADRESSES D'ADMINISTRATION (#6432, #6795) — absentes de cette
   * liste jusqu'ici, donc leur confidentialité n'était affirmée NULLE PART.
   *
   * C'est le défaut exact que la loi garde : une route qu'elle ne connaît pas
   * est PUBLIQUE par défaut. L'oubli ne rougit jamais — l'écran se peint, puis
   * le serveur refuse. Les y mettre fait porter aux trois `describe` qui lisent
   * cette liste (fixtures, visiteur anonyme, invité de lien) l'affirmation
   * qu'aucune d'elles ne s'ouvre sans compte.
   *
   * `adm`/`admUsers` sont la NOUVELLE administration ; `admin`/`adminUsers`
   * restent réservées à l'ancienne, portée dans le même bundle (D-76).
   */
  'admin',
  'adminUsers',
  'adm',
  'admUsers',
  /**
   * LE DÉTAIL D'UN MEMBRE (#6819) et LES CONVERSATIONS DE L'INSTANCE (#6862)
   * — quatre adresses de plus, dans la même logique que les quatre au-dessus.
   *
   * `adminUser`/`admUser` étaient PRIVÉES dans la loi (`session-guard.ts`)
   * sans qu'aucun témoin l'affirme : un manque ANTÉRIEUR à ce lot, comblé ici
   * parce que c'est la même ligne de défense et qu'un témoin à trous garde
   * moins bien qu'il n'en a l'air.
   *
   * Ces deux-là pèsent au moins autant que les listes : l'un porte l'édition,
   * la réinitialisation de mot de passe et le bannissement ; l'autre ouvre
   * l'inventaire des conversations — qui parle à qui, dans quels groupes.
   */
  'adminUser',
  'admUser',
  'adminConversations',
  'admConversations',
  'adminConversation',
  'admConversation',
  'adminAgent',
  'admAgent',
  'adminAnonymous',
  'admAnonymous',
  'adminAnonymousOne',
  'admAnonymousOne',
  /**
   * LA VUE DE DIEU (#8876) — QUARANTE adresses d'administration de plus, dans
   * les deux espaces : treize listes et sept fiches, plus celles du barème de
   * points (#8906), posé juste après. Chacune est PRIVÉE, et ce
   * témoin l'affirme trois fois (fixtures, visiteur anonyme, invité de lien).
   * `ADMIN_ROUTE_KEYS` en dérive la garde ; cette liste est écrite À LA MAIN,
   * pour qu'elle reste un témoin INDÉPENDANT de ce qu'il garde.
   */
  'adminInvitations',
  'admInvitations',
  'adminInvitation',
  'admInvitation',
  'adminCommunities',
  'admCommunities',
  'adminCommunity',
  'admCommunity',
  'adminShareLinks',
  'admShareLinks',
  'adminShareLink',
  'admShareLink',
  'adminPosts',
  'admPosts',
  'adminPost',
  'admPost',
  'adminReports',
  'admReports',
  'adminReport',
  'admReport',
  'adminAudit',
  'admAudit',
  'adminAnalytics',
  'admAnalytics',
  'adminRanking',
  'admRanking',
  'adminTrackingLinks',
  'admTrackingLinks',
  'adminTrackingLink',
  'admTrackingLink',
  'adminBroadcasts',
  'admBroadcasts',
  'adminBroadcast',
  'admBroadcast',
  'adminMonitoring',
  'admMonitoring',
  'adminLanguages',
  'admLanguages',
  'adminSettings',
  'admSettings',
  'adminEngagementScale',
  'admEngagementScale',
];
const PUBLIC_AUTH_ROUTES: readonly RouteKey[] = ['login', 'signup'];

describe('resolveRouteAccess — source fixtures : toujours allow (les deux moitiés du seuil)', () => {
  test('toute route, tout statut ⇒ allow', () => {
    for (const routeKey of [...PRIVATE_ROUTES, ...PUBLIC_AUTH_ROUTES]) {
      for (const sessionStatus of ['anonymous', 'pending2fa', 'authenticated'] as const) {
        expect(resolveRouteAccess({ sessionStatus, source: 'fixtures', routeKey })).toBe('allow');
      }
    }
  });
});

describe('resolveRouteAccess — source gateway, visiteur anonyme sur une route PRIVÉE ⇒ redirect-login', () => {
  test('list', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'list' })).toBe('redirect-login'));
  test('thread', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'thread' })).toBe('redirect-login'));
  // #5547 — le tableau de bord lit `GET /me/engagement`, qui ne sert que
  // l'utilisateur AUTHENTIFIÉ : un visiteur sans compte n'y a rien à voir.
  test('progression', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'progression' })).toBe('redirect-login'));
  // #5817 — GET /posts/feed/stories et POST /posts/:postId/view sont
  // requiredAuth : un visiteur sans compte n'y a rien à voir.
  test('stories', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'stories' })).toBe('redirect-login'));
  test('storyCompose', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'storyCompose' })).toBe('redirect-login'));
  // #9149 — UNE story NOMMÉE (`/story/:id`) est l'adresse d'un lien partagé :
  // un visiteur sans compte y entre, voit la story si elle est publique, et
  // l'invitation à se connecter se pose PAR-DESSUS. Le plateau (`stories`)
  // reste privé.
  test('story (#9149) — publique : le lecteur sert le visiteur et l’invite', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'story' })).toBe('allow'));
  // #18878 — la vitrine de quelqu'un est une PAGE PUBLIQUE : `GET /directory/people/:handle`
  // sert un lecteur sans compte (`getOptionalAuth`), et l'adresse courte `/@pseudo` est un lien
  // qu'on partage hors de Meeshy. Un visiteur sans compte la voit — au niveau Public, jamais plus.
  test('userProfile (#18878) — publique : le visiteur sans compte voit la vitrine Public', () => {
    for (const sessionStatus of ['anonymous', 'guest'] as const) {
      expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'userProfile' })).toBe('allow');
      expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'userShortcut' })).toBe('allow');
    }
  });
  // #5893 — GET /social/posts?scope=home exige une session malgré
  // optionalAuth à la porte : un visiteur sans compte y recevait jusqu'ici
  // l'écran d'attente (route publique par défaut).
  test('feed', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'feed' })).toBe('redirect-login'));
  // #7286 — les trois routes `/me/starred-messages` refusent un contexte sans
  // compte (le favori est réservé aux inscrits, décision serveur de #7377).
  /* L'ACCUEIL POST-INSCRIPTION (#7729) — `GET /me/onboarding` exige une
     session ; un parcours sans compte n'a rien à créditer. */
  test('onboarding', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'onboarding' })).toBe('redirect-login'));
  test('onboarding refusé à l’invité d’un lien', () =>
    expect(resolveRouteAccess({ sessionStatus: 'guest', source: 'gateway', routeKey: 'onboarding' })).toBe('redirect-login'));
  test('starredMessages', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'starredMessages' })).toBe('redirect-login'));
  // #7462 — POST /api/v1/posts (type STATUS) exige une session, et le corpus
  // qui pré-sélectionne l'emoji courant rend 401 sans compte.
  test('statusCompose', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'statusCompose' })).toBe('redirect-login'));
  // #6288 — les six routes `/notifications*` de la passerelle portent toutes
  // `onRequest: [fastify.authenticate]` : la cloche d'un visiteur sans compte
  // n'existe pas, et un écran qui s'ouvre sur un 401 muet n'invite personne.
  test('notifications', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'notifications' })).toBe('redirect-login'));
  // #6340 — `GET`/`PATCH /me/preferences` portent `fastify.authenticate` : sans
  // session, l'écran des réglages désactivait sa requête et gardait ses
  // squelettes À VIE, avec une déconnexion offerte à qui n'est pas connecté.
  test('settings', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'settings' })).toBe('redirect-login'));
  test('profile', () =>
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'profile' })).toBe('redirect-login'));
});

describe('resolveRouteAccess — source gateway, session ACTIVE sur login/signup ⇒ redirect-home', () => {
  test('login', () => expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: 'login' })).toBe('redirect-home'));
  test('signup', () => expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: 'signup' })).toBe('redirect-home'));
});

describe('resolveRouteAccess — source gateway, visiteur anonyme sur login/signup ⇒ allow', () => {
  test('login', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'login' })).toBe('allow'));
  test('signup', () => expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'signup' })).toBe('allow'));
});

describe('resolveRouteAccess — pending2fa sur login : l’écran 2FA y vit', () => {
  test('login ⇒ allow', () => {
    expect(resolveRouteAccess({ sessionStatus: 'pending2fa', source: 'gateway', routeKey: 'login' })).toBe('allow');
  });
});

describe('resolveRouteAccess — source gateway, session ACTIVE sur une route PRIVÉE ⇒ allow', () => {
  test('list', () => expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: 'list' })).toBe('allow'));
  test('thread', () => expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: 'thread' })).toBe('allow'));
});

/**
 * L'ACCUEIL (#5816, T6) — quatre clés neuves. `welcomeCompleted` ne pèse que
 * sur une route PRIVÉE visitée sans session : soldé ⇒ `redirect-login`
 * (comportement inchangé, celui que les blocs ci-dessus vérifient SANS
 * fournir le champ) ; non soldé ⇒ `redirect-welcome`.
 */
/**
 * **L'INVITÉ D'UN LIEN N'ENTRE QUE DANS SON FIL** (#5561).
 *
 * Il a une session, donc une créance — mais elle n'ouvre qu'UNE conversation :
 * `GET /links/:identifier/messages` rend 403 à la session d'un autre lien, et
 * toutes les autres routes privées exigent un COMPTE. L'y laisser entrer
 * peindrait des écrans qu'un 401 défait en silence, la classe de défaut que
 * `stories`, `feed` et `settings` ont déjà payée.
 */
describe('resolveRouteAccess — l’invité d’un lien (#5561)', () => {
  const invite = (routeKey: RouteKey, welcomeCompleted?: boolean) =>
    resolveRouteAccess({
      sessionStatus: 'guest',
      source: 'gateway',
      routeKey,
      ...(welcomeCompleted === undefined ? {} : { welcomeCompleted }),
    });

  test('thread ⇒ allow : c’est la SEULE route privée qui le concerne', () => {
    expect(invite('thread')).toBe('allow');
  });

  for (const route of PRIVATE_ROUTES.filter((key) => key !== 'thread')) {
    test(`${route} ⇒ redirect-login : cette route exige un COMPTE`, () => {
      expect(invite(route)).toBe('redirect-login');
    });
  }

  /* L'accueil n'est PAS proposé à un invité : il a déjà franchi une porte
     d'entrée, et le renvoyer à « bienvenue » effacerait ce qu'il vient de
     faire. Il va à la connexion, seul chemin vers ce qu'il demande. */
  test('jamais redirect-welcome, même si l’accueil n’a pas été soldé', () => {
    expect(invite('list', false)).toBe('redirect-login');
  });

  test('login et signup ⇒ allow : se donner un compte est exactement ce qu’il peut faire', () => {
    expect(invite('login')).toBe('allow');
    expect(invite('signup')).toBe('allow');
  });

  test('chatJoin ⇒ allow : l’invitation reste lisible, quelle que soit la session', () => {
    expect(invite('chatJoin')).toBe('allow');
  });
});

describe('resolveRouteAccess — l’accueil (#5816)', () => {
  test('privée + anonyme + welcomeCompleted:false ⇒ redirect-welcome', () => {
    for (const routeKey of PRIVATE_ROUTES) {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey, welcomeCompleted: false })).toBe(
        'redirect-welcome',
      );
    }
  });

  test('privée + anonyme + welcomeCompleted:true ⇒ redirect-login (les deux moitiés du seuil)', () => {
    for (const routeKey of PRIVATE_ROUTES) {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey, welcomeCompleted: true })).toBe(
        'redirect-login',
      );
    }
  });

  test('gateway + authenticated sur welcome/magicLink/forgotPassword ⇒ redirect-home', () => {
    for (const routeKey of ['welcome', 'magicLink', 'forgotPassword'] as const) {
      expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey })).toBe('redirect-home');
    }
  });

  test('gateway + anonyme sur welcome/magicLink/forgotPassword ⇒ allow', () => {
    for (const routeKey of ['welcome', 'magicLink', 'forgotPassword'] as const) {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey })).toBe('allow');
    }
  });

  test('magicLinkValidate ⇒ allow pour les TROIS statuts (§9 Q4 — le jeton ne doit pas expirer dans la boîte mail)', () => {
    for (const sessionStatus of ['anonymous', 'pending2fa', 'authenticated'] as const) {
      expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'magicLinkValidate' })).toBe('allow');
    }
  });

  test('pending2fa sur welcome ⇒ allow (un pending n’est pas une session active)', () => {
    expect(resolveRouteAccess({ sessionStatus: 'pending2fa', source: 'gateway', routeKey: 'welcome' })).toBe('allow');
  });

  test('fixtures ⇒ allow sur les quatre clés neuves, quel que soit welcomeCompleted', () => {
    for (const routeKey of ['welcome', 'magicLink', 'magicLinkValidate', 'forgotPassword'] as const) {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'fixtures', routeKey, welcomeCompleted: false })).toBe('allow');
    }
  });
});

/**
 * LES TROIS ADRESSES DE COMPOSITION (#7462) — `storyCompose`, `statusCompose`,
 * `postCompose`. Elles partagent une classe de défaut : un visiteur sans
 * compte y porte ses intentions (emoji, texte, pièces jointes) avant que la
 * passerelle ne le refuse. La garde veut qu'il soit renvoyé vers la connexion
 * AVANT d'ouvrir l'écran — ce que deux moitiés du seuil `welcomeCompleted`
 * transforment : `welcomeCompleted:false` ⇒ accueil d'abord, puis connexion.
 */
describe('les trois adresses de composition (#7462)', () => {
  for (const key of ['storyCompose', 'statusCompose', 'postCompose'] as const) {
    test(`${key} : welcomeCompleted:false, anonyme ⇒ redirect-welcome`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: key, welcomeCompleted: false })).toBe(
        'redirect-welcome',
      );
    });

    test(`${key} : welcomeCompleted:true, anonyme ⇒ redirect-login`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: key, welcomeCompleted: true })).toBe(
        'redirect-login',
      );
    });

    test(`${key} : authentifié ⇒ allow`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: key })).toBe('allow');
    });

    test(`${key} : invité de lien ⇒ redirect-login`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'guest', source: 'gateway', routeKey: key })).toBe('redirect-login');
    });

    test(`${key} : fixtures ⇒ allow`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'fixtures', routeKey: key })).toBe('allow');
    });
  }
});

/**
 * LA FAMILLE DES COMPOSITIONS (#7462) — toute adresse `/…/new` est un geste
 * de MEMBRE (créer une conversation, une story, une humeur, un post, un lien,
 * une communauté) : elle est PRIVÉE.
 *
 * La famille est DÉRIVÉE de `ROUTES`, jamais recopiée (leçon 640 : une
 * énumération tenue à la main diverge de ce qu'elle énumère). Une porte de
 * composition ajoutée demain sans sa déclaration dans la loi rougit ICI, au
 * lieu de s'ouvrir à un visiteur qui ne découvrira le refus qu'à l'envoi.
 *
 * La contre-épreuve nomme quatre membres UNE fois : elle prouve que le filtre
 * voit bien la famille (un filtre qui ne rendrait rien satisferait la boucle
 * sans rien garder), elle ne remplace pas la dérivation.
 */
describe('la famille des compositions — dérivée de ROUTES (#7462)', () => {
  const composeKeys = Object.entries(ROUTES)
    .filter(([, route]) => route.pattern.endsWith('/new'))
    .map(([key]) => key);

  test('le filtre voit la famille : conversation, story, humeur, post', () => {
    const missing = ['conversationsNew', 'storyCompose', 'statusCompose', 'postCompose'].filter((key) => !composeKeys.includes(key));
    expect(missing).toEqual([]);
  });

  for (const routeKey of composeKeys) {
    test(`${routeKey} : visiteur anonyme ⇒ redirect-login`, () => {
      expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey })).toBe('redirect-login');
    });
  }
});

/**
 * L'ESPACE D'ADMINISTRATION (#6432) — cette garde n'en fait que la MOITIÉ.
 *
 * Elle exige une session ; le DROIT se lit au serveur dans l'écran
 * (`GET /me/permissions`). La séparation est délibérée : `SessionUser` ne
 * projette pas `role`, donc une garde de route qui trancherait ici ne pourrait
 * que le deviner — et une garde qui devine sur une porte d'administration est
 * pire qu'aucune garde, parce qu'on la croit posée.
 *
 * Ce que ces témoins mesurent est donc exactement ce que cette loi PROMET, ni
 * plus ni moins : un visiteur sans compte n'entre pas.
 */
describe("toute route d'administration déclarée dans ROUTES est PRIVÉE (#8876)", () => {
  test('aucune adresse /adm… ni /admin… ne reste publique — qu’un lot en ajoute une, ce témoin la voit', () => {
    const publiques = Object.entries(ROUTES)
      .filter(([, route]) => route.pattern === '/adm' || route.pattern.startsWith('/adm/') || route.pattern === '/admin' || route.pattern.startsWith('/admin/'))
      .map(([key]) => key)
      .filter((key) => resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: key }) !== 'redirect-login');

    expect(publiques).toEqual([]);
  });

  test('et la déclaration les connaît toutes : quarante adresses neuves + les seize d’avant + les deux du barème de points (#8906) + les deux des opérations (#10391)', () => {
    const adresses = Object.values(ROUTES).filter((route) => route.pattern.startsWith('/adm')).length;
    expect(adresses).toBe(60);
  });
});

describe("les routes d'administration sont PRIVÉES", () => {
  for (const routeKey of ['admin', 'adminUsers'] as const) {
    test(`${routeKey} : une session AUTHENTIFIÉE passe`, () => {
      expect(
        resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey }),
      ).toBe('allow');
    });

    test(`${routeKey} : sans session, on est renvoyé vers la connexion`, () => {
      expect(
        resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey }),
      ).toBe('redirect-login');
    });

    test(`${routeKey} : sans accueil soldé, l'accueil passe d'abord`, () => {
      expect(
        resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey, welcomeCompleted: false }),
      ).toBe('redirect-welcome');
    });
  }
});

/**
 * LA JONCTION PAR LIEN (#5561) — `/chat/:link` est la SEULE adresse de
 * conversation qui sert quelqu'un sans compte, et la seule où un compte
 * connecté REJOINT. Elle n'entre donc dans aucun des deux ensembles : privée,
 * elle renverrait l'invité vers la connexion avant qu'il ait vu à quoi il est
 * invité ; d'authentification, elle renverrait le membre vers `/` avant qu'il
 * ait pu rejoindre.
 */
describe('chatJoin — publique pour les TROIS statuts, accueil soldé ou non', () => {
  for (const sessionStatus of ['anonymous', 'pending2fa', 'authenticated'] as const) {
    for (const welcomeCompleted of [true, false]) {
      test(`${sessionStatus}, accueil ${welcomeCompleted ? 'soldé' : 'non soldé'} ⇒ allow`, () => {
        expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'chatJoin', welcomeCompleted })).toBe('allow');
      });
    }
  }
});

/**
 * `next` — OÙ REVENIR APRÈS S'ÊTRE CONNECTÉ (#5561). La valeur vient de
 * l'adresse, donc de quiconque a fabriqué le lien : elle ne sort jamais du
 * domaine, et elle ne peut pas faire tomber l'application.
 */
describe('safeNextPath — un chemin INTERNE, ou rien', () => {
  test('un chemin interne est gardé tel quel, requête comprise', () => {
    expect(safeNextPath('/chat/mshy_equipe_7f3a')).toBe('/chat/mshy_equipe_7f3a');
    // Les linkIds lisibles portent des TIRETS (`mshy_equipe-deploiement_7f3a`) :
    // une classe de caractères mal bornée les refuserait sans bruit.
    expect(safeNextPath('/chat/mshy_equipe-deploiement_7f3a')).toBe('/chat/mshy_equipe-deploiement_7f3a');
    expect(safeNextPath('/chat/mshy_%C3%A9quipe%207f3a')).toBe('/chat/mshy_%C3%A9quipe%207f3a');
    expect(safeNextPath('/c/64f1c2a9e8b7d6c5b4a39281?autour=m1')).toBe('/c/64f1c2a9e8b7d6c5b4a39281?autour=m1');
  });

  test('absent ou vide ⇒ rien', () => {
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath('')).toBeNull();
  });

  test('refuse toute sortie du domaine : `//evil.com`, `https://…`, schémas, contre-obliques', () => {
    for (const hostile of ['//evil.com', '//evil.com/chat/x', 'https://evil.com', 'http://evil.com/c/1', 'javascript:alert(1)', '/\\evil.com', '\\\\evil.com', 'evil.com']) {
      expect({ hostile, next: safeNextPath(hostile) }).toEqual({ hostile, next: null });
    }
  });

  /** Le parseur d'URL RETIRE tabulations et retours à la ligne : `/\t/evil.com`
   * devient `//evil.com`, et `history.replaceState` LÈVE sur une adresse d'une
   * autre origine — dans l'effet de `SessionGate`, c'est l'application entière
   * qui tombe pour un lien forgé. */
  test('refuse les caractères de contrôle que le parseur d’URL efface', () => {
    for (const hostile of ['/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '/chat/x ', `/chat/x${String.fromCharCode(0)}`, `/chat/x${String.fromCharCode(127)}`]) {
      expect({ hostile: JSON.stringify(hostile), next: safeNextPath(hostile) }).toEqual({ hostile: JSON.stringify(hostile), next: null });
    }
  });
});

describe('safeNextPath — jamais une page à jeton d’e-mail (#10877)', () => {
  test('toute forme d’un chemin à secret ⇒ rien', () => {
    for (const hostile of SECRET_RETURN_PATHS) {
      expect({ hostile: JSON.stringify(hostile), next: safeNextPath(hostile) }).toEqual({ hostile: JSON.stringify(hostile), next: null });
    }
  });

  test('la forme normalisée est servie, jamais l’entrée brute', () => {
    expect(safeNextPath('/c/./abc')).toBe('/c/abc');
    expect(safeNextPath('/x/../chats')).toBe('/chats');
  });

  test('ni la page à jeton ni la landing ne survivent à `landingAfterSession`', () => {
    expect(landingAfterSession('/auth/magic-link?token=t', '/chats')).toBe('/chats');
    expect(landingAfterSession('/x/%2e%2e/reset-password', '/chats')).toBe('/chats');
  });
});

describe('landingAfterSession — `next` s’il est sûr, l’accueil sinon', () => {
  test('un `next` interne gagne', () => {
    expect(landingAfterSession('/chat/mshy_abc', '/')).toBe('/chat/mshy_abc');
  });

  test('un `next` absent ou hostile rend l’accueil fourni par l’appelant', () => {
    expect(landingAfterSession(null, '/')).toBe('/');
    expect(landingAfterSession('//evil.com', '/')).toBe('/');
    expect(landingAfterSession('https://evil.com', '/accueil')).toBe('/accueil');
  });
});

describe('/world est ouvert à tous : l’entrée ET le fil de l’invité y vivent (#10100)', () => {
  for (const sessionStatus of ['anonymous', 'guest', 'authenticated'] as const) {
    test(`${sessionStatus} ⇒ allow`, () => {
      expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'world' })).toBe('allow');
    });
  }
});

/**
 * « MES CONVERSATIONS » DEPUIS L'EN-TÊTE DE meeshy.me (#12500) — le bouton mène
 * à `/chats` pour TOUS, sans demander qui est là. C'est cette garde qui décide
 * de la suite : un compte y entre, tout autre visiteur part vers la connexion,
 * dont la destination par défaut est de nouveau `/chats`
 * (`routes/login-next.test.tsx`, « sans `next` : la liste »). La clé est
 * DÉRIVÉE de l'adresse : si `/chats` changeait de clé, la promesse du bouton
 * rougirait ici.
 */
describe('« Mes conversations » depuis l’en-tête : /chats exige un compte, et la connexion y ramène (#12500)', () => {
  const chatsKey = Object.entries(ROUTES).find(([, route]) => route.pattern === '/chats')?.[0] ?? '';

  test('`/chats` est la liste', () => expect(chatsKey).toBe('list'));

  test('un visiteur sans session ⇒ la connexion, même s’il n’a jamais vu l’accueil', () => {
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: chatsKey })).toBe('redirect-login');
  });

  test('l’invité d’un lien ⇒ la connexion : la liste exige un compte', () => {
    expect(resolveRouteAccess({ sessionStatus: 'guest', source: 'gateway', routeKey: chatsKey })).toBe('redirect-login');
  });

  test('un compte ⇒ ses conversations', () => {
    expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: chatsKey })).toBe('allow');
  });

  test('la connexion ouverte sans `next` revient sur `/chats`', () => {
    expect(landingAfterSession(null, ROUTES.list.pattern)).toBe('/chats');
  });

  test('la page de connexion elle-même reste ouverte au visiteur : aucune boucle', () => {
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'login' })).toBe('allow');
  });
});

/**
 * LA DÉSINSCRIPTION DES INVITATIONS (#19321) — le lien de l'e-mail s'ouvre
 * pour un NON-INSCRIT, par définition : exiger une session ici rendrait la
 * désinscription impossible à qui elle sert. Publique, comme `revokeSessions`.
 */
describe('invitationOptOut — publique, sans session requise (#19321)', () => {
  test('la route est déclarée à son adresse', () => {
    expect(ROUTES.invitationOptOut.pattern).toBe('/invitations/opt-out');
  });

  for (const sessionStatus of ['anonymous', 'guest', 'authenticated'] as const) {
    test(`${sessionStatus} ⇒ allow`, () => {
      expect(resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey: 'invitationOptOut' })).toBe('allow');
    });
  }
});
