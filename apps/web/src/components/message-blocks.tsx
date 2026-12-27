import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';

import type { Message } from '@/lib/api/types';
import { agentGeneratedLabel } from '@/lib/view/agent-generated-label';
import type { Delivery } from '@/lib/view/message';
import { statusLabel } from '@/lib/view/message-status-label';
import type { ReactionImpact } from '@/lib/view/fresh-reactions';
import { impact } from '@/lib/view/haptics';
import { useLongPress } from '@/lib/view/long-press';
import { forwardLabelOf, type MessageBadge } from '@/lib/view/message-badges';
import { EXTERNAL_ORIGIN_GLYPH } from '@/lib/view/content-origin';
import { openReactorsSheet } from '@/lib/view/reactors-sheet-store';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { META_TEXT_OPACITY } from '@/lib/reading-mode/metrics';
import { shouldRevealSendingClock } from '@/lib/send/send-clock';

import { quotedPreviewOf } from '@/lib/view/quoted-preview';
import { useViewer } from '@/lib/view/use-viewer';
import { quotedAudioOf } from '@/lib/view/quoted-audio';
import { quotedContentCandidatesOf } from '@/lib/view/quoted-content-card';

import { Glyph, GlyphSvg } from './glyph';
import type { GlyphName } from './glyphs';
import { THREAD_STATES_GLYPHS } from './glyphs-thread-states';
import { SendProgressMark } from './send-progress-pastille';
import { QuoteFrame } from './quote-frame';
import { QUOTE_GLYPH } from './quote-glyphs';
import { QuoteAudioPreview, QuoteOpenZone, QuoteVideoStill } from './quote-media';
import { EmbeddedLinkText } from './embedded-link-text';

/* LA CARTE DU CONTENU CITÉ, à la demande : `message-blocks` est importé par des routes
   (story, fil) qui ne citent jamais — la carte et son moteur de scène n'entrent pas
   dans leurs dépendances (`caption-content-card.tsx` fait de même). */
const ContentLinkCards = lazy(() => import('./content-link-cards').then((m) => ({ default: m.ContentLinkCards })));

/**
 * LES BLOCS DE CONTENU D'UN MESSAGE — extraits de `bubble.tsx` (#5566, étape 0
 * de la spécification) pour que la rangée plate du Fil (`focal-row.tsx`) et la
 * bulle (`bubble.tsx`) rendent le MÊME contenu : citation, bande de langues,
 * réactions et coche d'envoi.
 *
 * `Voice` et `Attachments` (pièces jointes — vocal, image, fichier) ont
 * DÉMÉNAGÉ vers `attachment-blocks.tsx` (#5805, § 5 étape 0 de la
 * spécification) : leur RESPONSABILITÉ a changé (« widgets de média », que
 * les stories, le feed et les commentaires monteront aussi), et ce fichier
 * ne les réexporte pas — une seule adresse pour les importer.
 *
 * Deux PEAUX, un seul contenu — sans cette extraction, `focal-row.tsx`
 * deviendrait la jumelle de `bubble.tsx` sur exactement les langues (règle du
 * dépôt : « UNE source de vérité, aucune jumelle divergente »). Ce que ce
 * fichier NE PORTE PAS : le rayon de bulle, le fond, l'alignement
 * gauche/droite — ça reste le métier de chaque peau.
 */

export const CHECKS: Record<Delivery, { readonly name: GlyphName; readonly size: number; readonly read: boolean } | null> = {
  pending: { name: 'clock', size: 10, read: false },
  sent: { name: 'check', size: 10, read: false },
  delivered: { name: 'checks', size: 10, read: false },
  read: { name: 'checks', size: 11, read: true },
};

/** L'état d'envoi dit dans la langue d'INTERFACE — « envoyé », « sent »… — site
 * UNIQUE dans `@/lib/view/message-status-label` (92w), réexporté ici pour ses
 * consommateurs historiques ET partagé avec le libellé d'accessibilité. */
export { statusLabel };

/**
 * `reactionSummary` est la forme DÉNORMALISÉE du serveur (`{ emoji: n }`) —
 * une seule lecture pour les DEUX peaux (bulle et rangée plate), sinon la
 * seconde oublie les réactions, ce qui est exactement arrivé.
 */
export function reactionEntries(
  summary: Message['reactionSummary'],
): readonly (readonly [string, number])[] {
  return Object.entries(summary ?? {});
}

