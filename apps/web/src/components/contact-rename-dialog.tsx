import { useEffect, useId, useRef, useState } from 'react';

import '@/styles/sheet-motion.css';

import { CONTACT_NAME_MAX, cleanContactName } from '@/lib/api/contact-name';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * RENOMMER QUELQU'UN — POUR SOI (#21417), la règle commune aux trois
 * plateformes. Le champ s'ouvre sur le nom que je lui donne, VIDE s'il n'y en
 * a pas ; le nom de profil se lit en indice ; un champ vide rend ce nom de
 * profil (`null`) ; valider sans rien changer ferme sans rien écrire. Même
 * modale que `ConfirmDialog`, sortie jouée comprise.
 */
export function ContactRenameDialog({
  language,
  contactName,
  profileName,
  onSave,
  onCancel,
}: {
  readonly language: InterfaceLanguage;
  readonly contactName: string | null;
  readonly profileName: string | null;
  readonly onSave: (name: string | null) => void;
  readonly onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hintId = useId();
  const inputId = useId();
  const current = cleanContactName(contactName);
  const [draft, setDraft] = useState(current ?? '');
  useBackDismiss(onCancel);
  const { leave } = useDialogExit(ref, { kind: 'confirm' });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      data-contact-rename-dialog=""
      aria-labelledby={titleId}
      onClose={onCancel}
      className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-card p-0 backdrop:bg-veil"
      style={{ ...DIALOG_MOTION_STYLE, backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', border: 0 }}
    >
      <form
        className="grid gap-3 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          const name = cleanContactName(draft);
          if (name === current) return onCancel();
          onSave(name);
        }}
      >
        <h2 id={titleId} className="text-thread font-extrabold">
          {translateCircles(language, 'circles.rename.action')}
        </h2>
        <label htmlFor={inputId} className="text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateCircles(language, 'circles.rename.label')}
        </label>
        <input
          id={inputId}
          type="text"
          value={draft}
          onInput={(event) => setDraft(event.currentTarget.value)}
          {...(profileName === null ? {} : { placeholder: profileName })}
          maxLength={CONTACT_NAME_MAX}
          enterKeyHint="done"
          autoComplete="off"
          aria-describedby={hintId}
          autoFocus
          className="min-h-11 w-full rounded-card px-3 text-input outline-none focus-visible:outline-2"
          style={{
            backgroundColor: 'var(--color-ios-surface)',
            color: 'var(--color-ios-ink)',
            border: '1px solid var(--color-edge)',
            outlineColor: 'var(--color-ios-brand)',
          }}
        />
        <p id={hintId} className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateCircles(language, 'circles.rename.hint')}
        </p>
        <div className="mt-2 flex flex-wrap gap-2.5">
          <button
            type="button"
            data-contact-rename="cancel"
            onClick={leave}
            className="btn-press grid flex-auto place-items-center rounded-chip px-3 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              minHeight: 48,
              color: 'var(--color-ios-ink)',
              border: '1.5px solid color-mix(in srgb, var(--color-ios-ink-3) 45%, transparent)',
              outlineColor: 'var(--color-ios-brand)',
            }}
          >
            {translate(language, 'common.cancel')}
          </button>
          <button
            type="submit"
            data-contact-rename="save"
            className="btn-press grid flex-auto place-items-center rounded-chip px-3 text-body font-bold text-ios-on-brand focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ minHeight: 48, backgroundColor: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
          >
            {translateCircles(language, 'circles.rename.save')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
