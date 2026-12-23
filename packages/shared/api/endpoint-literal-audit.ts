/**
 * Apparie les chemins d'API ÉCRITS À LA MAIN dans un client aux routes que le
 * serveur sert réellement (#4588).
 *
 * ## Pourquoi cette règle existe, et ce qu'aucun test unitaire ne pouvait voir
 *
 * Le 2026-08-31, cinq chemins d'`AuthService.swift` rendaient **404** en
 * production — dont celui de la réinitialisation de mot de passe, avec trois
 * appelants. Six témoins les assertaient, et étaient verts :
 *
 *     XCTAssertEqual(mock.lastRequest?.endpoint, "/auth/password-reset/reset")
 *
 * Un témoin qui épingle un chemin ne peut vérifier qu'une chose : **que le
 * client est cohérent avec LUI-MÊME**. La comparaison avec ce que le serveur
 * SERT n'existait ni dans le code ni dans les tests. Aucune relecture ne
 * pouvait la faire ; seul l'appariement mécanique le pouvait.
 *
 * ## Ce que la comparaison doit tolérer, et pourquoi
 *
 * - **l'interpolation** : `"/conversations/\(id)/messages"` décrit la même
 *   adresse que `/api/v1/conversations/:conversationId/messages`. Les deux se
 *   réduisent à une forme où tout segment variable vaut `*`.
 * - **la chaîne de requête** : `"/links?offset=\(o)"` est le chemin `/links`.
 *   Sans ce retrait, six littéraux parfaitement valides seraient dénoncés — la
 *   première écriture de cet audit l'a fait.
 * - **le préfixe absent** : les sites d'appel écrivent un SUFFIXE
 *   (`/auth/login`), le manifeste un chemin complet. Un littéral déjà préfixé
 *   (`/api/…`) passe inchangé — c'est le cas des quatorze routes hors `/api/v1`.
 *
 * ## Ce que l'audit ne peut PAS vérifier, et pourquoi c'est assumé
 *
 * Un segment INTERPOLÉ est un joker : `"/me/preferences/\(category.rawValue)"`
 * apparie n'importe quelle route de même forme, parce que rien ici ne connaît
 * les valeurs que prend l'énumération. Le serveur sert une route par catégorie
 * (`/me/preferences/audio`, `…/video`, sept en tout) et non un `:param` ; les
 * sept sont bien servies, mais l'audit ne le SAIT pas — il ne peut que ne pas
 * accuser à tort.
 *
 * Le durcir avec une liste d'exemptions serait pire : une liste se périme au
 * premier site ajouté, en silence. Ce qui ferme vraiment ce trou est la
 * migration #4282 — `AuthEndpoint.verifyPhone` ne porte aucun joker, donc rien
 * à tolérer. **Cet audit couvre la période où des chemins restent écrits à la
 * main ; il rétrécit à mesure qu'elle finit.**
 *
 * Les cinq défauts de #4588 vivaient tous dans des segments LITTÉRAUX, qui
 * restent vérifiés en entier.
 *
 * ## Un client lit aussi des FICHIERS, et ils ont leur propre source (#22855)
 *
 * Le catalogue de stickers et ses films ne sont pas des routes de la
 * passerelle : l'hôte web les publie tels quels depuis `apps/web/public`. Un
 * littéral comme `/stickers/catalogue/films.json` désigne quelque chose si le
 * FICHIER existe. `publishedFiles` porte cette seconde source ; elle se
 * compare au chemin tel qu'il est écrit, jamais sous le préfixe de l'API, et
 * en entier — un dossier n'est pas un fichier. Un nom de fichier interpolé
 * (`\(name).json`) apparie un fichier de même forme, pour la même raison
 * qu'un segment interpolé apparie une route de même forme.
 */

/** Réduit un chemin à sa forme comparable : sans requête, segments variables neutralisés. */
export function canonicalPath(path: string): string {
  const withoutQuery = path.split('?')[0] ?? '';
  return withoutQuery
    .split('/')
    .map((segment) => (segment.startsWith(':') || segment === '*' ? '*' : segment))
    .join('/');
}

/** La forme comparable d'un littéral Swift, interpolations comprises. */
export function canonicalSwiftLiteral(literal: string): string {
  return canonicalPath(literal.replace(/\\\([^)]*\)/g, '*'));
}

export interface EndpointLiteralSite {
  readonly file: string;
  readonly line: number;
  readonly literal: string;
}

/**
 * Deux formes, apprises d'un défaut que la première ratait.
 *
 * `CALL_SITE` attrape `endpoint: "…"` — la forme nominale. Mais un chemin peut
 * s'écrire AILLEURS qu'au site d'appel : `StatusService.Mode.endpoint` le
 * rendait depuis une propriété calculée, `PendingStatusQueue` le composait dans
 * une variable locale. Les deux ont survécu à la migration ET à l'audit, pour
 * la même raison : je cherchais une SYNTAXE D'APPEL au lieu de chercher un
 * CHEMIN.
 *
 * `ANY_PATH` cherche donc tout littéral qui a la forme d'un chemin. Il ne
 * s'applique qu'aux fichiers écrits à la main : le catalogue GÉNÉRÉ écrit des
 * chemins, c'est son métier.
 */