/**
 * UNE pilule de réaction — la bulle la pose en débord, la rangée plate en
 * ligne basse. `mine` (#5814, T12) marque « CE lecteur a posé cet emoji » —
 * un contour d'accent, miroir `BubbleReactionsOverlay.swift:189-199`.
 *
 * DEVIENT UN `<button>` QUAND `onToggle` EST FOURNI (#5865, suivi de #5814
 * — `bulle.md` écart 8) : iOS retire déjà une réaction en tapant directement
 * sa propre capsule (`BubbleReactionsOverlay.swift`), seul le rail du menu
 * du message (appui long) le permettait ici. Depuis #10583 l'hôte câble
 * `onToggle` sur TOUTES les capsules, dans tous les modes de fil : la mienne
 * se retire, celle d'autrui pose la même réaction (on ne touche jamais à la
 * réaction de quelqu'un d'autre). Sans `onToggle` — fil en lecture seule —
 * la capsule garde son rendu `<span>`.
 *
 * LA MARQUE RESTE TEXTUELLE, PAS `aria-pressed` (revue #5814) :
 * `aria-pressed` n'est défini QUE sur `role="button"`. Posé sur un `<span>`
 * sans rôle, il était ignoré par la norme — et, chez les lecteurs d'écran
 * qui le prennent quand même, il annonçait un BOUTON BASCULE que rien ne
 * bascule : très exactement le contrôle qui ment que la loi 4 du dépôt
 * interdit. Devenu un vrai `<button>`, son EFFET est nommé par `aria-label`
 * (« Retirer votre réaction … »), jamais par `aria-pressed` — retirer n'est
 * pas basculer entre deux états visibles du même contrôle.
 */
export function ReactionChip({
  glyph,
  count,
  mine = false,
  onToggle,
  reactorsFor,
  impact: reactionImpact,
}: {
  glyph: string;
  count: number;
  mine?: boolean;
  /** Ce que la pastille joue : chute et tremblement, ou gonflement et tremblement (`fresh-reactions.ts`). */
  impact?: ReactionImpact | undefined;
  /** Bascule MA réaction en tapant la capsule : retirer la mienne (#5865),
   * poser la mienne sur celle d'autrui (#8536 pour l'élu, #10583 partout). */
  onToggle?: () => void;
  /** Le message dont l'appui long (ou le clic droit) ouvre « qui a réagi »
   * (#10583). Absent : la capsule laisse ce geste à la rangée qui la porte. */
  reactorsFor?: string;
}) {
  const landing = reactionImpact === undefined ? {} : { 'data-reaction-impact': reactionImpact };
  const toggle = onToggle === undefined ? undefined : () => {
    impact('light');
    onToggle();
  };
  const style = {
    backgroundColor: mine ? 'color-mix(in srgb, var(--accent) 16%, var(--color-ios-card))' : 'var(--color-ios-card)',
    border: mine ? '1px solid var(--accent)' : '1px solid var(--color-edge)',
  };
  const content = (
    <>
      <span aria-hidden>{glyph}</span>
      <span className="tabular-nums opacity-70">{count}</span>
      <span className="offscreen">
        {translate(
          currentInterfaceLanguage(),
          mine
            ? count > 1 ? 'message.reaction.count.mine.other' : 'message.reaction.count.mine.one'
            : count > 1 ? 'message.reaction.count.other' : 'message.reaction.count.one',
          { count: String(count), emoji: glyph },
        )}
      </span>
    </>
  );
  if (toggle === undefined) {
    return (
      <span className="flex items-center gap-0.5 rounded-chip px-1.5 py-0.5 text-check" style={style} {...landing}>
        {content}
      </span>
    );
  }
  const label = translate(currentInterfaceLanguage(), mine ? 'message.reaction.remove' : 'message.reaction.add', { emoji: glyph });
  if (reactorsFor !== undefined) {
    return (
      <ReactorsChipButton label={label} style={style} reactorsFor={reactorsFor} onToggle={toggle} landing={landing}>
        {content}
      </ReactorsChipButton>
    );
  }
  return (
    <button type="button" onClick={toggle} aria-label={label} className={REACTION_CHIP_BUTTON_CLASS} style={style} {...landing}>
      {content}
    </button>
  );
}

/* `tap-target-chip` (`app.css`) étend la zone TACTILE à 44 px sans grandir le
   DESSIN de la capsule (même dispositif que `tap-target-22`/`tap-target-34`
   plus haut dans ce fichier). */
const REACTION_CHIP_BUTTON_CLASS = 'tap-target-chip flex items-center gap-0.5 rounded-chip px-1.5 py-0.5 text-check';

/** Le clic que le navigateur émet au relâchement d'un appui long arrive dans
 * cette fenêtre : il a ouvert la liste, il ne bascule pas la réaction. */
const CLICK_AFTER_HOLD_MS = 700;

