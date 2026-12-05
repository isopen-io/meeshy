import { useEffect, useRef } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { MeeshyGlass } from './kit/meeshy-glass-tone';
import { GlyphSvg } from './glyph';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';

/**
 * LA BARRE DE SÉLECTION (#5814, question 5) — REMPLACE le composeur, jamais
 * un second bandeau (miroir `ConversationView.swift:1986`). Mode MINIMAL :
 * Annuler · « N sélectionnés » (≥ 2 seulement, miroir `SelectionToolbar`
 * iOS) · Transférer · Copier.
 *
 * « TRANSFÉRER » EST LA SECONDE PORTE (#5866, décision porteur #5989) : le
 * menu du message ARME la sélection avec ce message déjà coché, et c'est ICI
 * qu'on VALIDE vers des destinataires. Les deux portes portent le MÊME mot,
 * depuis la MÊME clé de catalogue, parce qu'elles servent le même geste à deux
 * étapes (dimension 6).
 *
 * LA CORBEILLE (#10582) ouvre le dialogue de suppression de la sélection
 * (`MessageDeleteDialog`, « pour tout le monde » / « pour moi ») : elle ne
 * supprime rien par elle-même. Son nom accessible vit dans le catalogue du fil
 * (`message.delete.action`) ; l'hôte ne remet le geste qu'une fois ce
 * catalogue chargé (`useMessageMenu.selectionOffers.delete`).
 *
 * SES TROIS TEXTES VIENNENT DU CATALOGUE (#7555) — ils étaient en dur, en
 * français, sur une barre servie en SEPT langues. Le compteur passe par un
 * paramètre NOMMÉ (`{count}`) et non par une concaténation : l'arabe place le
 * nombre APRÈS le verbe, ce qu'aucun ordre codé au site d'appel ne peut dire.
 */
export function SelectionToolbar({
  count,
  onEnd,
  onCopy,
  onForward,
  onDelete = null,
}: {
  readonly count: number;
  readonly onEnd: () => void;
  /** `null` : rien de coché ne se copie — le bouton n'est pas rendu (#9573). */
  readonly onCopy: (() => void) | null;
  /** `null` : un message coché ne se transfère pas — le bouton n'est pas rendu (#9573). */
  readonly onForward: (() => void) | null;
  /** `null` ou absent : rien de coché ne se supprime — la corbeille n'est pas rendue (#10582). */
  readonly onDelete?: (() => void) | null;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const language = currentInterfaceLanguage();

  /**
   * « SÉLECTIONNER » MET LE FOCUS SUR CETTE BARRE (revue #5814, défaut
   * majeur 8) — `useMessageMenu.onMenuAction('select')` pose
   * `focusTakenRef.current = true` sur la PROMESSE que quelqu'un prend le
   * focus ; mesuré, `document.activeElement` valait BODY après ce geste.
   * Cette barre REMPLACE le composeur exactement quand la sélection
   * démarre (`thread.tsx`, `messageMenu.selection !== null`) : elle MONTE
   * une seule fois par entrée en sélection, donc un effet de montage suffit
   * — pas de coche de rangée à référencer (les rangées sont virtualisées,
   * une réf y survivrait moins sûrement qu'un bouton de la barre elle-même).
   * « Annuler » est le premier contrôle, le plus sûr : il ramène toujours à
   * un état connu, quoi que le lecteur fasse ensuite.
   */
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  return (
    <div className="flex justify-center pb-safe pt-2">
      <MeeshyGlass
        role="toolbar"
        aria-label={translate(language, 'message.selection.toolbar')}
        data-selection-toolbar
        tone="theme"
        className="flex w-[calc(100%-2rem)] max-w-[560px] items-center gap-2 self-center rounded-full px-2 py-1"
      >
        <button
          ref={cancelRef}
          type="button"
          onClick={onEnd}
          data-selection-cancel
          className="grid place-items-center rounded-chip px-3 text-body font-semibold"
          style={{ minHeight: 44, color: 'var(--accent)' }}
        >
          {translate(language, 'common.cancel')}
        </button>
        {onDelete === null ? null : (
          <button
            type="button"
            onClick={onDelete}
            data-selection-delete
            disabled={count === 0}
            aria-label={translateMessagePieces(language, 'message.delete.action')}
            className="grid place-items-center rounded-chip disabled:opacity-40"
            style={{ minHeight: 44, minWidth: 44, color: 'var(--color-error)' }}
          >
            <GlyphSvg glyph={THREAD_MENU_GLYPHS.trash} size={20} />
          </button>
        )}
        <span
          data-selection-count
          className="flex-1 text-center text-body font-medium"
          style={{ color: 'var(--color-ios-ink-2)' }}
        >
          {count >= 2
            ? translate(language, 'message.selection.count', { count: new Intl.NumberFormat(language).format(count) })
            : ''}
        </span>
        {onCopy === null ? null : (
          <button
            type="button"
            onClick={onCopy}
            data-selection-copy
            disabled={count === 0}
            className="grid place-items-center rounded-chip px-3 text-body font-semibold disabled:opacity-40"
            style={{ minHeight: 44, color: 'var(--accent)' }}
          >
            {translate(language, 'message.menu.copy')}
          </button>
        )}
        {onForward === null ? null : (
          <button
            type="button"
            onClick={onForward}
            data-selection-forward
            disabled={count === 0}
            className="grid place-items-center rounded-chip px-3 text-body font-semibold disabled:opacity-40"
            style={{ minHeight: 44, color: 'var(--accent)' }}
          >
            {translate(language, 'message.menu.forward')}
          </button>
        )}
      </MeeshyGlass>
    </div>
  );
}
