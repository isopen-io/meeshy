import { lazy, Suspense, type ReactNode, type Ref } from 'react';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { CanvasDocument } from '@/lib/canvas/document';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { yieldingChrome } from '@/lib/view/chrome-yields';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { usePops } from '@/lib/view/use-pops';

import '@/styles/kit-motion.css';
import '@/styles/viewer-chrome.css';

import { DeferredPeerAvatar } from './deferred-peer-avatar';
import type { SoundCreditControl } from './background-sound-credit';
import { CHROME_ACTION_HIT_CLASS } from './chrome-action';
import { Glyph, GlyphSvg } from './glyph';
import { FEED_GLYPHS } from './glyphs-feed';
import { preloadImager, useImagerGesture } from './imager-wand';
import { MeeshyGlassButtonFace } from './kit/meeshy-glass-button';
import { meeshyGlassRecipe } from './kit/meeshy-glass-recipe';
import { PersonName } from './person-name';
import { RollingCount } from './toggle-pop';

const BackgroundSoundCredit = lazy(() => import('./background-sound-credit'));

/**
 * **LE CHROME COMMUN DES VISIONNEUSES PLEIN ÉCRAN** (#8879, directive porteur
 * 2026-09-30) — contrat : `docs/product/visionneuse-plein-ecran.md`.
 *
 * Quatre plein écrans (story, réel, média de conversation, scène de
 * publication) dessinaient chacun leur croix, leur disque, leur rail et leur
 * voile : cinq opacités de noir pour un même disque, trois tailles d'avatar
 * pour une même identité, la croix à gauche ici et à droite là. Ces
 * primitives sont le site UNIQUE de ce dessin.
 *
 * **ELLES NE DÉCIDENT RIEN.** Aucun service, aucun magasin : l'hôte remet des
 * rappels, et **un rappel absent ⇒ le contrôle n'existe pas** (loi 4 — jamais
 * un bouton `disabled` qui annoncerait une action que le produit ne rend
 * pas). Les libellés arrivent TRADUITS : l'hôte tient la langue.
 *
 * **UN CHROME QUI CÈDE EST INERTE** (`yieldingChrome`, D-90, #7040) — caché
 * aux yeux ⇒ caché au doigt, au clavier et au lecteur d'écran.
 *
 * **TOUCHER UN CONTRÔLE NE REMONTE JAMAIS AU PLATEAU** : le plateau porte ses
 * gestes (changer de story au tiers droit, basculer le plein cadre) ; sans la
 * coupure, « Répondre » tapé dans le tiers droit ferait AUSSI avancer.
 */

/**
 * La matière de tout ce qui flotte SUR le média et n'est pas un disque
 * (capsules, traînée, anneau) — le verre du kit au ton `onLight`, celui du pire
 * cas d'une visionneuse : du blanc pur passant dessous (#21548).
 */
export const VIEWER_GLASS = meeshyGlassRecipe({ tone: 'onLight' });

type Placement = 'overlay' | 'corridor' | 'floating';

/** Les PRISES qu'un gate tape déjà (`data-story-action`, `data-reel-gesture`…) — posées telles quelles sur le contrôle. */
export type ViewerProbe = Readonly<Record<`data-${string}`, string>>;

const stop = (event: { stopPropagation: () => void }): void => event.stopPropagation();

/** Les coupures d'un contrôle posé sur le plateau — le `click` est coupé par chaque gestionnaire. */
const HALT = { onPointerDown: stop, onPointerUp: stop } as const;

function useYield(hidden: boolean) {
  return yieldingChrome({ hidden, reducedMotion: prefersReducedMotion() });
}

export type ViewerIdentityModel = {
  readonly name: string;
  readonly initials: string;
  readonly avatarSrc?: string;
  /** L'accent du contexte (conversation) — `--color-ios-brand` par défaut. */
  readonly avatarColor?: string;
  /** Présent ⇒ l'avatar et le nom mènent au profil ; absent (sa propre story) ⇒ rien. */
  readonly profileUsername?: string;
  /** LA PERSONNE DONT LA PRÉSENCE SE LIT (#10944) — l'auteur, dans la carte
   * vivante ; absente (soi, un porteur sans identifiant) ⇒ aucun point. */
  readonly presenceKey?: string;
  /** SON CONTOUR ÉQUIPÉ (#10946) — la référence servie avec la personne ; absente ⇒ l'avatar nu. */
  readonly ringRef?: ServedProfileDecorItem;
  readonly time?: { readonly iso: string; readonly label: string };
  /** Une republication (#10524) : son crédit suit la date — icône, « @handle »
   * quand la source le sert, et `label` pour le lecteur d'écran. */
  readonly repost?: { readonly handle: string | null; readonly label: string };
};

