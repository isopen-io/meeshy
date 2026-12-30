import { useEffect, useRef, type RefObject } from 'react';
import type { Virtualizer } from '@tanstack/react-virtual';

import { BOTTOM_ANCHOR_FRAMES, pinToBottom } from './pin-to-bottom';
import { threadOpenScrollDecision, type PlacedLike } from './unread-separator';
import type { UnreadBoundarySnapshot } from './unread-boundary';
import { threadRowKeyOf } from './use-arrival-motion';

/**
 * **L'OUVERTURE DU FIL** (#5774, #6972, étendu #7202/D-L2) — REMPLACE
 * l'effet auparavant inline dans `routes/thread.tsx` (« UN FIL S'OUVRE EN
 * BAS »), déplacé ici pour deux raisons : le budget de taille du fichier
 * hôte (CLAUDE.md § Code Style) ET la demande explicite du cadrage de W3 de
 * ne pas agrandir `thread.tsx` pour loger la loi du séparateur.
 *
 * **CE QUI NE CHANGE PAS** : l'ancrage en bas reste sur l'IDENTITÉ de la
 * queue (jamais `placed.length` — voir #6972, le doc-comment original
 * conservé ci-dessous pour la raison exacte), et
 * `pinToBottom` reste la MÊME loi que le bouton « revenir en bas »
 * (`pin-to-bottom.ts`).
 *
 * **CE QUI CHANGE (#7202, D-L2)** : la toute PREMIÈRE fois qu'un fil
 * s'ouvre pour une conversation donnée, s'il existe un premier non-lu
 * (`unreadBoundary`) ET que sa rangée est dans la fenêtre chargée
 * (`placed`), le fil s'ouvre SUR le séparateur au lieu du bas — la décision
 * elle-même est une loi PURE, testée séparément
 * (`threadOpenScrollDecision`, `unread-separator.ts`). Les arrivées
 * SUIVANTES (nouveaux messages pendant la session) ne sautent jamais une
 * seconde fois vers le séparateur (D-L2 ne gouverne que l'OUVERTURE).
 *
 * **UNE ARRIVÉE NE SE SUIT QUE SI LE LECTEUR REGARDE LE BAS, OU S'IL VIENT
 * D'ÉCRIRE (#25129)** : l'effet lançait vingt images d'ancrage à chaque
 * nouvelle queue, donc un message reçu arrachait le lecteur à son historique
 * et la pastille « N nouveaux » retombait à zéro. La décision est celle de
 * `threadOpenScrollDecision` ; l'effet lui remet trois faits :
 * - `nearBottom`, le verdict du CHROME (`use-thread-chrome-signals.ts`), lu
 *   dans le rendu où la queue change, donc AVANT que la rangée n'allonge le
 *   contenu : un lecteur collé en bas reste « près » même si la rangée
 *   dépasse le seuil (même lecture que `use-thread-typing.ts`) ;
 * - la queue est-elle de moi ;
 * - la queue vient-elle d'ENTRER (absente des clés du rendu précédent).
 * Et l'identité suivie est la CLÉ DE RANGÉE (`threadRowKeyOf`), pas l'id :
 * l'accusé d'un envoi (id local → id serveur) n'est pas une nouvelle queue.
 *
 * ## UN SEUL `scrollToIndex` NE SUFFIT PAS POUR LE BAS, ET C'EST MESURÉ
 *
 * Il vise le bas d'une hauteur ESTIMÉE, puis les cellules réellement
 * montées se mesurent et la hauteur totale change sous lui. On se RÉ-ANCRE
 * donc sur plusieurs images le temps que les mesures convergent — et on
 * abandonne à la PREMIÈRE intention de l'utilisateur (mêmes écouteurs que
 * `pin-to-bottom.ts`). Le saut vers le séparateur, lui, suit le même
 * patron que `jumpToMessage` (citation, `lib/view/use-thread-jump.ts`) : une seule
 * image suffit pour un index déjà dans la fenêtre virtualisée. Et il se pose
 * au MILIEU, comme sur l'iPhone (`revealFrozenUnreadSeparator`,
 * `.centeredVertically`) : aligné en haut, il naissait sous l'en-tête
 * flottant (#26856).
 */
/**
 * Les intentions qui relâchent l'ancrage d'ouverture. `pointerdown` couvre la souris et le stylet, que `touchstart`
 * ignore : un clic sur « Lire la suite » pendant les vingt images de l'ancrage dépliait le message, puis l'ancrage le
 * renvoyait sous l'écran (CI de `dev`, run 50281986783, `check-long-message.mjs`).
 */
const OPEN_PIN_INTENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

