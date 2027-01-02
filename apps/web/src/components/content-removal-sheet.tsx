import { useEffect, useId, useRef, useState } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { MODERATION_REASON_MAX, MODERATION_REASON_MIN, moderationReasonOf } from '@/lib/view/content-removal';

import { Sheet } from './sheet';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

export type ReasonSheetCopy = { readonly title: string; readonly label: string; readonly notice: string; readonly confirm: string; readonly optional: boolean };

/**
 * **LE MOTIF DU RETRAIT** (#11150) — UNE feuille pour les quatre surfaces où
 * la modération retire le contenu d'un autre : un message, une publication,
 * une story, un commentaire. Le motif est OBLIGATOIRE (`moderationReasonOf`,
 * 3 à 500 caractères nettoyés) : « Retirer » reste désactivé tant qu'il ne
 * l'est pas, et la feuille dit pourquoi on le demande — l'auteur en sera
 * prévenu.
 *
 * Le focus part sur le champ ; Échap et le voile annulent (la feuille s'en
 * charge). `onConfirm` reçoit le motif NETTOYÉ.
 *
 * **CHANGER LA VISIBILITÉ** (#26974) — la même feuille, après le
 * choix du niveau, avec ses propres mots (`copy`). Motif facultatif : le champ
 * vide s'accepte, `onConfirm` reçoit une chaîne vide, et la feuille dit quand
 * l'auteur est prévenu. Écrit mais trop court, il bloque toujours.
 */
export function ContentRemovalSheet({
  onConfirm,
  onCancel,
  busy = false,
  copy,
}: {
  readonly busy?: boolean;
  /** Les mots d'un autre geste que « Retirer », déjà traduits ; absent : la feuille retire. */
  readonly copy?: ReasonSheetCopy;
  readonly onConfirm: (reason: string) => void;
  readonly onCancel: () => void;
}) {
  const language = currentInterfaceLanguage();
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const optional = copy?.optional === true;
  const empty = text.trim() === '';
  const reason = optional && empty ? '' : moderationReasonOf(text);
  const showsBounds = !optional || !empty;

  useEffect(() => {
    const timer = setTimeout(() => field.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Sheet title={copy?.title ?? translate(language, 'moderation.remove.title')} presentation="centered" bodyAs="div" dialogData={{ 'data-content-removal-sheet': '' }} onClose={onCancel}>
      <div className="grid gap-4 px-5 pb-5 pt-2">
        <div className="grid gap-1">
          <label htmlFor={fieldId} className="text-caption font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
            {copy?.label ?? translate(language, 'moderation.remove.reason.label')}
          </label>
          <textarea
            id={fieldId}
            ref={field}
            data-content-removal-reason
            rows={3}
            maxLength={MODERATION_REASON_MAX}
            required={!optional}
            value={text}
            onInput={(event) => setText(event.currentTarget.value)}
            onChange={() => undefined}
            aria-describedby={showsBounds ? `${fieldId}-notice ${fieldId}-bounds` : `${fieldId}-notice`}
            className={`rounded-card px-4 py-3 text-body ${FOCUS}`}
            style={{ backgroundColor: 'var(--color-ios-card)', border: '1px solid var(--color-edge)', color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
          />
          <span id={`${fieldId}-notice`} className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {copy?.notice ?? translate(language, 'moderation.remove.reason.notice')}
          </span>
          {showsBounds ? (
            <span id={`${fieldId}-bounds`} data-content-removal-bounds className="text-caption tabular-nums" style={{ color: 'var(--color-ios-ink-3)' }}>
              {translate(language, 'moderation.remove.reason.bounds', { min: String(MODERATION_REASON_MIN), max: String(MODERATION_REASON_MAX) })}{' '}
              {translate(language, 'moderation.remove.reason.count', { count: String(text.trim().length), max: String(MODERATION_REASON_MAX) })}
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            data-content-removal="cancel"
            onClick={onCancel}
            className={`btn-press rounded-card px-5 text-body font-semibold ${FOCUS}`}
            style={{ minHeight: 48, border: '1px solid var(--color-edge)', color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
          >
            {translate(language, 'common.cancel')}
          </button>
          <button
            type="button"
            data-content-removal="confirm"
            disabled={reason === null || busy}
            aria-busy={busy ? 'true' : undefined}
            onClick={() => {
              if (reason !== null && !busy) onConfirm(reason);
            }}
            className={`btn-press rounded-card px-5 text-body font-semibold text-ios-on-brand disabled:opacity-40 ${FOCUS}`}
            style={{ minHeight: 48, backgroundColor: copy === undefined ? 'var(--color-error)' : 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
          >
            {copy?.confirm ?? translate(language, 'moderation.remove.action')}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