/** Avatar 32, nom, heure — sur UNE ligne : l'heure qualifie l'auteur, elle n'est pas un sous-titre. */
export function ViewerIdentity({
  identity,
  nameProbe,
  soundDocument,
  soundControl,
}: {
  readonly identity: ViewerIdentityModel;
  readonly nameProbe?: ViewerProbe;
  /** La scène QUI JOUE : son fond sonore s'annonce SOUS le nom (#9678), sa propre
   * ligne, jamais en concurrence avec le nom. */
  readonly soundDocument?: CanvasDocument | null | undefined;
  /** Présent ⇒ la NOTE du crédit coupe et rétablit le son de fond (#9698). */
  readonly soundControl?: SoundCreditControl | undefined;
}) {
  const nameLine = (
    <div {...nameProbe} className="flex min-w-0 items-baseline gap-2">
      <PersonName name={identity.name} username={identity.profileUsername} className="viewer-ink-shadow truncate text-body font-semibold">
        {identity.name}
      </PersonName>
      {identity.time === undefined ? null : (
        <time dateTime={identity.time.iso} className="viewer-ink-muted viewer-ink-shadow shrink-0 text-check">
          {identity.time.label}
        </time>
      )}
      {identity.repost === undefined ? null : (
        <span data-viewer-repost="" className="viewer-ink-muted viewer-ink-shadow flex min-w-0 items-center gap-1 self-center text-check">
          <GlyphSvg glyph={FEED_GLYPHS.arrowsClockwise} size={11} className="shrink-0" />
          {identity.repost.handle === null ? null : <span aria-hidden="true" className="truncate">@{identity.repost.handle}</span>}
          <span className="sr-only">{identity.repost.label}</span>
        </span>
      )}
    </div>
  );
  return (
    <div data-viewer-identity="" className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2" onPointerDown={stop}>
      <DeferredPeerAvatar
        presenceKey={identity.presenceKey}
        ringRef={identity.ringRef}
        initials={identity.initials}
        color={identity.avatarColor ?? 'var(--color-ios-brand)'}
        size={32}
        name={identity.name}
        {...(identity.avatarSrc === undefined ? {} : { src: identity.avatarSrc })}
        {...(identity.profileUsername === undefined ? {} : { profileUsername: identity.profileUsername })}
      />
      {soundDocument === undefined || soundDocument === null ? (
        nameLine
      ) : (
        <div className="flex min-w-0 flex-col">
          {nameLine}
          <Suspense fallback={null}>
            <BackgroundSoundCredit document={soundDocument} language={currentInterfaceLanguage()} surface="media" control={soundControl} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

export type ViewerExit = {
  /** `close` : la visionneuse est posée PAR-DESSUS (✕, en fin de barre). `back` : un écran qu'on a poussé (‹, en tête). */
  readonly kind: 'close' | 'back';
  readonly label: string;
  readonly onExit: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly probe?: ViewerProbe;
};

export function ViewerExitButton({ exit }: { readonly exit: ViewerExit }) {
  return (
    <button
      ref={exit.buttonRef}
      type="button"
      {...exit.probe}
      data-viewer-exit={exit.kind}
      aria-label={exit.label}
      onClick={exit.onExit}
      {...HALT}
      className={`${CHROME_ACTION_HIT_CLASS} pointer-events-auto`}
    >
      <ViewerDisc glyph={exit.kind === 'close' ? <Glyph name="x" size={16} /> : <Glyph name="caretLeft" size={20} className="rtl:-scale-x-100" />} />
    </button>
  );
}

export type ViewerAction = {
  /** La prise du bouton (`data-viewer-action`) — `react`, `reply`, `share`… */
  readonly action: string;
  readonly label: string;
  readonly glyph: ReactNode;
  /** Absent ⇒ le bouton n'est pas rendu (loi 4). */
  readonly onPress?: (() => void) | undefined;
  /** « Imager rapide » (#25596) : l'appui long, le clic droit, la touche menu ou Maj+F10 — `useImagerGesture`. */
  readonly onPressQuick?: (() => void) | undefined;
  /** Bascule (réaction posée, muet) — `aria-pressed`, jamais un libellé qui change. */
  readonly pressed?: boolean | undefined;
  readonly busy?: boolean | undefined;
  /** Un compteur nul ou absent ne s'affiche pas. */
  readonly count?: number | null | undefined;
  /** L'encre du glyphe quand l'état le dit (cœur posé : `--ios-error`, hors schéma) ; blanc sinon. */
  readonly ink?: string | undefined;
  /** Une capsule posée sur le disque (code langue), `aria-hidden`. */
  readonly badge?: string | null | undefined;
  /** L'action est ALLUMÉE (son ouvert, cœur posé) : un halo de cette couleur autour du disque. */
  readonly glow?: string | undefined;
  /** Le lecteur a déjà FAIT ce geste (aimé, commenté, envoyé, republié) : l'anneau du cœur, dans cette couleur. */
  readonly contour?: string | undefined;
  /** Remplace le bouton ENTIER à sa place dans le rail (l'anneau d'un export en cours). */
  readonly override?: ReactNode;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly probe?: ViewerProbe;
};

const shownCount = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

/** L'anneau et le halo — deux couches `aria-hidden` sous le glyphe : un décor ne parle pas au lecteur d'écran. */
function DiscEffects({ glow, contour }: { readonly glow: string | undefined; readonly contour: string | undefined }) {
  return (
    <>
      {glow === undefined ? null : (
        <span data-viewer-halo="" aria-hidden="true" className="viewer-disc-halo pointer-events-none absolute inset-0 rounded-full" style={{ boxShadow: `0 0 14px 3px ${glow}` }} />
      )}
      {contour === undefined ? null : (
        <span data-viewer-contour="" aria-hidden="true" className="pointer-events-none absolute -inset-0.5 rounded-full" style={{ boxShadow: `0 0 0 2px ${contour}` }} />
      )}
    </>
  );
}

/** La capsule posée sur le disque (code langue, vitesse) — `aria-hidden`, au coin de début. */
export function ViewerDiscBadge({ text }: { readonly text: string }) {
  return (
    <span
      data-viewer-badge=""
      aria-hidden="true"
      className="absolute -top-1 -start-1 rounded-menu px-1 text-mini font-semibold leading-tight tabular-nums text-ios-on-brand"
      style={{ background: 'var(--accent, var(--color-ios-brand))' }}
    >
      {text}
    </span>
  );
}

/**
 * **LE DISQUE DES VISIONNEUSES EST LA FACE DE VERRE DU KIT** (#21548, #21632)
 * — 40 de verre dans 44 de cible (la marge et la `::before` du kit), posé en
 * ENFANT DIRECT de son bouton : il s'enfonce sous le doigt par la règle du kit,
 * jamais par une règle d'ici. Ton `onLight` : le pire cas d'une visionneuse,
 * du blanc pur passant dessous, garde le glyphe au-dessus d'AA.
 */
export function ViewerDisc({
  glyph,
  ink,
  busy = false,
  pops = 0,
  glow,
  contour,
  badge,
}: {
  readonly glyph: ReactNode;
  readonly ink?: string | undefined;
  readonly busy?: boolean | undefined;
  /** Change ⇒ le disque rebondit (`usePops`). */
  readonly pops?: number;
  readonly glow?: string | undefined;
  readonly contour?: string | undefined;
  readonly badge?: string | null | undefined;
}) {
  return (
    <MeeshyGlassButtonFace
      key={pops}
      size={40}
      tone="onLight"
      glyph={glyph}
      glyphTint={ink}
      disabled={busy}
      className={`viewer-disc${pops === 0 ? '' : ' viewer-disc-pop'}`}
      data={{ 'data-viewer-disc': '', ...(pops === 0 ? {} : { 'data-viewer-pop': '' }), ...(glow === undefined ? {} : { 'data-viewer-glow': '' }) }}
      decor={
        <>
          <DiscEffects glow={glow} contour={contour} />
          {badge === undefined || badge === null ? null : <ViewerDiscBadge text={badge} />}
        </>
      }
    />
  );
}

export function ViewerActionButton({ item }: { readonly item: ViewerAction }) {
  const pops = usePops(item.glow !== undefined || item.contour !== undefined || item.ink !== undefined);
  const gesture = useImagerGesture({ onImager: item.onPress, onImagerQuick: item.onPress === undefined ? undefined : item.onPressQuick });
  if (item.onPress === undefined) return null;
  const count = shownCount(item.count);
  const { onPointerDown, onPointerUp, ...quick } = gesture.quick;
  return (
    <button
      ref={item.buttonRef}
      type="button"
      {...item.probe}
      data-viewer-action={item.action}
      {...(count === undefined ? { 'aria-label': item.label } : {})}
      {...(item.pressed === undefined ? {} : { 'aria-pressed': item.pressed })}
      {...(item.busy === true ? { 'aria-busy': true } : {})}
      disabled={item.busy === true}
      {...(item.action === 'imager' ? { onPointerDownCapture: preloadImager } : {})}
      {...quick}
      onClick={(event) => {
        event.stopPropagation();
        gesture.onClick();
      }}
      onPointerDown={(event) => {
        stop(event);
        onPointerDown?.(event);
      }}
      onPointerUp={(event) => {
        stop(event);
        onPointerUp?.(event);
      }}
      className="pointer-events-auto flex min-w-11 flex-col items-center gap-1 rounded-chip"
    >
      <ViewerDisc glyph={item.glyph} ink={item.ink} busy={item.busy} pops={pops + gesture.quickCount} glow={item.glow} contour={item.contour} badge={item.badge} />
      {count === undefined ? null : (
        <>
          <span className="sr-only">{item.label}</span>
          <span data-viewer-count="" className="viewer-ink-shadow text-check font-semibold tabular-nums">
            <RollingCount value={count} />
          </span>
        </>
      )}
    </button>
  );
}

export function ViewerActionRail({
  label,
  actions,
  hidden = false,
  anchored,
  probe,
}: {
  readonly label: string;
  readonly actions: readonly ViewerAction[];
  readonly hidden?: boolean;
  readonly probe?: ViewerProbe;
  /** Une surface ancrée À GAUCHE d'un bouton RENDU (traînée d'émojis, langues). */
  readonly anchored?: { readonly action: string; readonly node: ReactNode };
}) {
  const chrome = useYield(hidden);
  const shown = actions.filter((item) => item.onPress !== undefined);
  if (shown.length === 0) return null;
  return (
    <div
      {...probe}
      data-viewer-rail=""
      role="toolbar"
      aria-orientation="vertical"
      {...(hidden ? {} : { 'aria-label': label })}
      data-chrome-yields={chrome['data-chrome-yields']}
      inert={chrome.inert}
      style={chrome.style}
      className="viewer-chrome pointer-events-none flex flex-col items-center gap-2"
    >
      {shown.map((item) => {
        const node = item.override ?? <ViewerActionButton item={item} />;
        if (anchored?.action !== item.action) return <div key={item.action}>{node}</div>;
        return (
          <div key={item.action} className="relative" data-viewer-anchor={item.action}>
            {node}
            <div className="pointer-events-auto absolute end-full top-1/2 me-3 -translate-y-1/2" style={{ zIndex: 10 }}>
              {anchored.node}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ViewerTopBar({
  exit,
  identity,
  soundDocument,
  soundControl,
  trailing,
  above,
  hidden = false,
  placement = 'overlay',
  probe,
}: {
  readonly probe?: ViewerProbe;
  readonly exit: ViewerExit;
  readonly identity?: ViewerIdentityModel;
  /** La scène qui joue, dont le son s'annonce sous le nom (`ViewerIdentity.soundDocument`). */
  readonly soundDocument?: CanvasDocument | null | undefined;
  readonly soundControl?: SoundCreditControl | undefined;
  /** Menu « … », Enregistrer… — posés entre l'identité et la croix. */
  readonly trailing?: ReactNode;
  /** Ce qui se pose AU-DESSUS de la ligne : les segments de progression d'une story. */
  readonly above?: ReactNode;
  readonly hidden?: boolean;
  /** `overlay` : posée SUR la scène, avec son voile. `corridor` : dans le couloir noir au-dessus d'un plateau. */
  readonly placement?: Placement;
}) {
  const chrome = useYield(hidden);
  const placed = { overlay: 'viewer-scrim-top absolute inset-x-0 top-0 z-10 pb-11', floating: 'absolute inset-x-0 top-0 z-10 pb-1', corridor: 'relative z-10 pb-1' }[placement];
  return (
    <div
      {...probe}
      data-viewer-top-bar=""
      data-chrome-yields={chrome['data-chrome-yields']}
      inert={chrome.inert}
      className={`viewer-chrome pointer-events-none flex flex-col gap-2 px-3 ${placed}`}
      style={{ paddingTop: 'calc(var(--safe-top, 0px) + 8px)', ...chrome.style }}
    >
      {above}
      <div className="flex min-h-11 items-center gap-2">
        {exit.kind === 'back' ? <ViewerExitButton exit={exit} /> : null}
        {identity === undefined ? <span className="flex-1" /> : <ViewerIdentity identity={identity} soundDocument={soundDocument} soundControl={soundControl} />}
        {trailing === undefined ? null : (
          <div className="pointer-events-auto flex shrink-0 items-center gap-1" onPointerDown={stop}>
            {trailing}
          </div>
        )}
        {exit.kind === 'close' ? <ViewerExitButton exit={exit} /> : null}
      </div>
    </div>
  );
}

const SCRIM_CLASS = { soft: 'viewer-scrim-bottom', strong: 'viewer-scrim-bottom-strong', none: '' } as const;

/** La capsule « Répondre… » — l'ENTRÉE de la réponse, au même endroit sur tous les plein écrans. */
export function ViewerReplyCapsule({ label, onReply }: { readonly label: string; readonly onReply: () => void }) {
  return (
    <button
      type="button"
      data-viewer-reply=""
      onClick={(event) => {
        event.stopPropagation();
        onReply();
      }}
      {...HALT}
      className={`${VIEWER_GLASS} pointer-events-auto flex min-h-11 w-full items-center rounded-full px-4 text-start text-body`}
    >
      <span className="viewer-ink-muted truncate">{label}</span>
    </button>
  );
}

export function ViewerBottomBar({
  caption,
  rail,
  reply,
  children,
  hidden = false,
  held = false,
  placement = 'overlay',
  scrim = 'soft',
  probe,
}: {
  readonly probe?: ViewerProbe;
  /** `strong` : le voile d'une vidéo (le réel), qui n'a aucun plateau noir dessous. `none` : rien à tenir lisible, le fond d'un TIERS (la story de texte) reste tel que l'auteur l'a choisi. */
  readonly scrim?: 'soft' | 'strong' | 'none';
  /** La légende SERVIE par le Prisme — l'hôte pose `lang=`. */
  readonly caption?: ReactNode;
  /** Le rail (`ViewerActionRail`) : il partage la rangée de la légende, qui ne passe donc jamais dessous. */
  readonly rail?: ReactNode;
  /** `onReply` absent ⇒ aucune capsule. */
  readonly reply?: { readonly label: string; readonly onReply?: (() => void) | undefined };
  /** Ce qui PARCOURT le média : barre de lecture, pellicule. */
  readonly children?: ReactNode;
  readonly hidden?: boolean;
  /**
   * Le média est TENU (appui long, #9072) : les CONTRÔLES cèdent, la légende
   * reste lisible et redescend — la capsule quitte le flux, le rail garde sa
   * largeur pour que le texte ne se recompose pas sous le doigt.
   */
  readonly held?: boolean;
  readonly placement?: Placement;
}) {
  const chrome = useYield(hidden);
  const controls = useYield(held);
  const onReply = held ? undefined : reply?.onReply;
  const hasRow = caption !== undefined || rail !== undefined;
  if (!hasRow && onReply === undefined && children === undefined) return null;
  const placed = {
    overlay: `${SCRIM_CLASS[scrim]} absolute inset-x-0 bottom-0 z-10 pt-10`,
    floating: 'absolute inset-x-0 bottom-0 z-10',
    corridor: 'relative z-10',
  }[placement];
  return (
    <div
      {...probe}
      data-viewer-bottom-bar=""
      data-chrome-yields={chrome['data-chrome-yields']}
      inert={chrome.inert}
      className={`viewer-chrome pointer-events-none flex flex-col gap-3 ${placed}`}
      style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 12px)', ...chrome.style }}
    >
      {hasRow ? (
        <div data-viewer-bottom-row="" className="flex items-end gap-3 ps-4 pe-2">
          <div data-viewer-caption="" className="viewer-ink-shadow flex min-w-0 flex-1 flex-col gap-1">
            {caption}
          </div>
          {rail === undefined ? null : (
            <div
              data-viewer-rail-slot=""
              data-chrome-yields={controls['data-chrome-yields']}
              inert={controls.inert}
              className="shrink-0"
              style={controls.style}
            >
              {rail}
            </div>
          )}
        </div>
      ) : null}
      {onReply === undefined || reply === undefined ? null : (
        <div className="px-3">
          <ViewerReplyCapsule label={reply.label} onReply={onReply} />
        </div>
      )}
      {children}
    </div>
  );
}