export function useThreadOpenScroll(input: {
  readonly scroller: RefObject<HTMLElement | null>;
  readonly conversationId: string;
  readonly placed: readonly PlacedLike[];
  readonly unreadBoundary: UnreadBoundarySnapshot;
  /**
   * `ready` — LE CADRE DE DÉFILEMENT EST-IL MONTÉ ? (`threadData.status ===
   * 'success'`, la MÊME condition que le garde-fou de rendu de
   * `routes/thread.tsx` : en deçà, l'écran rend `<ThreadSkeleton />` et
   * `scroller.current` est `null`.)
   *
   * **Pourquoi c'est une DÉPENDANCE et pas seulement une garde** (défaut
   * trouvé en revue de W3) : `useThreadData` compose DEUX requêtes
   * indépendantes, et rien ne dit laquelle répond la première. Quand les
   * MESSAGES arrivent avant la CONVERSATION, la queue du fil est déjà connue
   * pendant les rendus du squelette — l'effet s'y exécutait, repartait
   * aussitôt (`scroller.current === null`) et ne se rejouait JAMAIS, sa
   * seule dépendance étant la queue du fil. Le fil s'ouvrait alors en HAUT
   * de la fenêtre virtualisée : ni sur le séparateur (D-L2), ni en bas.
   */
  readonly ready: boolean;
  readonly virtualizer: Pick<Virtualizer<HTMLElement, Element>, 'scrollToIndex'>;
  readonly onProgrammaticScroll: () => void;
  /** Le message que l'adresse nomme (#9294) — remis UNE fois, à l'ouverture, au saut du fil (`onAnchor`), à la place de l'ancrage en bas. */
  readonly anchorMessageId?: string | null;
  readonly onAnchor?: (messageId: string) => void;
  /**
   * `false` tant que le fil est ANCRÉ autour d'un message (#7420) : sa queue
   * change alors parce que la fenêtre arrive, s'étend ou rejoint le présent —
   * jamais parce qu'un message arrive — et s'ancrer en bas arracherait le
   * lecteur au message qu'il est venu lire. Revenu au présent, la queue se
   * suit de nouveau.
   */
  readonly followTail?: boolean;
  /** #25129 — le verdict « près du bas » du chrome. Absent (lecture d'administration) : la queue se suit comme avant. */
  readonly nearBottom?: boolean;
  /** #25129 — mon envoi ramène toujours en bas. */
  readonly viewerId?: string;
  /**
   * #26856 — LES RANGÉES SONT-ELLES À L'ÉCRAN ? `false` en Résumé, qui n'en monte aucune : l'ouverture ATTEND qu'elles
   * paraissent au lieu de se perdre dans un virtualiseur éteint. La préférence de lecture se lit après le premier
   * rendu, donc un fil de plus de quinze non-lus gardé en Focal naît en Résumé et n'y reste qu'un instant.
   */
  readonly rowsShown?: boolean;
  /** #26856 — une sortie du Résumé vers un message précis est en route : elle vaut ouverture, rien ne la reprend. */
  readonly jumpPending?: boolean;
}): void {
  const { scroller, conversationId, placed, unreadBoundary, ready, virtualizer, onProgrammaticScroll, anchorMessageId = null, onAnchor, followTail = true, nearBottom = true, viewerId = '', rowsShown = true, jumpPending = false } = input;
  const tail = placed[placed.length - 1]?.message;
  const tailKey = tail === undefined ? undefined : threadRowKeyOf(tail);
  const openedFor = useRef<string | null>(null);
  const knownKeys = useRef<ReadonlySet<string>>(new Set());
  const rowsWereShown = useRef(rowsShown);

  /* #26055 — le fil déjà ouvert, son adresse nomme un message : on y va aussi. */
  useEffect(() => {
    if (anchorMessageId !== null && openedFor.current === conversationId) onAnchor?.(anchorMessageId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorMessageId]);

  useEffect(() => {
    const revealed = rowsShown && !rowsWereShown.current;
    rowsWereShown.current = rowsShown;
    const el = scroller.current;
    if (!ready || !rowsShown || el === null || tail === undefined || tailKey === undefined) return;

    const isInitialOpen = openedFor.current !== conversationId;
    openedFor.current = conversationId;
    const tailIsNew = !knownKeys.current.has(tailKey);
    knownKeys.current = new Set(placed.map((row) => threadRowKeyOf(row.message)));
    if (isInitialOpen ? jumpPending : revealed || !followTail) return;

    const decision = threadOpenScrollDecision({
      isInitialOpen,
      unreadBoundary,
      placed,
      anchorMessageId: onAnchor === undefined ? null : anchorMessageId,
      nearBottom,
      tailIsMine: viewerId !== '' && tail.senderId === viewerId,
      tailIsNew,
    });
    if (decision.kind === 'stay') return;
    if (decision.kind === 'jump-to-message') {
      onAnchor?.(decision.messageId);
      return;
    }
    if (decision.kind === 'jump-to-separator') {
      onProgrammaticScroll();
      virtualizer.scrollToIndex(decision.index, { align: 'center' });
      return;
    }

    // ANNONCE au premier pin : l'ancrage en bas ne doit ni révéler ni armer
    // la scène du fil (§5.8 de la spécification #5648) — l'unique intention
    // qui le RELÂCHE (`release`, mêmes écouteurs) rouvre la scène par le même
    // événement, sans course possible entre les deux effets.
    const release = pinToBottom(el, { frames: BOTTOM_ANCHOR_FRAMES, onFirstFrame: onProgrammaticScroll });
    for (const event of OPEN_PIN_INTENTS) {
      el.addEventListener(event, release, { passive: true });
    }
    return () => {
      release();
      for (const event of OPEN_PIN_INTENTS) {
        el.removeEventListener(event, release);
      }
    };
    // Volontairement sur la seule QUEUE du fil (#6972) — PLUS `rowsShown`
    // (#26856) et `ready`, qui ne bascule qu'UNE fois par fil (voir son doc-comment ci-dessus) : se
    // ré-ancrer à chaque rendu empêcherait l'utilisateur de remonter son
    // historique.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tailKey, ready, rowsShown]);
}