/**
 * LA CAPSULE QUI SAIT AUSSI NOMMER (#10583) — toucher bascule, maintenir ouvre
 * « qui a réagi » (miroir `BubbleReactionsOverlay.pill` : `onTapGesture` /
 * `onLongPressGesture`). Le clic droit et la touche de menu contextuel font le
 * même geste (`useLongPress`).
 *
 * LA CAPSULE VIT DANS UNE RANGÉE QUI A SON PROPRE APPUI LONG (le menu du
 * message) : `useLongPress` RÉCLAME l'événement au plus profond, la rangée ne
 * répond donc pas à un geste que la capsule a pris.
 *
 * `aria-haspopup="dialog"` dit, sans mot à traduire, qu'un dialogue s'ouvre
 * d'ici ; la liste reste atteignable sans ce geste par « Plus… ».
 */
function ReactorsChipButton({
  label,
  style,
  reactorsFor,
  onToggle,
  landing,
  children,
}: {
  readonly label: string;
  readonly style: CSSProperties;
  readonly reactorsFor: string;
  readonly onToggle: () => void;
  readonly landing: { readonly 'data-reaction-impact'?: ReactionImpact };
  readonly children: ReactNode;
}) {
  const holding = useRef(false);
  const heldOpenAt = useRef<number | null>(null);
  const press = useLongPress({
    onOpen: () => {
      heldOpenAt.current = holding.current ? performance.now() : null;
      openReactorsSheet(reactorsFor);
    },
  });
  const release = () => {
    holding.current = false;
    press.onPointerUp();
  };
  return (
    <button
      type="button"
      {...press}
      onPointerDown={(event) => {
        holding.current = event.button === 0;
        heldOpenAt.current = null;
        press.onPointerDown(event);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onClick={() => {
        const openedAt = heldOpenAt.current;
        heldOpenAt.current = null;
        if (openedAt !== null && performance.now() - openedAt < CLICK_AFTER_HOLD_MS) return;
        onToggle();
      }}
      aria-label={label}
      aria-haspopup="dialog"
      className={REACTION_CHIP_BUTTON_CLASS}
      style={style}
      {...landing}
    >
      {children}
    </button>
  );
}

/**
 * L'HORLOGE RÉVÉLÉE APRÈS 200 MS (#5813, étape 9, miroir
 * `BubbleDeliveryCheck.swift:128-141`) — composant FEUILLE : c'est LUI qui
 * tient le minuteur, jamais la rangée qui l'englobe (`bulle.md`, écart 754,
 * doctrine D-23 déjà appliquée à l'éphémère : « écrire une seconde horloge
 * de révélation dans une peau » est le défaut interdit). `useState` +
 * `useEffect(setTimeout)`, désarmé au démontage — jamais un `setInterval`.
 */
function SendingClock({ startedAt, children }: { startedAt: number; children: ReactElement }) {
  const [revealed, setRevealed] = useState(() => shouldRevealSendingClock(startedAt, Date.now()));
  useEffect(() => {
    if (revealed) return;
    const remaining = Math.max(0, 200 - (Date.now() - startedAt));
    const timer = setTimeout(() => setRevealed(true), remaining);
    return () => clearTimeout(timer);
  }, [startedAt, revealed]);
  return revealed ? children : null;
}

export function Check({
  status,
  isMine,
  sendStartedAt,
  progressKey,
  onFill = false,
  onOpen,
}: {
  status: Delivery;
  isMine: boolean;
  /** La coche repose sur l'aplat de MA bulle (#10794) : « lu » s'y pose sur une
   * pastille claire, l'indigo sur l'indigo de marque ne rendant que 1,41:1. */
  onFill?: boolean;
  /** `clientMessageId` du message en envoi (#16134) — la pastille y lit SA
   * progression de téléversement, à la place de l'horloge. */
  progressKey?: string;
  /** Epoch ms du DÉBUT de la tentative en cours (`outbox-store.ts`) — SEUL
   * `status === 'pending'` en tient compte (§5 étape 9 de la spécification
   * #5813) : sous ce seuil, aucune horloge ne clignote. */
  sendStartedAt?: number;
  /**
   * LA COCHE OUVRE LA FICHE (#7352, V4) — `undefined` ⇒ comportement
   * INCHANGÉ, un glyphe NU (`role="img"`, `title` pour nom accessible),
   * exactement comme avant ce lot. Fourni ⇒ le glyphe devient DÉCORATIF
   * (`aria-hidden`, `Glyph` sans `title`) À L'INTÉRIEUR d'un vrai
   * `<button>` nommé par son EFFET (`message-detail.open`, catalogue des
   * sept langues — Prisme Linguistique, jamais une chaîne en dur), pas par
   * le statut — même dispositif
   * que `ReactionChip` (capsule voisine de la même ligne méta,
   * `tap-target-chip`). SEUL `Bubble` (mode `bulles`) le câble
   * aujourd'hui : `FocalRow` (`focal`/`script`, le défaut, D-7) garde sa
   * ligne méta `aria-hidden` INCONDITIONNEL (revue #5935) — y poser ce
   * bouton reproduirait l'anti-motif WCAG que cette revue a fermé
   * (`V4.md` § 1).
   */
  onOpen?: () => void;
}) {
  if (!isMine) return null;
  const check = CHECKS[status];
  if (!check) return null;
  const onBadge = check.read && onFill;
  const mark = (
    <Glyph
      name={check.name}
      size={check.size}
      {...(onOpen === undefined ? { title: statusLabel(status) } : {})}
      {...(check.read ? { style: { color: onBadge ? 'var(--ios-indigo-600)' : 'var(--color-read)' } } : {})}
    />
  );
  const glyph = onBadge ? (
    <span data-read-badge className="inline-flex items-center rounded-full px-1 py-0.5" style={{ backgroundColor: 'var(--ios-on-brand)' }}>
      {mark}
    </span>
  ) : (
    mark
  );
  const node =
    onOpen === undefined ? (
      glyph
    ) : (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          impact('light');
          onOpen();
        }}
        aria-label={translate(currentInterfaceLanguage(), 'message-detail.open')}
        className="tap-target-chip inline-flex items-center"
      >
        {glyph}
      </button>
    );
  const clock = status === 'pending' && sendStartedAt !== undefined ? <SendingClock startedAt={sendStartedAt}>{node}</SendingClock> : node;
  if (status === 'pending' && progressKey !== undefined) return <SendProgressMark progressKey={progressKey} fallback={clock} />;
  return clock;
}

