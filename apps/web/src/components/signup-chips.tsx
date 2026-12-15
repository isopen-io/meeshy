import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * LES DEUX PUCES DE L'INSCRIPTION (#23998, D-252) — ce que le compte SERA,
 * dit en deux mots et modifiable d'un toucher.
 *
 * Directive porteur 2026-12-15 : « éviter trop d'information », « le chemin
 * le plus court avec le plus d'information ». La carte « Votre compte »
 * dépliait trois saisies déjà justes ; les puces en montrent le résultat —
 * le `@pseudo` dérivé de l'adresse, la langue dans laquelle on lira — et ne
 * déplient que ce qu'on veut changer :
 *
 * - `identity` OUVRE la zone d'édition (`aria-expanded`, `aria-controls`) :
 *   nom affiché, pseudo, mot de passe facultatif ;
 * - `language` ouvre la feuille des langues.
 *
 * Chaque puce se NOMME en contenant ce qu'elle montre (WCAG 2.5.3) et tient
 * 44 px de haut.
 */

const CHIP_CLASS = 'btn-press inline-flex min-w-0 items-center gap-1.5 rounded-chip px-3 text-title font-semibold';

const chipStyle = (active: boolean) => ({
  minHeight: 44,
  color: 'var(--color-ios-ink)',
  backgroundColor: active ? 'color-mix(in srgb, var(--ios-indigo-500) 16%, transparent)' : 'var(--color-ios-card)',
});

export const SIGNUP_IDENTITY_EDITOR_ID = 'signup-identity-editor';

export function SignupChips({
  language,
  username,
  isEditingIdentity,
  onToggleIdentity,
  readingLanguage,
  onChooseLanguage,
}: {
  readonly language: InterfaceLanguage;
  /** Le pseudo que le compte portera — tapé, ou dérivé de l'adresse. */
  readonly username: string;
  readonly isEditingIdentity: boolean;
  readonly onToggleIdentity: () => void;
  readonly readingLanguage: { readonly code: string; readonly name: string; readonly flag: string };
  readonly onChooseLanguage: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" data-signup-chips>
      <button
        type="button"
        data-signup-chip="identity"
        onClick={onToggleIdentity}
        aria-expanded={isEditingIdentity}
        aria-controls={SIGNUP_IDENTITY_EDITOR_ID}
        aria-label={translate(language, 'signup.chip.identity', { username })}
        className={CHIP_CLASS}
        style={chipStyle(isEditingIdentity)}
      >
        <span className="truncate">@{username}</span>
      </button>
      <button
        type="button"
        data-signup-chip="language"
        onClick={onChooseLanguage}
        aria-haspopup="dialog"
        aria-label={translate(language, 'signup.chip.language', { language: readingLanguage.name })}
        className={CHIP_CLASS}
        style={chipStyle(false)}
      >
        <span aria-hidden="true">{readingLanguage.flag}</span>
        <span lang={readingLanguage.code}>{readingLanguage.name}</span>
      </button>
    </div>
  );
}
