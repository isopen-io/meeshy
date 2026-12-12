/**
 * LE BUDGET D'UNE DÉCLARATION DE CAPTURE, DÉPENSÉ ICI ET RENDU QUAND L'AVIS
 * ÉTAIT DÉJÀ ÉCRIT (#23402).
 *
 * ## Le défaut
 *
 * `recordContentCapture` débite `SOCKET_RATE_LIMITS.MESSAGE_CAPTURE` AVANT la
 * garde de déduplication `dedup.setnx(onceKey, …)` qui vit dans `noticeOne`.
 * Une déclaration rejouée au même `captureId`, pour les mêmes messages et la
 * même sorte, rend `already-noticed` — rien n'est écrit, rien n'est diffusé —
 * et le jeton restait consommé.
 *
 * C'est la forme de #21945 (l'envoi) et de #22036 (les quatre réactions), posée
 * à la question que ces deux lots laissent ouverte : *quel autre budget du
 * temps réel est débité au-dessus d'une garde qui rend l'écriture inutile ?*
 *
 * **Le fichier portait déjà le bon ordre une fonction plus bas** : son SECOND
 * budget, `MESSAGE_CAPTURE_NOTICES_HOURLY`, est vérifié APRÈS le `setnx`. Un
 * seul des deux budgets du fichier était mal placé — et c'est le plus serré.
 *
 * ## Sévérité — plus HAUTE que #21945, et il faut le dire
 *
 * Les deux lots précédents étaient des imprécisions de budget. Celui-ci perd
 * une annonce de confidentialité, pour deux raisons qui se composent.
 *
 * **Le rejeu est PRESCRIT par le contrat client, sur les deux clients qui
 * l'implémentent.** `ContentCaptureService.sendContentCapture` (iOS) tente le
 * socket puis se replie sur REST quand il est « absent ou muet », et son
 * doc-comment l'écrit : « Le même `captureId` voyage sur les deux : la
 * passerelle dédoublonne, un repli après une échéance ne crée rien de plus. »
 * C'était vrai de l'AVIS et faux du BUDGET — un socket qui a atteint le serveur
 * mais dont l'ack s'est perdu avait déjà débité, et le repli débitait une
 * seconde fois. `ContentCaptureReporter.kt` (Android) porte le même contrat.
 *
 * **Et le seau est le plus SERRÉ de la famille : 6 par minute**, par acteur et
 * par conversation — contre 20/min pour `MESSAGE_SEND` et 30/min pour les
 * réactions. Trois captures sur un réseau instable épuisaient la minute.
 *
 * Un budget épuisé rend `rate-limited`, donc **l'avis n'est pas écrit** — et cet
 * avis est la seule chose qui apprend à la victime que son contenu éphémère ou à
 * vue unique a été capturé (décision porteur du 2026-10-07, #9617). Le capteur
 * n'avait rien à faire pour l'obtenir : le repli du client le produisait seul.
 *
 * ## `already-noticed` ne veut PAS dire « rejeu », et l'appelant doit le savoir
 *
 * Relevé par l'audit adversarial du lot. `tallyOnExistingNotice` rend cette
 * valeur dans **cinq** situations, dont trois ne sont pas des rejeux :
 *
 * | situation | est-ce un rejeu ? |
 * |---|---|
 * | `!isNewCapture && seconds === 0` | **oui** — le vrai rejeu |
 * | l'avis n'a pas d'id mémorisé, ou la déclaration n'a pas de `captureId` | partiellement |
 * | l'avis est **supprimé, mort, ou ne nomme pas ce message** | non |
 * | le compte a atteint `MAX_CAPTURE_COUNT` (99) | **non** — c'est une capture NEUVE |
 * | la réécriture a **levé** (le `catch`) | non — c'est un échec d'écriture, et son rendu relève de #20795 |
 *
 * La troisième ligne est atteignable sans aucun montage : la rétention d'un
 * avis (24 h) est plus COURTE que la vie de sa clé « déjà annoncé » (~48 h),
 * donc il existe pour chaque message une fenêtre où l'`onceKey` survit à l'avis.
 * Une déclaration qui nomme ce message y est remboursable.
 *
 * C'est la leçon 261 une fois de plus, et à un endroit nouveau : ce n'est pas
 * une liste de SITES qui portait deux affirmations, c'est **la valeur d'un type
 * somme**. « Ce site rend `already-noticed` » est vérifiable ; « `already-noticed`
 * signifie rejeu » est faux. Suivi : #23408.
 *
 * Ce que ces classes coûtent est BORNÉ par l'allocation, et aucune n'ajoute
 * d'information à l'appelant (`noticedMessageIds` discrimine déjà, et une sonde
 * qui PASSE le juge écrit un avis, donc se dénonce à la conversation) — c'est
 * pourquoi elles sont un suivi et non un blocage.
 *
 * ## Le discriminant du rendu est CONSERVATEUR, par décision
 *
 * Rendu seulement si la déclaration n'a produit QUE des `already-noticed`, et au
 * moins un : ni `written`, ni `tallied`, ni `not-written`, ni `budget-spent`.
 *
 * Une déclaration dont les messages sont simplement **non annonçables** — le
 * sien, pas lu, hors de la fenêtre d'affichage, loi de sortie muette — ne se
 * rend PAS, bien qu'elle n'écrive rien non plus. C'est la différence entre un
 * REJEU (le client redit ce que le serveur a déjà absorbé) et un SONDAGE (le
 * client apprend ce que le juge pense d'un message). Rendre le second ferait du
 * juge une lecture gratuite : on fermerait un défaut de budget en ouvrant une
 * surface d'énumération sur ce qui est éphémère et sur ce qui a été lu.
 *
 * ## Pourquoi le rendu est BORNÉ
 *
 * Même raison que ses deux aînés : un rendu INCONDITIONNEL ferait d'un no-op une
 * suite de lectures gratuite et sans plafond. `MESSAGE_CAPTURE_REPLAY` la borne,
 * et au-delà un rejeu paie comme toute déclaration.
 *
 * Deux propriétés qui le rendent livrable :
 *
 * - **la dégradation est MONOTONE** — allocation épuisée ⇒ le comportement
 *   redevient exactement celui d'avant ce lot ;
 * - **l'allocation décide du RENDU, jamais de ce qui est SERVI** — aucun refus
 *   neuf, aucun code client à lire, aucune moitié cliente à livrer.
 *
 * ## Le SECOND site, trouvé par le balayage de la classe entière
 *
 * Le premier jet de ce lot ne rendait que le jeton de la DÉCLARATION, et son
 * doc-comment affirmait du budget horaire des avis qu'il « n'a rien à rendre ».
 * Vrai de `noticeOne`, **faux de `tallyOnExistingNotice`** : ce second site
 * débite AVANT sa garde de no-op, et c'est le MÊME rejeu qui l'atteint. Le
 * jeton horaire — **30 par HEURE**, bien plus serré en pratique que les 6 par
 * minute de la déclaration — était donc brûlé six fois pour une capture.
 *
 * Une phrase pour deux sites : c'est la leçon 261 (une énumération porte DEUX
 * affirmations), commise dans le lot qui l'invoquait. Le relevé qui l'a
 * trouvée partait de la TABLE des budgets, pas des sites déjà corrigés.
 *
 * **Et il ne se DÉPLACE pas sous sa garde, il se REND** : l'ordre actuel est
 * celui que #18830 a écrit pour qu'un refus de budget ne consomme pas les clés
 * « déjà vu », donc ne perde ni la capture ni sa durée. Descendre le débit
 * échangerait un défaut de budget contre une perte de donnée.
 *
 * **Ce jeton ne voyage plus jusqu'ici depuis #23409.** Il se rend au MESSAGE qui
 * n'a rien écrit, sans allocation, et le canal `extras` de `rendre` a disparu
 * avec lui. La portée déclaration produisait deux symptômes — un jeton jeté
 * parce qu'un VOISIN avait écrit, et un rejeu qui ÉPINGLAIT le plafond horaire,
 * fermant la capture suivante, neuve et légitime. Ce qui dissout l'objection
 * d'alors (« deux allocations laisseraient l'une ouverte quand l'autre est
 * fermée ») : il n'y en a toujours qu'UNE, celle de la déclaration, parce que le
 * seau horaire borne les ÉCRITURES — un avis écrit GARDE son jeton — et que son
 * rendu n'ouvre donc aucune lecture à borner.
 *
 * ## Une famille VOISINE, et ce n'est pas celle-ci
 *
 * `noticeOne` consomme son jeton horaire puis, si `postSystemNotice` rend `null`,
 * retourne `'not-written'` en laissant le jeton consommé. Ce n'est PAS la classe
 * de ce module — le geste n'est pas un rejeu et n'a rien d'idempotent : c'est la
 * famille `givenBackOnFailure` (#20795), « un débit accepté dont l'écriture n'a
 * pas eu lieu se rend ». Elle a sa propre question d'allocation (l'allocation de
 * REJEU n'a pas de sens pour un échec de base), donc son propre lot : **#23406**.
 *
 * ## Ce que ce module ne rend PAS
 *
 * - **Le jeton d'une déclaration REFUSÉE** — non-participant, conversation
 *   close, budget déjà plein. Un geste refusé coûte une unité partout dans le
 *   dépôt (#20795) : la structure l'interdit plutôt que de le recommander, le
 *   refus rendant un budget dont `rendre` est un no-op.
 * - **Le jeton d'une fenêtre qui a ROULÉ**, ni celui que la grappe n'a pas
 *   compté — `SocketRateLimiter.giveBack` prend le DÉBIT, pas sa seule fenêtre
 *   (`clusterCounted`, #21946).
 */
