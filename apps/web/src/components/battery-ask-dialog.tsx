import { useEffect, useId, useRef } from 'react';

import '@/styles/sheet-motion.css';

import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import type { BatteryAskAnswer } from '@meeshy/shared/types/battery-constants';
import type { BatteryAskedEventData } from '@meeshy/shared/types/battery';

import { batteryPhaseOfReading } from '@/lib/battery/battery-ask-live';
import { batteryBadgeOf } from '@/lib/battery/battery-view';
import { translateBattery } from '@/lib/i18n-battery-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { DIALOG_MOTION_STYLE, useDialogExit } from '@/lib/view/dialog-exit';
import { initialsOf } from '@/lib/view/conversation';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import { PeerAvatar } from './peer-avatar';

/**
 * **« X DEMANDE SI TU AS LA CHARGE »** (spec 2026-12-06 § 2) — la modale du destinataire : l'avatar du demandeur
 * portant SON glyphe batterie (le niveau joint à la demande), et deux boutons, Oui et Non. Les deux envoient mon
 * niveau UNE fois ; fermer (✕, Échap, retour matériel) n'envoie RIEN. Un navigateur qui ne sait pas lire sa batterie
 * ne peut pas répondre (le contrat EXIGE un relevé) : les boutons se grisent et une ligne dit pourquoi.
 *
 * `<dialog>` ouvert par `showModal()`, comme `ConfirmDialog` : piège de focus et inertie natifs.
 */

export type BatteryAskProblem = 'battery.ask.gone' | 'battery.ask.answerOffline' | 'battery.ask.answerFailed';

const ASKER_AVATAR = 72;

export function BatteryAskDialog({
  ask,
  language,
  canAnswer,
  busy,
  problem,
  onAnswer,
  onClose,
}: {
  readonly ask: BatteryAskedEventData;
  readonly language: InterfaceLanguage;
  /** Ce navigateur sait-il lire sa batterie ? Sans elle, aucune réponse ne peut partir. */
  readonly canAnswer: boolean;
  readonly busy: boolean;
  readonly problem: BatteryAskProblem | null;
  readonly onAnswer: (answer: BatteryAskAnswer) => void;
  /** Fermer : rien ne part. */
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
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

  const name = ask.asker.displayName ?? ask.asker.username;
  const battery = ask.askerBattery === null ? undefined : batteryBadgeOf({ phase: batteryPhaseOfReading(ask.askerBattery), level: ask.askerBattery.level, charging: ask.askerBattery.charging }, language);
  const disabled = !canAnswer || busy || problem === 'battery.ask.gone';

  return (
    <dialog
      ref={ref}
      data-battery-ask-dialog={ask.askId}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onClose={onClose}
      className="m-auto w-[min(24rem,calc(100%-2rem))] rounded-card p-0 backdrop:bg-veil"
      style={{ ...DIALOG_MOTION_STYLE, backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', border: 0 }}
    >
      <div className="relative grid justify-items-center gap-3 px-5 pb-5 pt-6 text-center">
        <button
          type="button"
          data-battery-ask-close=""
          aria-label={translateBattery(language, 'battery.ask.close')}
          onClick={leave}
          className="btn-press absolute top-2 grid size-11 place-items-center rounded-full text-title focus-visible:outline-2"
          style={{ insetInlineEnd: 8, color: 'var(--color-ios-ink-2)' }}
        >
          <span aria-hidden="true">×</span>
        </button>
        <PeerAvatar
          presenceKey={ask.asker.id}
          ringRef={null}
          initials={initialsOf(name)}
          color={authorAccentColor(ask.asker.id, name)}
          size={ASKER_AVATAR}
          name={name}
          {...(ask.asker.avatar === null ? {} : { src: ask.asker.avatar })}
          {...(battery === undefined ? {} : { battery })}
        />
        <h2 id={titleId} className="text-thread font-extrabold">
          {translateBattery(language, 'battery.ask.title', { name })}
        </h2>
        <p id={bodyId} className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateBattery(language, canAnswer ? 'battery.ask.explain' : 'battery.ask.unavailable')}
        </p>
        <div className="mt-1 flex w-full flex-wrap gap-2.5">
          {(['yes', 'no'] as const).map((answer) => (
            <button
              key={answer}
              type="button"
              data-battery-ask-answer={answer}
              disabled={disabled}
              aria-busy={busy}
              onClick={() => onAnswer(answer)}
              className="btn-press grid flex-auto place-items-center rounded-chip px-3 text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
              style={{
                minHeight: 48,
                color: answer === 'yes' ? 'var(--color-ios-on-brand)' : 'var(--color-ios-ink)',
                backgroundColor: answer === 'yes' ? 'var(--color-ios-brand)' : 'transparent',
                border: answer === 'yes' ? 0 : '1.5px solid color-mix(in srgb, var(--color-ios-ink-3) 45%, transparent)',
              }}
            >
              {translateBattery(language, answer === 'yes' ? 'battery.ask.yes' : 'battery.ask.no')}
            </button>
          ))}
        </div>
        <span data-battery-ask-problem={problem ?? ''} role="alert" className="text-caption" style={{ color: 'var(--color-error)' }}>
          {problem === null ? '' : translateBattery(language, problem)}
        </span>
      </div>
    </dialog>
  );
}