const CALL_SITE = /endpoint: "([^"]*)"/g;
const ANY_PATH = /"(\/[a-zA-Z0-9][A-Za-z0-9._~\-/]*(?:\\\([^)]*\)[A-Za-z0-9._~\-/]*)*)"/g;

/**
 * Toute route du serveur commence par un segment en minuscules ; les segments
 * de conteneur iOS (`/Data/Application/`, `/Library/`, `/Users/`, `/Documents/`)
 * commencent par une majuscule. Un littéral à première lettre majuscule est un
 * chemin de FICHIER, pas un endpoint — règle générale, gardée par un témoin
 * qui vérifie qu'aucune route du manifeste ne la contredit.
 */
const FILE_SYSTEM_PATH = /^\/[A-Z]/;

/** Le dossier des énumérations générées — il écrit des chemins par construction. */
export const GENERATED_ENDPOINTS_DIR = 'Networking/Endpoints';

/** Tous les chemins écrits à la main dans une source Swift. */
export function endpointLiteralsIn(file: string, source: string): readonly EndpointLiteralSite[] {
  if (file.includes(GENERATED_ENDPOINTS_DIR)) return [];
  const sites: EndpointLiteralSite[] = [];
  source.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) return;
    const seen = new Set<string>();
    for (const pattern of [CALL_SITE, ANY_PATH]) {
      for (const match of line.matchAll(pattern)) {
        const literal = match[1] ?? '';
        if (!literal.startsWith('/') || literal.includes(' ') || !literal.includes('/', 1)) continue;
        if (FILE_SYSTEM_PATH.test(literal)) continue;
        if (seen.has(literal)) continue;
        seen.add(literal);
        sites.push({ file, line: index + 1, literal });
      }
    }
  });
  return sites;
}

/**
 * Les littéraux qui ne correspondent à AUCUNE route servie — c'est-à-dire les
 * 404 que le client ne peut pas voir venir.
 *
 * `apiPrefix` est le préfixe que la couche de transport ajoute aux suffixes
 * (`/api/v1`). Il est passé, jamais deviné : un client qui changerait de
 * préfixe ferait sinon mentir cet audit dans le sens rassurant.
 */
export function unmatchedEndpointLiterals(
  sites: readonly EndpointLiteralSite[],
  servedPaths: readonly string[],
  apiPrefix: string,
  publishedFiles: readonly string[] = []
): readonly EndpointLiteralSite[] {
  // Le joker FINAL d'une route Fastify (`/attachments/file/*`) sert tout le
  // reste du chemin, sur un segment ou plus ; un `:param` n'en vaut qu'un.
  const served = servedPaths.map((path) => ({
    segments: canonicalPath(path).split('/'),
    rest: (path.split('?')[0] ?? '').endsWith('/*'),
  }));
  const matches = (candidate: string): boolean => {
    const wanted = candidate.split('/');
    return served.some(
      ({ segments, rest }) =>
        (rest ? wanted.length >= segments.length : wanted.length === segments.length) &&
        segments.every((segment, index) => {
          const other = wanted[index] ?? '';
          return segment === '*' || other === '*' || segment === other;
        })
    );
  };
  // Un littéral fini par `/` est un DÉBUT de route, cherché dans une adresse ou
  // complété ailleurs : il ne compte que si une route plus longue commence par
  // lui, segment pour segment. Un `:param` ne le couvre pas.
  const opensServedRoute = (candidate: string): boolean => {
    const wanted = candidate.replace(/\/+$/, '').split('/');
    return served.some(
      ({ segments }) =>
        segments.length > wanted.length && wanted.every((segment, index) => segment === segments[index])
    );
  };
  const published = publishedFiles.map((path) => path.split('/'));
  const isPublished = (candidate: string): boolean => {
    const wanted = candidate.split('/');
    return published.some(
      (segments) =>
        segments.length === wanted.length &&
        segments.every((segment, index) => fileSegmentMatches(wanted[index] ?? '', segment))
    );
  };
  return sites.filter((site) => {
    // Le PRÉFIXE lui-même n'est pas une route : `MeeshyConfig` le déclare
    // (`/api/v1`) pour composer les URL. Le chercher parmi les routes servies
    // n'a pas de sens — c'est le seul littéral en forme de chemin dont
    // l'ABSENCE du manifeste est correcte.
    if (site.literal === apiPrefix) return false;
    const suffix = canonicalSwiftLiteral(site.literal);
    const prefixed = suffix.startsWith('/api') ? suffix : `${apiPrefix}${suffix}`;
    if (site.literal.endsWith('/') && (opensServedRoute(prefixed) || opensServedRoute(suffix))) return false;
    return !matches(prefixed) && !matches(suffix) && !isPublished(suffix);
  });
}

/**
 * Un segment écrit par le client désigne-t-il ce segment d'un fichier publié ?
 * À l'identique, ou par sa FORME quand une part en est interpolée
 * (`*.json` désigne `core.json`, jamais `core.lottie`).
 */
function fileSegmentMatches(wanted: string, published: string): boolean {
  if (wanted === published) return true;
  if (!wanted.includes('*')) return false;
  const shape = wanted
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${shape}$`).test(published);
}