import type { RateLimitConfig, RateLimitSpend } from '../../utils/socket-rate-limiter.js';

/**
 * La part du limiteur que ce module emploie — un PORT, pas la classe, comme
 * `ReactionBudgetLimiter` : le module est pur et ses témoins tournent contre le
 * vrai limiteur, mais rien ne doit dépendre du magasin.
 */
export type CaptureBudgetLimiter = {
  spend(key: string, config: RateLimitConfig): Promise<RateLimitSpend>;
  giveBack(key: string, config: RateLimitConfig, spent: RateLimitSpend): Promise<void>;
};

export type UndoableCaptureBudget = {
  /** `false` ⇒ la déclaration est refusée ; l'appelant compose SON refus. */
  readonly allowed: boolean;
  /**
   * Rend le jeton de CE débit — à appeler quand, et seulement quand, la
   * déclaration n'a produit que des `already-noticed`. Idempotent : un second
   * appel ne rendrait pas le débit d'une autre déclaration.
   *
   * **Ce rendu ne porte que le seau de la DÉCLARATION.** #23402 lui faisait
   * aussi porter les jetons pris plus bas (le seau HORAIRE des avis), par un
   * canal `extras` retiré en #23409 : ce jeton-là se rend sur place, au message
   * qui n'a rien écrit, et sans allocation. La raison vit chez lui
   * (`contentCaptureNotices.ts`, `reclaimHourly`) — en deux mots, le seau
   * horaire borne les ÉCRITURES, donc son rendu n'ouvre aucune lecture.
   */
  rendre(): Promise<void>;
};

