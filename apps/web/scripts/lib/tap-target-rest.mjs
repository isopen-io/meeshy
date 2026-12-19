/**
 * CE QUI MESURE UNE CIBLE DE 44 DOIT L'AVOIR LAISSÉE SE POSER — ET CELA SE DÉRIVE,
 * JAMAIS NE SE LISTE (#24609, suite de #24563).
 *
 * #24563 a tranché que la loi des 44 pt porte sur la boîte RENDUE, et posé
 * `ciblesAuRepos` qui la mesure correctement. Son inventaire a trouvé une seconde
 * famille, bien plus large : **des gardes qui mesurent la boîte rendue sans attendre
 * que la couche cesse de bouger**. Remesuré ici avant d'être cru (leçon 261) :
 * **28 fichiers, 64 sites**, là où l'issue en annonçait « ~30 sites, 25 fichiers ».
 *
 * Mais le défaut n'était pas l'absence d'attente — c'était l'absence de DÉFINITION.
 * Mesuré dans le même balayage : **dix-huit fichiers** attendaient « que ça ne bouge
 * plus », avec **sept prédicats distincts**, et les deux cas qui comptent tombaient de
 * part et d'autre :
 *
 * | prédicat trouvé dans le dépôt | une PULSATION | une TRANSITION CSS en cours |
 * |---|---|---|
 * | `playState !== 'running'` | jamais au repos (attend le délai) | retenue ✓ |
 * | `… \|\| iterations === Infinity` | au repos ✓ | retenue ✓ |
 * | `… \|\| endTime === Infinity` | au repos ✓ | retenue ✓ |
 * | `!(a instanceof CSSTransition) \|\| …` | jamais au repos | **ignorée** ✗ |
 * | `a instanceof CSSTransition \|\| … \|\| endTime === Infinity` | au repos ✓ | **ignorée** ✗ |
 * | `getAnimations().length === 0` | jamais au repos | retenue ✓ |
 * | `playState === 'finished'` | jamais au repos | retenue, mais une annulée non plus |
 *
 * Quatre de ces copies écartaient les transitions CSS — c'est-à-dire précisément le
 * mouvement par lequel une couche ENTRE, et que leur propre commentaire disait
 * attendre. Une règle qui a sept écritures n'en a aucune.
 *
 * ── POURQUOI UNE DÉRIVATION, ET PAS UNE LISTE ────────────────────────────────
 *
 * Une liste choisie à la main est du même genre que l'erreur qu'elle corrige : elle
 * ferme la classe dans la langue où on l'a énoncée (leçon 261, et le reproche fait au
 * premier remède de `gates-transverses.mjs`). Un garde NOUVEAU qui mesure une cible
 * n'apparaîtrait dans aucune liste — et son silence aurait la forme d'une
 * autorisation.
 *
 * On dérive donc du CONTENU : une ligne qui compare une géométrie RELEVÉE au plancher
 * de 44. Et l'on n'exige pas l'attente de tout le monde, parce qu'elle n'est pas
 * toujours nécessaire : un document prérendu sans script de page n'anime rien, un
 * relevé attendu par STABILITÉ DE VALEUR (deux lectures identiques) a déjà mieux, et
 * un verdict pur qui reçoit un rect ne mesure rien. Ces cas-là DÉCLARENT leur raison,
 * par écrit, à côté de la mesure — ce qui est la seule chose qu'un balayage ne peut
 * pas deviner et la seule qu'un relecteur veut lire.
 */

/** Les deux marques qu'une mesure doit porter : ce qui est comparé, et à quoi. */
const PLANCHER = /(TAP_FLOOR|MIN_TARGET|CIBLE_MIN|\b44\b|\b43\.5\b)/;
const GEOMETRIE = /(height|width|hauteur|largeur|taille|\bbox\b|rect|cible|size)/i;
const COMPARAISON = /(>=|<=|<|>)/;

