import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { impact } from '@/lib/view/haptics';
import { COMPOSER_LINE_GLYPHS } from '@/components/glyphs-composer-line';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { deviceComposerFoldMemory, type ComposerFoldMemory } from '@/lib/view/composer-fold-memory';

const FOLD_TARGET_PX = 44;

type ComposerFoldOffer = {
  readonly bodyId: string;
  readonly foldRef: RefObject<HTMLButtonElement | null>;
  readonly onFold: () => void;
};

const ComposerFoldContext = createContext<ComposerFoldOffer | null>(null);
const ComposerPendingContext = createContext<((pending: boolean) => void) | null>(null);

/** Le geste « glisser vers le bas » de la ligne (#24424, § D) lit ici s'il peut réduire la barre. */
export const useComposerFold = (): (() => void) | null => useContext(ComposerFoldContext)?.onFold ?? null;

/** Ce qui attend dans la barre réduite (texte, vocal, citation) : le point violet de la bulle le dit (§ D3). */
export function useReportComposerPending(pending: boolean): void {
  const report = useContext(ComposerPendingContext);
  useEffect(() => report?.(pending), [report, pending]);
}

/**
 * « RÉDUIRE », L'ACTION NOMMÉE DU GLISSÉ (#24424, § D4, J1) — la ligne ne montre plus de ⌄ : on réduit en glissant
 * le (+) vers le bas. Ce bouton en est l'alternative au clavier et au lecteur d'écran ; il ne se peint qu'au focus.
 */
export function ComposerFoldButton({ composing }: { readonly composing: boolean }) {
  const offer = useContext(ComposerFoldContext);
  if (offer === null || composing) return null;
  return (
    <button
      ref={offer.foldRef}
      type="button"
      data-composer-fold=""
      aria-label={translate(currentInterfaceLanguage(), 'conversation.composer.fold')}
      aria-expanded
      aria-controls={offer.bodyId}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={offer.onFold}
      className="sr-only grid shrink-0 place-items-center rounded-full focus-visible:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ width: FOLD_TARGET_PX, height: FOLD_TARGET_PX, color: 'var(--composer-icon, var(--color-ios-ink-2))', outlineColor: 'var(--accent, var(--color-ios-brand))' }}
    >
      <Glyph name="caretDown" size={14} />
    </button>
  );
}

export type ComposerFoldSpec = {
  readonly conversationId: string;
  readonly memory?: ComposerFoldMemory;
};

/**
 * LE REPLI DE LA BARRE D'UNE CONVERSATION (#9955 côté web, #16341) — miroir
 * de `foldableConversationComposer` (iOS) et du repli des commentaires du web
 * (`comment-composer.tsx`) : le ⌄, tout à droite, réduit la barre à UNE bulle ;
 * la bulle la rouvre. La barre reste MONTÉE, à hauteur nulle : le brouillon,
 * les pièces jointes et la citation vivent dans le composeur et ne dépendent
 * d'aucun démontage. Une saisie qui commence (le focus entre dans le champ —
 * « Répondre », « dis-lui salut ») rouvre la barre, comme sur iOS.
 *
 * On réduit en glissant le (+) vers le bas (#24424, § D) ; `ComposerFoldButton`, « Réduire », en est l'action
 * nommée, visible au focus, retirée pendant qu'on compose — comme `ConversationComposerFold.offersFoldButton`.
 * La bulle porte un point quand un message attend dans la barre réduite (§ D3).
 *
 * L'état est retenu PAR CONVERSATION (#16341) : on le retrouve en revenant, y
 * compris après un rechargement ; une conversation jamais touchée reste dépliée.
 */
export function ThreadComposerFold({
  spec,
  children,
  onPending,
}: {
  readonly spec: ComposerFoldSpec;
  readonly children: ReactNode;
  /** Ce que la barre retient (texte, pièce, enregistrement, citation) : l'habillage en tire « le composer est vide ». */
  readonly onPending?: ((pending: boolean) => void) | undefined;
}) {
  const { conversationId } = spec;
  const memory = spec.memory ?? deviceComposerFoldMemory();
  const language = currentInterfaceLanguage();
  const bodyId = useId();
  const [folded, setFolded] = useState(() => memory.isFolded(conversationId));
  const [waiting, setWaiting] = useState(false);
  const pendingRelay = useRef(onPending);
  pendingRelay.current = onPending;
  const reportPending = useCallback((pending: boolean) => {
    setWaiting(pending);
    pendingRelay.current?.(pending);
  }, []);
  const foldRef = useRef<HTMLButtonElement | null>(null);
  const unfoldRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setFolded(memory.isFolded(conversationId));
  }, [memory, conversationId]);

  const choose = (next: boolean) => {
    impact('light');
    setFolded(next);
    memory.remember(conversationId, next);
    requestAnimationFrame(() => (next ? unfoldRef : foldRef).current?.focus());
  };

  /* UNE VALEUR DE CONTEXTE STABLE (revue de #24570) : le composeur, `memo`, la lit (`useComposerFold`) ; une valeur
     neuve à chaque rendu de l'hôte forçait son corps à chaque image de défilement du fil. Elle ne change qu'au repli. */
  const chooseLatest = useRef(choose);
  chooseLatest.current = choose;
  const offer = useMemo<ComposerFoldOffer | null>(
    () => (folded ? null : { bodyId, foldRef, onFold: () => chooseLatest.current(true) }),
    [folded, bodyId],
  );

  const reopenOnTyping = () => {
    if (!folded) return;
    setFolded(false);
    memory.remember(conversationId, false);
  };

  return (
    <div data-composer-fold-host="" className="flex items-end" style={folded ? { justifyContent: 'center' } : undefined}>
      {folded ? (
        <span
          data-composer-unfold-pop=""
          className="shrink-0"
          ref={(element) => {
            unfoldRef.current = element?.querySelector('button') ?? null;
          }}
        >
          <MeeshyGlassButton
            label={waiting ? `${translate(language, 'conversation.composer.unfold')}, ${translate(language, 'composer.line.pending')}` : translate(language, 'conversation.composer.unfold')}
            badge={waiting ? <span data-composer-pending-dot="" className="block size-2.5 rounded-full" style={{ backgroundColor: 'var(--accent, var(--color-ios-brand))' }} /> : null}
            glyph={<GlyphSvg glyph={COMPOSER_LINE_GLYPHS.chatCircleFill} size={20} />}
            tone="theme"
            tint="card"
            activation={{ expanded: false, controls: bodyId }}
            haptic="none"
            data={{ 'data-composer-unfold': '' }}
            onPress={() => choose(false)}
          />
        </span>
      ) : null}
      <div
        id={bodyId}
        data-composer-fold-body=""
        onFocus={reopenOnTyping}
        className="min-w-0 flex-1 transition-opacity duration-[var(--motion-morph-duration)] ease-[var(--motion-morph)]"
        style={folded ? { height: 0, overflow: 'hidden', opacity: 0, flex: '0 0 0px' } : undefined}
      >
        <ComposerPendingContext.Provider value={reportPending}>
          <ComposerFoldContext.Provider value={offer}>{children}</ComposerFoldContext.Provider>
        </ComposerPendingContext.Provider>
      </div>
    </div>
  );
}