// `SecondaryText` (le panneau « sous le texte » ouvert par un tap de
// drapeau) A ÉTÉ RETIRÉ EN REVUE (#5814, défaut majeur 12) : il tenait une
// loi de langue LOCALE à la rangée (`openLanguage`), divergente de celle du
// menu du message (`useMessageMenu.displayLanguages`) — un même geste
// (« quelle langue pour CE message ») rendait deux réponses contradictoires
// à l'écran (le pied révélait l'anglais, le sous-menu « Traduire » cochait
// toujours le français). Le pied et le sous-menu partagent désormais UN
// SEUL état (`displayLanguage`/`onPickLanguage`, D-14 : `served()` reste
// l'UNIQUE résolveur), qui SUBSTITUE le texte plutôt que de le doubler d'un
// panneau — rapprochant du même mouvement web-v2 de la cible iOS
// (`FocalRow.swift:1082`, `onSetActiveDisplayLanguageForGroup`, qui change
// le texte SERVI). La portée PAR GROUPE (iOS l'applique à toute la suite,
// web-v2 reste par rangée) demeure un écart ASSUMÉ, tracé en dehors de ce
// lot (`targets/focal-script.md` § 10 écart 4).

/**
 * LES BADGES DE TÊTE — épinglé, transféré (#5936). Miroir
 * `FocalRow.badgesSection` / `BubbleStandardLayout` : deux peaux, un seul
 * rendu — la loi qui les ORDONNE et les CALCULE vit dans `badgesOf`
 * (`lib/view/message-badges.ts`), ce composant ne fait qu'AFFICHER ce
 * qu'elle rend.
 *
 * `ephemeral` et `edited` (aussi présents dans `badgesOf`, pour que l'ORDRE
 * complet d'un message reste décidé à UN site) ne sont PAS peints ici :
 * `ephemeral` reste porté par `EphemeralBadge` (son propre minuteur,
 * `protected-content.tsx`, monté par chaque peau juste au-dessus de ces
 * badges) et `edited` par `EditedMark` ci-dessous (méta côté rangée plate,
 * inline côté bulle — jamais un badge de tête sur aucune des deux peaux,
 * `FocalMetaRow.swift:86`, `BubbleStandardLayout.swift:1064-1066`).
 *
 * `isMine`/`surface` n'entrent PAS dans la signature (bien que le brief les
 * nomme) : ni `BubblePinnedIndicator` ni `BubbleForwardedIndicator` ne
 * varient sur l'un ou l'autre (lu dans `ForwardBadgePolicy.swift` et
 * `BubbleMetaBadges.swift` — `isMe` y est déclaré mais jamais lu par le
 * corps), et `noUnusedParameters` (`tsconfig.json`) refuse un paramètre
 * mort.
 *
 * LA TEINTE (revue-correction #5936, défaut majeur 9) — CHAQUE badge reprend
 * la teinte iOS DE SA PROPRE SOURCE, jamais l'indigo de marque emprunté à un
 * AUTRE objet (`--color-day-ink` est le jeton du SÉPARATEUR DE JOUR — un
 * essai précédent l'avait servi ici pour contourner un défaut AA, ce que la
 * revue a refusé au regard de D-1) :
 * - épinglé — `--ios-pinned` sur le GLYPHE **et** le TEXTE, mono-teinte
 *   (`BubbleMetaBadges.swift:78-85`, `MeeshyColors.pinnedBlue` entier) ;
 * - transféré — `--color-ios-ink-3` (le cran `textMuted` DÉJÀ dérivé,
 *   `generate-from-ios.mjs:348/375`), miroir `theme.textMuted`
 *   (`BubbleMetaBadges.swift:111-118`) ;
 * - modifié — voir `EditedMark`, le cran MÉTA (`textSecondary.opacity(0.5)`).
 *
 * `--ios-pinned` (#3b82f6) mesure 3,68:1 en clair sur le fond de rangée —
 * sous la barre AA de 4,5:1 pour du texte de 11 px. Aucun cran plus sombre
 * n'existe côté Swift pour ce bleu (constante UNIQUE, theme-invariant,
 * aucune rampe 600-900) : en inventer un QUATRIÈME jeton web-v2 divergerait
 * de la palette DÉRIVÉE (D-4) plutôt que de réparer sa source. Écart CONNU
 * de la cible iOS elle-même (comme `textSecondary.opacity(0.5)` pour
 * « modifié », voir `EditedMark`) — issue compagnon #6010 sur le JETON iOS,
 * pas un raccourci pris dans web-v2.
 */
