/**
 * Le VERDICT d'une lecture de non-lu — déclaré UNE fois (#20825).
 *
 * ─── Pourquoi un verdict, alors qu'un entier semblait suffire ────────────────
 *
 * Les deux lois de comptage FAIL-OPEN vers zéro, et c'est le bon réflexe
 * d'affichage : « un badge à 0 est faux, un écran qui explose est pire »
 * (`unreadCountsCore`). Mais la valeur rendue est alors indistinguable d'un
 * zéro MESURÉ, et quatre émetteurs de `conversation:unread-updated` la servent
 * comme une vérité — sur un événement que les deux clients recopient
 * AUTORITAIREMENT (`unreadBridgeField.ts`). Un accroc Mongo d'une requête
 * poussait donc « tu n'as rien de non lu, et tu n'as aucun pont » : pastille
 * éteinte, pastille d'icône d'app décrémentée côté iOS, surcharge optimiste
 * effacée côté web. **Et « rien ne le répare » est une EXAGÉRATION, mesurée
 * par l'audit de #20939** : la liste des conversations tourne au défaut
 * `staleTime: 30_000` (`apps/web/src/lib/api/query-client.ts`), avec
 * `refetchOnMount` / `refetchOnWindowFocus` par prédicat — un effacement se
 * rattrape donc au prochain remontage ou retour de focus hors de la fenêtre de
 * grâce. Ce qui reste vrai, et suffit : rien ne le répare DANS l'intervalle, et
 * la pastille d'icône d'app iOS est écrite en cache DISQUE, donc elle survit au
 * redémarrage. La phrase « `staleTime: Infinity` » vivait sur quatre sites et
 * dimensionnait la gravité de toute la famille #20825 / #20873 / #20939 : elle
 * se corrige partout plutôt que de se propager (#20981).
 *
 * **Le contrat à trois états du pont ne pouvait pas le voir.** Il distingue
 * « j'ai calculé » de « je n'ai pas calculé » sur le PONT ; l'effacement
 * rentrait par la couche du COMPTEUR, et un entier ne peut pas dire « je ne
 * sais pas ». C'est la même leçon que `planOutcome.ts` : *une ignorance qui ne
 * peut pas se dire devient une affirmation.*
 *
 * ─── Pourquoi `complete` et pas `null` ──────────────────────────────────────
 *
 * Parce que les deux moitiés sont utiles à deux publics DIFFÉRENTS, en même
 * temps : les lectures REST et la liste veulent le repli d'AFFICHAGE (des
 * zéros, mêmes clés — rien ne change pour elles), et les émetteurs temps réel
 * veulent le VERDICT. Un `null` au `catch` aurait forcé chaque lecteur
 * d'affichage à refabriquer le repli, donc à le refabriquer DIFFÉREMMENT.
 * C'est la forme que le dépôt emploie déjà pour une lecture bornée dont la
 * troncature se dit par le verdict (`LiveParticipantScan<Row>` :
 * `{ rows, complete }`).
 *
 * ─── Les deux fabriques, et pourquoi on n'écrit pas l'objet à la main ───────
 *
 * Même raison que `bridgeComputed` / `bridgeNotComputed` : un site qui
 * construit `{ counts, complete: true }` à la main peut se tromper de
 * polarité, et le compilateur ne voit rien. Nommer les deux phrases rend le
 * site FINDABLE et le fait participer au renommage.
 */

/** Le non-lu de PLUSIEURS clés (participants, ou conversations) + son verdict. */
export interface MeasuredUnreadCounts {
  readonly counts: ReadonlyMap<string, number>;
  /**
   * `false` ⇒ **au moins une clé n'est pas prouvée** : pour celles-là, `counts`
   * est un repli d'AFFICHAGE. Un émetteur qui sert
   * `conversation:unread-updated` doit se TAIRE pour elles — il ne pousse ni
   * compteur ni ordre d'effacement de pont.
   *
   * Invariant, tenu par les fabriques qui sont les seules à écrire cet objet :
   * `complete === (unproven.size === 0)`.
   */
  readonly complete: boolean;
  /**
   * LESQUELLES ne sont pas prouvées — et c'est la moitié qui décide quand une
   * lecture porte PLUSIEURS clés (#20825, audit adversarial).
   *
   * Un verdict uniquement GLOBAL échangeait un mauvais arbitrage contre un
   * autre : l'instantané de reconnexion porte toutes les conversations du
   * lecteur, **sans borne** (118 mesurées en production le 2026-08-26), donc
   * « une seule tombe ⇒ je me tais » rend muet un instantané sur dix dès que
   * le taux d'échec par requête atteint un pour mille — et ces échecs sont
   * CORRÉLÉS à la cause même de la reconnexion (élection de réplica,
   * déploiement, bascule réseau). Le grain par clé sert les 117 prouvées et ne
   * tait que celle qui est tombée.
   */
  readonly unproven: ReadonlySet<string>;
  /**
   * Parmi `unproven`, celles dont le retard dépasse la fenêtre lue (#26466) : leur compte est un minimum, ce n'est pas
   * une panne. Leur pastille est déjà pleine (« 99+ »), et la liste rend leur compte exact.
   */
  readonly beyondWindow?: ReadonlySet<string>;
}