/** L'attente, comme APPEL — jamais comme mot dans une phrase : un commentaire ne pose rien. */
const ATTENTE = /\b(auRepos|reachAtRest|ciblesAuRepos)\s*\(/;

/** La raison écrite, pour un relevé qui n'a rien à attendre. Elle se lit, donc elle se nomme. */
const DECLARATION = /repos\s*:/;

/**
 * Les commentaires partent AVANT le balayage : une prose qui cite `auRepos` n'attend rien.
 *
 * Un bloc retiré garde ses SAUTS DE LIGNE : sans cela, le numéro rendu est celui du texte
 * dépouillé, et le message envoie le relecteur à la mauvaise ligne — mesuré, `check-lens.mjs`
 * désignait la 584 pour une mesure qui vit à la 1123.
 */
export const sansCommentaires = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (bloc) => '\n'.repeat((bloc.match(/\n/g) ?? []).length))
    .split('\n')
    .map((ligne) => ligne.replace(/(^|[^:])\/\/.*$/, '$1'))
    .join('\n');

/** Les lignes de [source] qui comparent une géométrie relevée au plancher de 44. */
export const mesuresDeCible = (source) =>
  sansCommentaires(source)
    .split('\n')
    .map((texte, index) => ({ ligne: index + 1, texte }))
    .filter(({ texte }) => PLANCHER.test(texte) && GEOMETRIE.test(texte) && COMPARAISON.test(texte) && !/^\s*(const|let|export const)\s+\w+\s*=\s*44;/.test(texte));

/**
 * LE VERDICT D'UN FICHIER — pur, sans système de fichiers.
 *
 * `attend` ⇒ conforme. `declare` ⇒ conforme, et la raison est lisible à côté de la
 * mesure. Ni l'un ni l'autre ⇒ le garde mesure une cible pendant qu'elle peut bouger.
 */
export const classerGarde = ({ chemin, source }) => {
  const mesures = mesuresDeCible(source);
  if (mesures.length === 0) return { chemin, mesures: 0, verdict: 'ne mesure aucune cible' };
  const nu = sansCommentaires(source);
  if (ATTENTE.test(nu)) return { chemin, mesures: mesures.length, verdict: 'attend le repos' };
  if (DECLARATION.test(source)) return { chemin, mesures: mesures.length, verdict: 'déclare sa raison' };
  return { chemin, mesures: mesures.length, verdict: 'MESURE SANS ATTENDRE', lignes: mesures.map((m) => m.ligne) };
};

/** Ce qu'un verdict rouge met dans son message : le fichier, ses lignes, et rien d'autre. */
export const resumeGardes = (gardes) =>
  gardes
    .filter((g) => g.verdict === 'MESURE SANS ATTENDRE')
    .map((g) => `${g.chemin}:${(g.lignes ?? []).join(',')}`)
    .sort();

/**
 * UNE COPIE LOCALE DE LA LOI DU REPOS — l'autre moitié du cliquet.
 *
 * Interroger `getAnimations()` pour décider si « ça bouge encore » est exactement ce
 * que le site unique fait, et sept fois ce que le dépôt faisait. Une interrogation
 * HORS du site unique doit donc dire pourquoi elle n'est pas lui : une attente de
 * STABILITÉ (deux lectures identiques) est une autre question, plus forte, et une
 * assertion SUR une animation précise (« cette plaque a-t-elle fini ? ») n'est pas une
 * mise au repos. Les deux se déclarent.
 */
const INTERROGE_LE_MOUVEMENT = /getAnimations\s*\([^)]*\)[\s\S]{0,180}?(playState|\.length\s*===\s*0)/;

export const classerCopieDuRepos = ({ chemin, source }) => {
  const nu = sansCommentaires(source);
  if (!INTERROGE_LE_MOUVEMENT.test(nu)) return { chemin, verdict: "n'interroge pas le mouvement" };
  if (DECLARATION.test(source)) return { chemin, verdict: 'déclare sa raison' };
  return { chemin, verdict: 'COPIE LOCALE DE LA LOI DU REPOS' };
};
