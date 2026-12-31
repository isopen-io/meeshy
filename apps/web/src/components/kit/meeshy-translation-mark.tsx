import '@/styles/kit-translation-mark.css';
import '@/styles/kit-motion.css';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import { memo, useEffect, useRef, useState } from 'react';

import { impact } from '@/lib/view/haptics';
import { useLongPress } from '@/lib/view/long-press';

import { MeeshyGlass, type MeeshyGlassTone } from './meeshy-glass-tone';
import { MeeshyProgressRing } from './meeshy-progress-ring';
import {
  meeshyTranslationMarkRecipe,
  meeshyTranslationMarkStyle,
  meeshyTranslationMarkTexts,
  type MeeshyTranslationMarkDensity,
  type MeeshyTranslationMarkGlyph,
  type MeeshyTranslationMarkMode,
  type MeeshyTranslationMarkStatus,
  type MeeshyTranslationMarkWords,
} from './meeshy-translation-mark-recipe';

export * from './meeshy-translation-mark-recipe';

export type MeeshyTranslationMarkProps = {
  readonly isShowingOriginal: boolean;
  readonly words: MeeshyTranslationMarkWords;
  readonly sourceLanguageName?: string | undefined;
  readonly originalLanguageName?: string | undefined;
  readonly onToggle?: (() => void) | undefined;
  readonly density?: MeeshyTranslationMarkDensity | undefined;
  readonly mode?: MeeshyTranslationMarkMode | undefined;
  readonly announcement?: string | undefined;
  readonly status?: MeeshyTranslationMarkStatus | undefined;
  /** 0..1, quand le moteur mesure ce qui court : l'anneau se remplit au lieu de tourner. */
  readonly progress?: number | undefined;
  readonly tint?: string | undefined;
  readonly tone?: MeeshyGlassTone | undefined;
  readonly onExplore?: (() => void) | undefined;
  readonly label?: string | undefined;
  readonly haptic?: 'selection' | 'none' | undefined;
  readonly glyph?: ReactNode;
  readonly caption?: ReactNode;
  /** Le drapeau de la langue que le toucher donne, déjà résolu, à la place de la mention et du verbe, qui restent dits. */
  readonly flag?: string | undefined;
  readonly className?: string | undefined;
  /** La version que cette personne a choisie de lire, d'où qu'elle l'ait choisie : la feuille aussi est un geste. */
  readonly chosen?: string | undefined;
  /** La langue de ses mots, quand elle se pose sous un texte d'une autre langue. */
  readonly lang?: string | undefined;
};

const drawn = (path: string): ReactNode => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
);

const TRANSLATE_GLYPH = drawn('M2 4h7M5.5 2.5V4M3.5 4c.4 2.2 2 4.1 4.2 5M7.5 4c-.4 2.2-2.1 4.1-4.4 5M8.5 13.5l2.5-6 2.5 6M9.3 11.5h3.4');
const STATUS_GLYPHS: Readonly<Record<Exclude<MeeshyTranslationMarkGlyph, 'translate' | 'ring'>, ReactNode>> = {
  offline: drawn('M2 6.5a8.5 8.5 0 0 1 12 0M4.3 8.8a5.2 5.2 0 0 1 7.4 0M6.6 11.1a2 2 0 0 1 2.8 0M3 2.5l10 11'),
  retry: drawn('M13 3v3.5H9.5M3 13V9.5h3.5M12.4 6.5A5 5 0 0 0 3.6 6M3.6 9.5a5 5 0 0 0 8.8.5'),
  blocked: drawn('M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M4.1 4.1l7.8 7.8'),
};
const RING_TINT = { solid: 'currentColor' } as const;

type Asked = { readonly promised: string; readonly told: readonly MeeshyTranslationMarkStatus[] };

/**
 * Le résultat d'un geste du lecteur se dit une fois, poliment (#26430), qu'il touche la marque ou choisisse dans la feuille. Sans geste, rien : ni une
 * traduction automatique, ni une demande faite ailleurs. « En cours » ne répond qu'au geste ; ensuite, seul ce qui
 * arrive se dit.
 */
