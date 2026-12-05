import '@/styles/list-states.css';

import { Glyph } from '@/components/glyph';
import { BUTTON } from '@/components/ui-chrome';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * `content-center` ET NON `place-items-center` SEUL (#5650, revue-correction)
 * — `grid flex-1 place-items-center` centre chaque enfant DANS SA RANGÉE, et
 * les rangées implicites se répartissent sur toute la hauteur : à l'écran,
 * l'icône était collée en haut, le titre au tiers, le bouton en bas — quatre
 * éléments éparpillés au lieu d'un bloc. `align-content: center` TASSE les
 * rangées au centre ; `gap-3` redevient l'espacement réel entre elles.
 */
export function ListError({ online, onRetry }: { readonly online: boolean; readonly onRetry: () => void }) {
  const language = currentInterfaceLanguage();
  return (
    <li role="alert" className="list-error-in grid flex-1 content-center justify-items-center gap-3 px-6 text-center">
      <span style={{ color: 'var(--color-error)' }}>
        <Glyph name="warningCircle" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {translate(language, online ? 'list.error.title' : 'common.offline')}
      </p>
      <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {/*
          UNE PHRASE DE PRODUIT, JAMAIS LE MESSAGE DU SERVEUR
          (revue-correction #5650) — cette ligne rendait `error.message`,
          c'est-à-dire la CHAÎNE PLATE que la passerelle sert
          (`sendError`) : « Internal server error », « Unauthorized access
          to this conversation »… de l'ANGLAIS technique sur le premier
          écran d'un lecteur francophone, et une fuite d'interne quand la
          chaîne nomme une contrainte ou une table. iOS ne fait pas
          autrement : `conversations.error.title` + un sous-titre FIXE
          (`ConversationListView.swift:1761-1793`), jamais l'erreur brute.
        */}
        {translate(language, online ? 'list.error.body' : 'list.error.body.offline')}
      </p>
      <button type="button" onClick={onRetry} className={BUTTON.primary}>
        {translate(language, 'common.retry')}
      </button>
    </li>
  );
}

export function ListFilterEmpty({ message, onShowAll }: { readonly message: string; readonly onShowAll: () => void }) {
  return (
    <li
      className="mx-2 mt-8 grid place-items-center gap-3 rounded-hero p-6 text-center"
      style={{ border: '2px dashed color-mix(in srgb, var(--color-ios-brand) 40%, transparent)' }}
    >
      <Glyph name="magnifyingGlass" size={40} style={{ color: 'var(--color-ios-ink-3)' }} />
      <p className="text-body" style={{ color: 'var(--color-ios-ink)' }}>
        {message}
      </p>
      <button type="button" onClick={onShowAll} className={BUTTON.primary}>
        {translate(currentInterfaceLanguage(), 'list.showAll')}
      </button>
    </li>
  );
}