export function Badges({ badges }: { readonly badges: readonly MessageBadge[] }) {
  const head = badges.filter((badge) => badge.kind === 'pinned' || badge.kind === 'forwarded' || badge.kind === 'agentGenerated');
  if (head.length === 0) return null;
  return (
    /* `aria-hidden` (revue #5936, défaut majeur 8) — CE QUE CES BADGES
       DISENT EST DÉJÀ DANS `rowLabel` (`composeMessageLabel`, « … modifié,
       épinglé, transféré depuis X »), exactement comme le `<p>` de texte
       voisin ou la colonne méta : sans ce masque, un lecteur d'écran
       prononçait « épinglé » et « transféré depuis Salon » DEUX FOIS par
       message. */
    <div data-badges className="flex flex-wrap items-center gap-1" aria-hidden>
      {head.map((badge) =>
        badge.kind === 'pinned' ? (
          <span
            key="pinned"
            data-badge="pinned"
            className="flex items-center gap-1 text-check font-medium"
            style={{ color: 'var(--ios-pinned)' }}
            aria-label={translate(currentInterfaceLanguage(), 'message.badge.pinned')}
          >
            {/* L'ÉPINGLE SEULE, DROITE (#7599, miroir iOS #7603) — le mot vit
                dans le nom accessible de la rangée. */}
            <Glyph name="pushPin" size={11} />
          </span>
        ) : badge.kind === 'agentGenerated' ? (
          <span
            key="agent-generated"
            data-badge="agent-generated"
            className="flex items-center gap-1 text-check"
            style={{ color: 'var(--color-ios-ink-3)' }}
          >
            <GlyphSvg glyph={THREAD_STATES_GLYPHS.sparkle} size={11} />
            {agentGeneratedLabel(currentInterfaceLanguage())}
          </span>
        ) : (
          <em
            key="forwarded"
            data-badge="forwarded"
            className="line-clamp-1 flex items-center gap-1 text-check italic"
            style={{ color: 'var(--color-ios-ink-3)' }}
          >
            <GlyphSvg glyph={THREAD_STATES_GLYPHS.arrowBendUpRight} size={11} />
            {forwardLabelOf(badge.attribution, currentInterfaceLanguage())}
          </em>
        ),
      )}
    </div>
  );
}

/**
 * « MODIFIÉ » — `BubbleMetaBadges.swift:13-61` : glyphe crayon + texte
 * italique, teinte MÉTA (blanche 60 % sur ma bulle, `--color-meta` sinon).
 * Côté rangée plate elle vit dans `.focal-meta`, AVANT `<time>`
 * (`FocalMetaRow.swift:86`) ; côté bulle, INLINE dans le corps, entre la
 * citation et le texte (`BubbleStandardLayout.swift:1064-1066`) — chaque
 * peau choisit où la monter, ce composant ne fait que la DESSINER.
 */
