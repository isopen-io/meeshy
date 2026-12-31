import '@/styles/call-dial.css';
import { useEffect, useState } from 'react';

import { DECLINE_REPLY_KEYS, DECLINE_REPLY_MAX_LENGTH, declineWithReply, type DeclineReplyDeps } from '@/lib/calls/decline-reply';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

import { CallSheet, useCallSheetExit, useCallSheetFocus } from './call-sheet';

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

export function CallDeclineSheet({
  call,
  language,
  deps,
  onClose,
}: {
  readonly call: SheetCall;
  readonly language: InterfaceLanguage;
  readonly deps: DeclineReplyDeps;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState('');
  const { leaving, close } = useCallSheetExit(onClose);
  const panel = useCallSheetFocus('[data-call-decline-reply], [data-call-decline-dismiss]');
  /* L'appelant a raccroché, ou l'appel est pris ailleurs : plus rien à refuser, la feuille repart d'elle-même. */
  const ringing = call?.phase.kind === 'incoming';
  useEffect(() => {
    if (!ringing) close();
  }, [ringing, close]);

  const reply = (text: string) => {
    if (declineWithReply({ call, text, language, deps })) close();
  };
  /* #13171 — conversation vue chiffrée de bout en bout : aucune réponse ne
     s'offre, la feuille dit où écrire, et « Annuler » rend l'écran entrant. */
  const withheld = call !== null && deps.canReply?.(call.conversationId) === false;

  return (
    <CallSheet
      leaving={leaving}
      close={close}
      scrimLabel={translate(language, 'callDecline.cancel')}
      ariaLabelledBy="call-decline-title"
      panelRef={panel}
      panelClassName="gap-3 overflow-y-auto p-4"
      rootData={{ 'data-call-decline': '' }}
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
            <button type="button" onClick={close} className="min-h-11 rounded-full px-4 text-body" style={{ color: INK_2 }} data-call-decline-dismiss="">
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
          <button type="button" onClick={close} className="min-h-11 rounded-full px-4 text-body" style={{ color: INK_2 }}>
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
    </CallSheet>
  );
}