function useSaidOutcome(status: MeeshyTranslationMarkStatus | undefined, isShowingOriginal: boolean, verb: string, words: MeeshyTranslationMarkWords, chosen: string | undefined) {
  const [said, setSaid] = useState('');
  const asked = useRef<Asked | null>(null);
  const shown = useRef({ status, isShowingOriginal });
  const lastChosen = useRef(chosen);
  useEffect(() => {
    const picked = chosen !== undefined && lastChosen.current !== chosen;
    lastChosen.current = chosen;
    if (picked) asked.current = { promised: words.saidTranslation, told: [] };
    const before = shown.current;
    if (!picked && before.status === status && before.isShowingOriginal === isShowingOriginal) return;
    shown.current = { status, isShowingOriginal };
    const ask = asked.current;
    if (ask === null) return setSaid('');
    if (status === undefined) {
      if (isShowingOriginal && before.isShowingOriginal) return setSaid('');
      asked.current = null;
      return setSaid(isShowingOriginal ? words.saidOriginal : ask.promised);
    }
    if (status === 'pending' ? ask.told.length > 0 : ask.told.includes(status)) return;
    asked.current = status === 'pending' || status === 'waiting' ? { promised: words.saidTranslation, told: [...ask.told, status] } : null;
    setSaid(verb);
  }, [status, isShowingOriginal, verb, words, chosen]);
  const ask = (): void => {
    asked.current = { promised: words.saidTranslation, told: [] };
    setSaid('');
  };
  return { said, ask };
}

/**
 * Tenir la marque ouvre toutes les langues : au doigt, au clic droit et par Maj+F10. Safari sur iPhone n'émet pas
 * `contextmenu` pour un appui long, d'où le minuteur commun. Le clic que le relâcher produit ne bascule rien ;
 * celui du clavier (`detail` nul) bascule toujours.
 */
function useExploring(onExplore: (() => void) | undefined) {
  const exploredRef = useRef(false);
  const press = useLongPress({ onOpen: () => {
    exploredRef.current = true;
    onExplore?.();
  } });
  if (onExplore === undefined) return { exploredRef, exploring: {} };
  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    press.onPointerDown(event);
    exploredRef.current = false;
  };
  return { exploredRef, exploring: { ...press, onPointerDown } };
}

/**
 * La marque de traduction : trois densités (le glyphe seul devant un aperçu, la ligne
 * sous un texte, la légende de verre sur un média), trois modes (traduit, original,
 * annonce avant l'envoi). Aucun état : elle annonce ce que l'hôte rend, jamais autre
 * chose. La bascule se nomme par son VERBE (« Voir l'original » ↔ « Voir la traduction ») :
 * elle ne porte donc pas `aria-pressed`, qui ferait dire « Voir la traduction, enfoncé ». Sans `onToggle`, elle informe et ne promet aucun geste (ni bouton, ni halte de
 * clavier, ni point). Seule l'opacité s'anime.
 *
 * `status` dit ce qui arrive à la version promise (#26426) : un anneau (K09) pendant qu'elle court, un glyphe et une
 * encre par état, jamais un demi-effacement. En cours et en attente du réseau le toucher ne fait rien, mais la marque
 * reste dans le parcours clavier et la tenir ouvre toujours les langues.
 *
 * `flag` : dans une conversation, la ligne se réduit au drapeau de la langue que le toucher donne (#26779), avec le petit
 * signe de l'état ; le bouton garde sa phrase pour nom.
 */
