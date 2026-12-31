import { useEffect, useId, useRef, type ReactNode } from 'react';

import '@/styles/sheet-motion.css';

import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * UN FORMULAIRE DANS UNE MODALE — le même cadre pour changer son pseudo ou ses contacts (#6326) et pour reprendre un
 * numéro à l'inscription (#6650) : titre annoncé, sortie jouée, retour système et Échap qui ferment, « Annuler » à
 * gauche du geste. L'hôte porte les champs, les textes et ce que l'envoi déclenche.
 */
const BUTTON = 'grid min-w-0 flex-auto place-items-center rounded-chip px-4 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60';

export type DialogMark = Readonly<Record<`data-${string}`, string>>;

export function FormDialog({
  title,
  closeLabel,
  closeMark,
  onClose,
  onSubmit,
  submit,
  children,
}: {
  readonly title: string;
  readonly closeLabel: string;
  readonly closeMark?: DialogMark | undefined;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly submit: ReactNode;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useBackDismiss(onClose);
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
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-card p-0 backdrop:bg-veil"
      style={{ ...DIALOG_MOTION_STYLE, backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', border: 0 }}
    >
      <form
        noValidate
        className="grid gap-3 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <h2 id={titleId} className="text-thread font-extrabold">
          {title}
        </h2>
        {children}
        <div className="mt-2 flex flex-wrap gap-2.5">
          <button
            type="button"
            {...closeMark}
            onClick={leave}
            className={`btn-press ${BUTTON} text-body font-semibold`}
            style={{ minHeight: 48, color: 'var(--color-ios-ink)', border: '1.5px solid color-mix(in srgb, var(--color-ios-ink-3) 45%, transparent)' }}
          >
            {closeLabel}
          </button>
          {submit}
        </div>
      </form>
    </dialog>
  );
}

export function FormDialogSubmit({ mark, label, ready, busy }: { readonly mark?: DialogMark | undefined; readonly label: string; readonly ready: boolean; readonly busy: boolean }) {
  return (
    <button
      type="submit"
      {...mark}
      disabled={!ready || busy}
      aria-busy={busy}
      className={`btn-press ${BUTTON} text-body font-bold text-ios-on-brand`}
      style={{ minHeight: 48, background: 'var(--color-ios-brand)' }}
    >
      {label}
    </button>
  );
}
