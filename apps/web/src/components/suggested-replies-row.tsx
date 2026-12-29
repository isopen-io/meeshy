import '@/styles/suggested-replies.css';

import { useMemo, useState } from 'react';

import { MeeshyChipRow, type MeeshyChip } from '@/components/kit/meeshy-chip-row';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { SuggestedRepliesRow } from '@/lib/suggested-replies/coordinator';
import { useSuggestedReplies, type DeadlineOf, type SuggestedRepliesSource } from '@/lib/suggested-replies/use-suggested-replies';
import { composerInsertStore } from '@/lib/view/composer-insert';

export type { DeadlineOf, SuggestedRepliesSource } from '@/lib/suggested-replies/use-suggested-replies';

const RIGHT_TO_LEFT: ReadonlySet<string> = new Set(['ar', 'he', 'fa', 'ur']);

const noop = (): void => {};

/**
 * LA RANGÉE DES RÉPONSES SUGGÉRÉES (#22910) — la `MeeshyChipRow` du kit en mode
 * « actions » : aucune puce n'est courante, chacune INSÈRE son texte dans le composer
 * (qui prend le focus), jamais elle n'envoie. La région `aria-live` existe toujours,
 * vide et sans hauteur tant que rien n'est prêt, pour que l'arrivée des puces soit
 * annoncée ; elle porte la langue servie et son sens d'écriture.
 */
type Reveal = { readonly anchorId: string | null; readonly entering: boolean };

export function SuggestedRepliesRowView({ row }: { readonly row: SuggestedRepliesRow | null }) {
  /* UNE RÉVÉLATION PAR ANCRE : la rangée d'une ancre déjà montrée, cachée le temps d'une
     frappe, revient sans rejouer son entrée. */
  const [reveal, setReveal] = useState<Reveal>({ anchorId: null, entering: false });
  if (row !== null && row.anchorId !== reveal.anchorId) setReveal({ anchorId: row.anchorId, entering: true });
  if (row === null && reveal.entering) setReveal({ anchorId: reveal.anchorId, entering: false });
  const chips = useMemo<readonly MeeshyChip[]>(
    () => (row === null ? [] : row.replies.map((reply, index) => ({ id: String(index), title: reply.text, kind: 'action' }))),
    [row],
  );
  const insert = (id: string): void => {
    const reply = row?.replies[Number(id)];
    if (reply !== undefined) composerInsertStore.requestSuggestion(reply.text);
  };
  return (
    <div
      data-suggested-replies=""
      className="suggested-replies"
      aria-live="polite"
      {...(row === null ? {} : { lang: row.language, dir: RIGHT_TO_LEFT.has(row.language) ? 'rtl' : 'ltr' })}
      {...(row !== null && reveal.entering ? { 'data-reveal': 'enter' } : {})}
    >
      {row === null ? null : (
        <MeeshyChipRow
          chips={chips}
          selection={[]}
          label={translate(currentInterfaceLanguage(), 'conversation.composer.suggestedReplies')}
          mode="actions"
          surface="theme"
          onChange={noop}
          onAction={insert}
        />
      )}
    </div>
  );
}

export type SuggestedRepliesProps = {
  readonly source: SuggestedRepliesSource;
  readonly composerEmpty: boolean;
  /** La loi des flammes du fil (`suggestedReplyDeadlineOf`), remise par l'hôte : ce chunk ne l'importe pas. */
  readonly deadlineOf?: DeadlineOf | undefined;
};

export function SuggestedReplies(props: SuggestedRepliesProps) {
  return <SuggestedRepliesRowView row={useSuggestedReplies(props)} />;
}