const NOTHING_UNPROVEN: ReadonlySet<string> = new Set();

/** Le non-lu d'UNE clé + son verdict. Même loi, autre grain. */
export interface MeasuredUnreadCount {
  readonly count: number;
  readonly complete: boolean;
}

/** « J'AI TOUT COMPTÉ. » */
export const unreadCountsMeasured = (counts: ReadonlyMap<string, number>): MeasuredUnreadCounts => ({
  counts,
  complete: true,
  unproven: NOTHING_UNPROVEN,
});

/**
 * « JE N'AI PAS COMPTÉ. » Le repli d'affichage voyage quand même — les
 * lecteurs REST en ont besoin, et le fabriquer ici garantit qu'il est le MÊME
 * pour tous.
 */
export const unreadCountsUnproven = (fallback: ReadonlyMap<string, number>): MeasuredUnreadCounts => ({
  counts: fallback,
  complete: false,
  unproven: new Set(fallback.keys()),
});

/**
 * « J'EN AI COMPTÉ CERTAINES. » Le cas d'une lecture à PLUSIEURS clés dont une
 * partie seulement est tombée.
 *
 * Elle rend `complete: true` quand l'ensemble est vide — c'est la fabrique qui
 * tient l'invariant, et c'est pour cela qu'un appelant n'écrit jamais l'objet
 * à la main : écrire `complete: false` avec un ensemble vide dirait « quelque
 * chose est faux, mais rien n'est faux », et aucun consommateur ne saurait
 * lequel des deux croire.
 */
export const unreadCountsPartlyProven = (
  counts: ReadonlyMap<string, number>,
  unproven: ReadonlySet<string>
): MeasuredUnreadCounts => ({
  counts,
  complete: unproven.size === 0,
  unproven: unproven.size === 0 ? NOTHING_UNPROVEN : unproven,
});

/** « CELLES-LÀ SONT PLUS LOIN QUE CE QUE J'AI LU. » Le reste du verdict ne change pas. */
export const unreadCountsBeyondWindow = (
  measured: MeasuredUnreadCounts,
  beyond: ReadonlySet<string>
): MeasuredUnreadCounts =>
  beyond.size === 0
    ? measured
    : { ...unreadCountsPartlyProven(measured.counts, new Set([...measured.unproven, ...beyond])), beyondWindow: beyond };

/** « J'AI COMPTÉ. » */
export const unreadCountMeasured = (count: number): MeasuredUnreadCount => ({ count, complete: true });

/**
 * « JE N'AI PAS COMPTÉ. » Le repli d'affichage voyage quand même — comme pour
 * les fabriques à plusieurs clés ci-dessus, et pour la même raison : les
 * lectures REST en ont besoin, et le fabriquer ICI garantit qu'il est le même
 * pour tous.
 *
 * Il vaut **zéro par défaut**, ce qu'il a toujours valu : un appelant qui n'a
 * RIEN pu compter n'a rien d'autre à offrir. Mais un appelant qui a compté sur
 * une lecture AUXILIAIRE tombée tient un nombre, et ce nombre est le meilleur
 * repli d'affichage disponible — c'est le cas du masquage personnel illisible
 * (#20873), où zéro serait la direction COLLANTE que #20825 existe pour
 * fermer, pendant qu'un compte un peu trop haut s'éteint au premier
 * défilement. Le passer est donc le cas le plus utile de cette fabrique, pas
 * une exception.
 */
export const unreadCountUnproven = (fallback = 0): MeasuredUnreadCount => ({
  count: fallback,
  complete: false,
});