/** Un débit ne se rend qu'UNE fois (même garde que `spendReactionBudget`). */
const once = (give: () => Promise<void>): (() => Promise<void>) => {
  let given: Promise<void> | null = null;
  return () => (given ??= give());
};

const NOTHING_TO_GIVE_BACK = async (): Promise<void> => undefined;

/**
 * Dépense le seau d'une déclaration de capture, et rend de quoi le RENDRE si
 * l'avis était déjà écrit.
 *
 * `actorKey` est l'identité sous laquelle le seau compte — la MÊME que le
 * service passait à `checkLimit` (`captureRateLimitKey`, par acteur ET par
 * conversation), parce qu'un rendu adressé à une autre clé créditerait le seau
 * de quelqu'un d'autre. Ce module ne la compose pas, il la reçoit.
 */
export async function spendCaptureDeclarationBudget(input: {
  readonly limiter: CaptureBudgetLimiter;
  readonly actorKey: string;
  readonly budget: RateLimitConfig;
  readonly replayAllowance: RateLimitConfig;
}): Promise<UndoableCaptureBudget> {
  const { limiter, actorKey, budget, replayAllowance } = input;

  const spent = await limiter.spend(actorKey, budget);

  if (!spent.allowed) {
    return { allowed: false, rendre: NOTHING_TO_GIVE_BACK };
  }

  return {
    allowed: true,
    rendre: once(async () => {
      const allowance = await limiter.spend(actorKey, replayAllowance);
      if (!allowance.allowed) return;
      // Un seul rendu ici depuis #23409 : le `Promise.all` qui parallélisait
      // celui-ci avec les jetons horaires n'a plus de second terme.
      //
      // L'ARGUMENT QU'IL PORTAIT RESTE VRAI, ET IL A CHANGÉ DE CAMP. Il disait :
      // « séquentiels, un rejeu de trente messages faisait trente-deux
      // allers-retours au magasin partagé, chacun borné à 50 ms — soit jusqu'à
      // ~1,6 s sur un Redis lent, précisément le régime que l'audit de #21946 a
      // nommé comme le pire moment pour allonger une requête ». Les rendus
      // horaires sont maintenant SÉQUENTIELS, dans la boucle de
      // `contentCaptureNotices.ts`, et une déclaration de cinquante messages y
      // fait jusqu'à 50 `spend` + 50 `giveBack` — ~5 s dans ce régime, contre
      // ~2,55 s avant.
      //
      // **La séquentialité est PORTEUSE, elle ne se reparallélise pas** : le
      // rendu d'un message doit précéder le `spend` du suivant, sinon
      // l'épinglage du plafond horaire — le défaut que #23409 corrige — n'est
      // pas corrigé. Le coût est donc assumé, et il est payé sur le chemin du
      // REJEU, que le contrat des clients rend routinier. Si ce régime devait
      // être resserré, le levier est le nombre de messages par déclaration
      // (`CONTENT_CAPTURE_MAX_MESSAGES`), pas l'ordre des rendus.
      await limiter.giveBack(actorKey, budget, spent);
    }),
  };
}