export function EditedMark({ onBrandBubble, byModerator = false }: { readonly onBrandBubble: boolean; readonly byModerator?: boolean }) {
  /* LA SURFACE DÉCIDE, PAS L'EXPÉDITEUR (revue-correction #5936).
     `--color-meta-mine` vaut `white 70%` (`ios.css:99`, dérivé de
     `BubbleFooter.swift:283`) : elle n'est AA que posée SUR l'indigo de
     marque. Un `isMine` la servait aussi à la rangée PLATE (qui n'a jamais
     de bulle) et au corps NU d'un emoji seul ou d'un sticker (qui sort de la
     boîte) — blanc sur fond clair, mesuré 1,3:1. iOS le tranche au même
     endroit : `BubbleFooter.compactMetaColor` (`:62-66`) sert « la couleur
     meta neutre quel que soit isMe » dès que le pied s'affiche hors d'une
     bulle.
     SINON (revue #5936, défaut majeur 9) : le cran MÉTA — `--color-ios-ink-2`
     (`textSecondary`) à `META_TEXT_OPACITY` (0,55, la même cote que
     `.focal-meta`, `reading-mode/metrics.ts`) — miroir
     `theme.textSecondary.opacity(0.5)` (`BubbleMetaBadges.swift:19-21`),
     JAMAIS `--color-day-ink` (le jeton du séparateur de JOUR, emprunté par
     un essai précédent pour contourner ce même défaut AA — refusé en revue :
     un badge n'emprunte pas la teinte d'un AUTRE objet). Ce cran mesure
     3,98:1 en clair — sous AA, mais c'est la valeur EXACTE qu'iOS porte
     (aveu `FocalMetaRow.swift:16-24`) : un écart CONNU de la cible, pas un
     raccourci de web-v2 — issue compagnon #6010 sur le JETON. */
  /* `aria-hidden` (revue #5936, défaut majeur 8) — « modifié » est déjà dans
     `rowLabel` (`composeMessageLabel`) : la rangée plate le masquait déjà,
     la bulle ne le faisait pas — asymétrie corrigée en posant le masque ICI,
     au site UNIQUE des deux peaux, plutôt qu'à chaque appelant. */
  return (
    <span
      data-badge={byModerator ? 'edited-by-moderator' : 'edited'}
      aria-hidden
      className="flex items-center gap-1 text-check italic"
      style={
        onBrandBubble
          ? { color: 'var(--color-meta-mine)' }
          : { color: 'var(--color-ios-ink-2)', opacity: META_TEXT_OPACITY }
      }
    >
      {/* LE CRAYON SEUL (#7599) — le mot « modifié » vit dans le nom
          accessible de la rangée ; à l'écran, l'état se dit une fois. */}
      <GlyphSvg glyph={THREAD_STATES_GLYPHS.pencilSimple} size={11} />
      {/* #11375 — la modification d'un TIERS se dit en MOTS, à tous : le
          crayon seul laisserait lire ce texte comme celui de son auteur. */}
      {byModerator ? translate(currentInterfaceLanguage(), 'message.editedByModerator') : null}
    </span>
  );
}

/** `Self.thumbnailSize` (`BubbleQuotedReply.swift`) — la vignette carrée de la citation. */
const QUOTE_THUMBNAIL_PX = 36;

/**
 * LE FILET DE CITATION — celui de la citation texte (« Vous : … »), SITE
 * UNIQUE : `Quote` et `MoodQuote` le portent dans leur fond, `RowQuote` le
 * pose devant une carte de story qui n'en a pas (#7929). La peau « mine »
 * (blanc) n'existe que pour le fond indigo de la bulle.
 */
export function ExternalOriginMark({ language }: { readonly language: InterfaceLanguage }) {
  const label = translate(language, 'bubble.meta.externalOrigin');
  return (
    <span data-origin-mark="external" role="img" aria-label={label} title={label} className="inline-block text-time font-semibold rtl:-scale-x-100">
      {EXTERNAL_ORIGIN_GLYPH}
    </span>
  );
}

export function QuoteRail({ isMine = false, className = '' }: { readonly isMine?: boolean; readonly className?: string }) {
  return (
    <span
      data-quote-rail
      className={`w-1 shrink-0 rounded-full ${className}`}
      style={{ backgroundColor: isMine ? 'color-mix(in srgb, var(--color-ios-on-brand) 70%, transparent)' : 'var(--accent)' }}
      aria-hidden
    />
  );
}

/**
 * LA CITATION DE LA RANGÉE PLATE (#7995, directive porteur du 2026-09-26) —
 * en Script et en Focal, toute citation part de l'ORIGINE DU CONTENU, la
 * colonne du nom, comme le texte qu'elle introduit : « la citation est déjà
 * identifiable avec la barre puis le fond teinté ». Aucun retrait. `railed`
 * pose le filet devant une citation qui n'en dessine pas elle-même (la carte
 * de story) ; `Quote` et `MoodQuote` portent déjà le leur. Supplante le
 * retrait de citation du 2026-09-25 (#7929). La bulle ne monte pas ce cadre :
 * Bulles garde sa propre mise en page.
 */
export function RowQuote({ railed = false, children }: { readonly railed?: boolean; readonly children: ReactNode }) {
  return (
    <div data-row-quote className={railed ? 'flex gap-1.5' : undefined}>
      {railed ? <QuoteRail className="mb-1.5" /> : null}
      {children}
    </div>
  );
}

