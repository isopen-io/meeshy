/**
 * Le pas-de-deux du descripteur, écrit UNE fois (#21718, suite d'#21658).
 *
 * `Tests · web` a rendu 200 rouges sur `dev` le 2026-12-04 parce que cinq
 * fichiers de témoins avaient muté un prototype sans le rendre. Deux formes,
 * toutes deux illisibles :
 *
 *   1. L'OMBRE. `HTMLElement.prototype.animate = original` ne REND rien :
 *      `animate` vit sur `Element.prototype`, donc cette ligne CRÉE une
 *      propriété PROPRE qui masque l'originale pour tout le reste du
 *      processus. **Un `x.p = original` ne rend un état que si `original`
 *      venait d'une propriété PROPRE de `x`** ; sinon il en fabrique une, et
 *      la branche « il n'y en avait pas » est un `delete`, jamais une
 *      affectation.
 *   2. L'ACCESSEUR SANS MUTATEUR. Un `get()` sans `set` rend la propriété en
 *      LECTURE SEULE pour tout le processus ; les modules étant en mode
 *      strict, `el.scrollTop = x` y LÈVE au lieu d'être ignoré, ce qui casse
 *      le RENDU des fichiers suivants. 195 rouges à lui seul.
 *
 * Ces deux dettes se paient ICI, pas chez l'auteur du témoin : il appelle, il
 * garde le `rendre` qu'on lui donne, et il l'appelle dans son `afterEach`.
 * `scripts/check-test-prototype-restoration.mjs` refuse les deux formes dans
 * tout fichier de témoins.
 */

export type RendrePrototype = () => void;

type Cible = object;

const descripteurHerite = (cible: Cible, cle: PropertyKey): PropertyDescriptor | undefined => {
  let courant: object | null = cible;
  while (courant) {
    const trouve = Object.getOwnPropertyDescriptor(courant, cle);
    if (trouve) return trouve;
    courant = Object.getPrototypeOf(courant) as object | null;
  }
  return undefined;
};

/**
 * Un accesseur de test posé sur un prototype a DEUX dettes : être rendu, et
 * porter un mutateur. Celui-ci paie la seconde — il écrit la valeur sur
 * l'INSTANCE, ce que fait tout accesseur de disposition du DOM réel, et ce qui
 * empêche une affectation de lever en mode strict.
 */
const mutateurParDefaut = (cle: PropertyKey) =>
  function ecrireSurInstance(this: object, valeur: unknown): void {
    Object.defineProperty(this, cle, { value: valeur, configurable: true, enumerable: true, writable: true });
  };

const descripteurPose = (cible: Cible, cle: PropertyKey, demande: PropertyDescriptor): PropertyDescriptor => {
  const remplace = descripteurHerite(cible, cle);
  const enumerable = demande.enumerable ?? remplace?.enumerable ?? false;
  const lecteur = demande.get;
  const ecrivain = demande.set;

  if (lecteur === undefined && ecrivain === undefined) {
    return { value: demande.value, writable: demande.writable ?? true, enumerable, configurable: true };
  }

  const accesseur: PropertyDescriptor = { enumerable, configurable: true };
  if (lecteur !== undefined) accesseur.get = lecteur;
  accesseur.set = ecrivain ?? mutateurParDefaut(cle);
  return accesseur;
};

/**
 * Pose `descripteur` sur `cible[cle]` et rend une fonction qui REND l'état
 * d'avant — par descripteur s'il y en avait un, par `delete` s'il n'y en avait
 * pas. La propriété posée est toujours `configurable` : sans cela, rien ne se
 * rendrait.
 *
 * La fonction rendue est sans effet si quelqu'un a reposé la propriété depuis :
 * elle ne défait que SA pose.
 */
export const patchPrototype = (cible: Cible, cle: PropertyKey, descripteur: PropertyDescriptor): RendrePrototype => {
  const avant = Object.getOwnPropertyDescriptor(cible, cle);
  const pose = descripteurPose(cible, cle, descripteur);
  Object.defineProperty(cible, cle, pose);

  let rendu = false;
  return () => {
    if (rendu) return;
    const courant = Object.getOwnPropertyDescriptor(cible, cle);
    if (courant === undefined) return;
    const estNotre = courant.value === pose.value && courant.get === pose.get && courant.set === pose.set;
    if (!estNotre) return;
    rendu = true;
    if (avant === undefined) Reflect.deleteProperty(cible, cle);
    else Object.defineProperty(cible, cle, avant);
  };
};

/** Remplace une méthode ou une valeur. Raccourci de `patchPrototype` pour le cas nominal. */
export const stubPrototype = (cible: Cible, cle: PropertyKey, valeur: unknown): RendrePrototype =>
  patchPrototype(cible, cle, { value: valeur });

/** Pose plusieurs descripteurs et rend tout, dans l'ordre INVERSE de la pose. */
export const patchPrototypes = (
  entrees: ReadonlyArray<readonly [Cible, PropertyKey, PropertyDescriptor]>,
): RendrePrototype => {
  const rendus = entrees.map(([cible, cle, descripteur]) => patchPrototype(cible, cle, descripteur));
  return () => {
    for (const rendre of [...rendus].reverse()) rendre();
  };
};