export const MeeshyTranslationMark = memo(function MeeshyTranslationMark({
  isShowingOriginal,
  words,
  sourceLanguageName,
  originalLanguageName,
  onToggle,
  density = 'line',
  mode,
  announcement,
  status,
  progress,
  tint,
  tone,
  onExplore,
  label,
  haptic = 'selection',
  glyph,
  caption,
  flag,
  className,
  chosen,
  lang,
}: MeeshyTranslationMarkProps) {
  const resolvedMode: MeeshyTranslationMarkMode = mode ?? (isShowingOriginal ? 'original' : 'translated');
  const recipe = meeshyTranslationMarkRecipe({ density, mode: resolvedMode, hasToggle: onToggle !== undefined, status });
  const texts = meeshyTranslationMarkTexts({ mode: resolvedMode, sourceLanguageName, originalLanguageName, words });
  const { said, ask } = useSaidOutcome(status, isShowingOriginal, texts.toggle, words, chosen);
  const { exploredRef, exploring } = useExploring(onExplore);
  const signOf = (kind: MeeshyTranslationMarkGlyph, diameter: number): ReactNode => (
    <span className="kit-translation__glyph" data-kit-translation-glyph="" data-glyph={kind} data-tone={recipe.glyphTone} aria-hidden="true">
      {kind === 'ring' ? (
        <MeeshyProgressRing progress={progress} label={null} diameter={diameter} tint={RING_TINT} showsPercent={false} />
      ) : kind === 'translate' ? (
        (glyph ?? TRANSLATE_GLYPH)
      ) : (
        STATUS_GLYPHS[kind]
      )}
    </span>
  );
  const glyphNode = signOf(recipe.glyphKind, recipe.glyph);
  const toggle = (event: MouseEvent<HTMLElement>): void => {
    const endsAPress = exploredRef.current && event.detail !== 0;
    exploredRef.current = false;
    if (endsAPress) return;
    if (onToggle === undefined || recipe.isInert) return;
    if (haptic !== 'none') impact('light');
    ask();
    onToggle();
  };
  const toneProps = tone === undefined ? {} : { tone };
  const rootProps = {
    className: className === undefined ? 'kit-translation' : `kit-translation ${className}`,
    style: meeshyTranslationMarkStyle(recipe, tint),
    lang,
    'data-kit-translation-mark': '',
    'data-density': density,
    'data-mode': resolvedMode,
    'data-status': status,
    'data-enters': '',
  };
  const stateProps = {
    'aria-busy': recipe.isBusy ? ('true' as const) : undefined,
    'aria-disabled': recipe.isInert ? ('true' as const) : undefined,
    'data-inert': recipe.isInert ? '' : undefined,
  };
  const saidNode = (
    <span className="sr-only" role="status" aria-live="polite">
      {said}
    </span>
  );

  if (density === 'icon') {
    return (
      <span {...rootProps} role="img" aria-label={label ?? texts.mention}>
        {glyphNode}
      </span>
    );
  }
  if (resolvedMode === 'announce') {
    return (
      <span {...rootProps}>
        {glyphNode}
        <span className="kit-translation__announce">{announcement}</span>
      </span>
    );
  }
  if (density === 'legend') {
    const content = (
      <>
        {glyphNode}
        <span className="kit-translation__caption">{caption}</span>
      </>
    );
    return (
      <span {...rootProps}>
        {onToggle === undefined ? (
          <MeeshyGlass as="span" {...toneProps} className="kit-translation__legend" data-kit-translation-legend="">
            {content}
          </MeeshyGlass>
        ) : (
          <MeeshyGlass as="button" type="button" interactive {...toneProps} className="kit-translation__legend" data-kit-translation-legend="" aria-label={label ?? texts.toggle} {...stateProps} onClick={toggle} {...exploring}>
            {content}
          </MeeshyGlass>
        )}
        {onToggle === undefined ? null : saidNode}
      </span>
    );
  }
  if (flag !== undefined && recipe.showsToggle) {
    return (
      <span {...rootProps} data-flag="">
        <button type="button" className="kit-translation__toggle" data-tone={recipe.toggleTone} aria-label={label ?? texts.toggle} {...stateProps} onClick={toggle} {...exploring}>
          <span data-kit-translation-flag="" aria-hidden="true">
            {flag}
          </span>
          {recipe.flagGlyphKind === null ? null : signOf(recipe.flagGlyphKind, recipe.flagSign)}
        </button>
        {saidNode}
      </span>
    );
  }
  return (
    <span {...rootProps}>
      {glyphNode}
      <span className="kit-translation__mention" data-kit-translation-mention="">
        {texts.mention}
      </span>
      {recipe.showsSeparator ? (
        <span className="kit-translation__dot" data-kit-translation-dot="" aria-hidden="true">
          ·
        </span>
      ) : null}
      {recipe.showsToggle ? (
        <button type="button" className="kit-translation__toggle" data-tone={recipe.toggleTone} aria-label={label} {...stateProps} onClick={toggle} {...exploring}>
          {texts.toggle}
        </button>
      ) : null}
      {recipe.showsToggle ? saidNode : null}
    </span>
  );
});