export function Quote({
  quote,
  isMine,
  languages,
  onJump,
  citingId,
  now,
}: {
  quote: NonNullable<Message['replyTo']>;
  isMine: boolean;
  /**
   * LE MESSAGE QUI PORTE LA CITATION (#8320) — l'identité de la lecture d'un
   * vocal cité auprès du coordinateur de média : deux réponses qui citent le
   * même vocal sont deux lecteurs, et l'une doit se mettre en pause quand
   * l'autre part.
   */
  citingId?: string;
  /** L'HORLOGE de l'hôte (#8320) — un éphémère cité EXPIRÉ n'offre plus la lecture. */
  now?: Date;
  /**
   * LE PRISME DU LECTEUR (#7556) — celui que la rangée hôte a déjà reçu. Sans
   * lui, `Quote` rendait `quote.content` BRUT : le même message cité
   * s'affichait traduit dans le bandeau du composeur (`use-reply-preview.ts`,
   * qui descendait le Prisme) et en langue d'ORIGINE une fois gravé dans la
   * bulle.
   *
   * La langue EXPLORÉE au geste (`displayLanguage`) n'entre PAS ici : elle
   * appartient au message qui PORTE la citation, pas au message CITÉ.
   */
  languages: readonly string[];
  /**
   * SAUTE au message cité et le met en évidence — absent QUE lorsque l'hôte
   * n'a pas encore la liste complète des messages à portée (rare, jamais le
   * cas courant du fil). Le bouton promet une navigation par son nom
   * accessible : sans `onJump`, cette promesse serait fausse — donc câbler
   * cette prop est OBLIGATOIRE chez tout hôte du fil (`focal-row.tsx`,
   * `bubble.tsx`).
   */
  onJump: () => void;
}) {
  /* SITE UNIQUE (`lib/view/quoted-preview.ts`) — ce composant DESSINE, il ne
     RÉSOUT pas : une seconde descente ici servirait une autre langue que le
     bandeau du composeur, qui lit la même fonction. */
  const viewerId = useViewer().id;
  const preview = quotedPreviewOf({
    quoted: quote,
    readerLanguages: languages,
    interfaceLanguage: currentInterfaceLanguage(),
    viewerId,
  });
  const media = preview.media;
  const ink = isMine ? 'var(--color-meta-mine)' : 'var(--color-ios-ink-2)';
  /* L'INVENTAIRE REJOINT LE NOM ACCESSIBLE — `attachmentSegments`, le MÊME
     vocabulaire que `composeMessageLabel` (le bouton porte un `aria-label`,
     donc son contenu n'est PAS lu : sans ce segment, « une photo » n'était
     annoncée nulle part). */
  const label = [
    translate(currentInterfaceLanguage(), 'quote.jumpTo', { name: quote.sender?.displayName ?? translate(currentInterfaceLanguage(), 'quote.sender.unknown') }),
    ...preview.inventory,
  ].join(', ');

  /* LES ZONES MÉDIA (#8233) — l'aperçu d'une image, d'une vidéo ou d'un vocal
     OUVRE la pièce ; le reste de la citation saute au message. Deux boutons
     VOISINS, jamais imbriqués. Une pièce protégée n'a pas de zone : ni
     `openable`, ni `fileSrc` ne sortent du site unique pour elle. */
  const still = media !== null && media.kind === 'video' && media.thumbnailSrc === null ? media.fileSrc : null;
  const hasThumb = media !== null && media.frame === null && (media.thumbnailSrc !== null || still !== null);
  /* LA ZONE LECTURE D'UN VOCAL (#8320) — sa PISTE suit le Prisme audio du
     vocal d'origine (`quotedAudioOf` → `electAudio`), et un éphémère expiré
     n'en a plus : le site unique rend `null` pour tout ce qui ne se joue pas. */
  const played = media !== null && media.kind === 'audio' ? quotedAudioOf({ quoted: quote, readerLanguages: languages, now: now ?? new Date() }) : null;
  const audio =
    media !== null && media.kind === 'audio' && media.openable !== null && played !== null
      ? { media: { ...media, openable: media.openable }, track: played }
      : null;
  /* LA CARTE DU CONTENU CITÉ — répondre à un message-carte montre la carte,
     la réponse dessous, comme une image citée (miroir de
     `QuotedReplyPresentation.contentCard(for:)`). */
  const cardCandidates = quotedContentCandidatesOf(quote, preview);
  const hasCard = cardCandidates.length > 0;
  const lowerZone = (media !== null && media.frame !== null) || audio !== null || hasCard;

  return (
    <div
      data-quote-card
      className="mb-1.5 flex w-full rounded-quote text-start"
      style={{ backgroundColor: isMine ? 'var(--color-quote-mine)' : 'var(--color-quote)' }}
    >
      <QuoteRail isMine={isMine} />
      {/* LA VIGNETTE (#7556) — `quotedThumbnail` (`BubbleQuotedReply.swift:
          382-411`). Le flou ThumbHash tient la case AVANT la requête réseau ;
          `alt=""` parce que la zone porte déjà son nom. Une vidéo sans
          vignette serveur y montre sa première image (#8233). */}
      {media !== null && hasThumb ? (
        <QuoteOpenZone
          media={media}
          quote={quote}
          languages={languages}
          className="relative my-1.5 ms-1.5 shrink-0 overflow-hidden rounded-media"
          style={{
            width: QUOTE_THUMBNAIL_PX,
            height: QUOTE_THUMBNAIL_PX,
            ...(media.placeholderSrc === null
              ? {}
              : { backgroundImage: `url("${media.placeholderSrc}")`, backgroundSize: 'cover' }),
          }}
        >
          {media.thumbnailSrc !== null ? (
            <img
              data-quote-thumb={media.kind}
              src={media.thumbnailSrc}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : still !== null ? (
            <QuoteVideoStill src={still} />
          ) : null}
          {media.timebased ? <Glyph name="fillPlay" size={12} className="absolute inset-0 m-auto text-on-media" /> : null}
          {/* « +N » (#9911) — les AUTRES pièces du message cité, sur la vignette
              comme sur la grille du fil (`OverflowVeil`). */}
          {media.more > 0 ? (
            <span
              data-quote-more={media.more}
              aria-hidden
              className="absolute inset-0 grid place-items-center text-caption font-bold text-on-media"
              style={{ backgroundColor: 'color-mix(in srgb, var(--color-media-backdrop) 50%, transparent)' }}
            >
              +{media.more}
            </span>
          ) : null}
        </QuoteOpenZone>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col items-start pe-2.5 ps-2">
        {/* Le nom et le texte cite COULENT DANS LE MEME PARAGRAPHE (directive
            iOS #5103) : deux lignes separees feraient de la citation un bloc
            aussi haut que le message, et c'est le message qu'on vient lire. */}
        <button
          type="button"
          onClick={onJump}
          data-quote-jump
          className={`w-full min-w-0 pt-2 text-start text-title ${lowerZone ? '' : 'pb-2'}`}
          {...(media === null ? {} : { 'data-quote-media': media.kind })}
          aria-label={label}
        >
          <span className="line-clamp-2">
            <span className="font-semibold" style={{ color: isMine ? 'var(--color-ios-on-brand)' : 'var(--accent)' }}>
              {quote.sender?.displayName ?? ''}{' '}
            </span>
            {media !== null && media.frame === null && !hasThumb && !preview.isProtected ? (
              <GlyphSvg
                glyph={QUOTE_GLYPH[media.kind]}
                size={11}
                className="me-1 inline-block align-baseline"
                style={{ color: ink }}
              />
            ) : null}
            <EmbeddedLinkText candidates={cardCandidates} served={preview.text} trackingLinks={quote.trackingLinks}>
              {(text) => (
                <span style={{ color: ink }} {...(preview.language === '' ? {} : { lang: preview.language })}>
                  {text}
                </span>
              )}
            </EmbeddedLinkText>
            {media !== null && media.more > 0 && !hasThumb ? (
              <span data-quote-more={media.more} aria-hidden className="ms-1 font-semibold" style={{ color: ink }}>
                +{media.more}
              </span>
            ) : null}
          </span>
          {/* LA DURÉE, quand elle existe — `detailsLabel` (`QuotedReplyPresentation
              .swift:107-151`) : « un ZÉRO n'est pas un fait », donc rien plutôt
              qu'un « 0:00 » qu'on croirait. La capsule d'un vocal porte la sienne. */}
          {media !== null && media.durationLabel !== null && audio === null ? (
            <span
              data-quote-duration={media.durationLabel}
              className="block text-check tabular-nums"
              style={{ color: ink, opacity: META_TEXT_OPACITY }}
            >
              {media.durationLabel}
            </span>
          ) : null}
        </button>
        {media !== null && media.frame !== null ? (
          <QuoteOpenZone media={media} quote={quote} languages={languages} className="mt-1.5 mb-2 block">
            <QuoteFrame
              frame={media.frame}
              thumbnailSrc={media.thumbnailSrc}
              stillSrc={still}
              placeholderSrc={media.placeholderSrc}
              kind={media.kind}
              timebased={media.timebased}
            />
          </QuoteOpenZone>
        ) : null}
        {hasCard ? (
          <span data-quote-content-card className="mt-1.5 mb-2 block w-full">
            <Suspense fallback={null}>
              <ContentLinkCards candidates={cardCandidates} returnToMessage={quote.id} />
            </Suspense>
          </span>
        ) : null}
        {audio !== null ? (
          <span className="mb-2 block">
            <QuoteAudioPreview media={audio.media} track={audio.track} citingId={citingId ?? ''} isMine={isMine} />
          </span>
        ) : null}
      </span>
    </div>
  );
}
