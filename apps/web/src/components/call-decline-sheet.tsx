import '@/styles/call-dial.css';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { DECLINE_REPLY_KEYS, DECLINE_REPLY_MAX_LENGTH, declineWithReply, type DeclineReplyDeps } from '@/lib/calls/decline-reply';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * **REFUSER AVEC UN MESSAGE** (#8065) — la feuille qui monte de l'écran
 * entrant au toucher de « Message » : quatre réponses rapides, puis un champ
 * libre. Un toucher suffit pour la réponse nominale (refus + message) ;
 * « Annuler » rend la sonnerie intacte. Mêmes teintes et même clavier que la
 * feuille des périphériques (`call-devices-sheet.tsx`) : Échap ferme, le
 * focus revient à « Message ».
 */

type SheetCall = Parameters<typeof declineWithReply>[0]['call'];

const INK_2 = 'var(--color-on-media-3)';
const ROW = 'var(--color-media-fill)';
const RISE = { '--layer-shift': '0 100%', '--layer-scale': '1' } as CSSProperties;

export function CallDeclineSheet({
  call,
  language,
  deps,
  onClose,
  leaving = false,
}: {
  readonly call: SheetCall;
  readonly language: InterfaceLanguage;
  readonly deps: DeclineReplyDeps;
  readonly onClose: () => void;
  readonly leaving?: boolean;
}) {
  const [draft, setDraft] = useState('');
  useBackDismiss(onClose, { held: true });
  const panel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('[data-call-decline-reply], [data-call-decline-dismiss]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
  }, [onClose]);

  const reply = (text: string) => {
    if (declineWithReply({ call, text, language, deps })) onClose();
  };
  /* #13171 — conversation vue chiffrée de bout en bout : aucune réponse ne
     s'offre, la feuille dit où écrire, et « Annuler » rend l'écran entrant. */
  const withheld = call !== null && deps.canReply?.(call.conversationId) === false;

  return (
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center" data-call-decline="">
      <button type="button" aria-label={translate(language, 'callDecline.cancel')} tabIndex={-1} onClick={onClose} className="absolute inset-0" {...layerMotion(leaving, { ...INFORM_FADE, background: 'var(--color-scrim)' })} />
      <div
        ref={panel}
        {...layerMotion(leaving, { ...RISE, background: 'var(--ios-indigo-950)', color: 'var(--color-on-media)' })}
        role="dialog"
        aria-modal="true"
        aria-labelledby="call-decline-title"
        className="relative flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-t-card p-4 pb-safe sm:rounded-card"
      >
        <h2 id="call-decline-title" className="text-body font-semibold">
          {translate(language, 'callDecline.title')}
        </h2>
        {withheld ? (
          <>
            <p role="status" className="text-body" style={{ color: INK_2 }} data-call-decline-end-to-end="">
              {translate(language, __SHELL__ ? 'composer.writeRestriction.endToEnd.shell' : 'composer.writeRestriction.endToEnd')}
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="min-h-11 rounded-full px-4 text-body" style={{ color: INK_2 }} data-call-decline-dismiss="">
                {translate(language, 'callDecline.cancel')}
              </button>
            </div>
          </>
        ) : null}
        {withheld ? null : (
        <ul className="flex flex-col gap-2">
          {DECLINE_REPLY_KEYS.map((key) => {
            const text = translate(language, key);
            return (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => {
                    impact('light');
                    reply(text);
                  }}
                  className="call-press flex min-h-11 w-full items-center rounded-card px-3 text-start text-body"
                  style={{ background: ROW, color: 'var(--color-on-media)' }}
                  data-call-decline-reply={key}
                >
                  {text}
                </button>
              </li>
            );
          })}
        </ul>
        )}
        {withheld ? null : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            reply(draft);
          }}
        >
          <label className="text-mini" style={{ color: INK_2 }} htmlFor="call-decline-custom">
            {translate(language, 'callDecline.custom.label')}
          </label>
          <input
            id="call-decline-custom"
            type="text"
            value={draft}
            onInput={(event) => setDraft(event.currentTarget.value)}
            placeholder={translate(language, 'callDecline.custom.placeholder')}
            maxLength={DECLINE_REPLY_MAX_LENGTH}
            enterKeyHint="send"
            className="min-h-11 w-full rounded-card px-3 text-body"
            style={{ background: ROW, color: 'var(--color-on-media)' }}
            data-call-decline-custom=""
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="min-h-11 rounded-full px-4 text-body" style={{ color: INK_2 }}>
              {translate(language, 'callDecline.cancel')}
            </button>
            <button
              type="submit"
              disabled={draft.trim().length === 0}
              className="min-h-11 rounded-full px-4 text-body font-semibold disabled:opacity-40"
              style={{ background: 'var(--ios-error-strong)', color: 'var(--color-ios-on-brand)' }}
            >
              {translate(language, 'callDecline.custom.send')}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
