import { Fragment, useEffect, useState } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelKey } from '@/lib/i18n-kernel';
import { journalDeviceOf, journalLineOf, type KernelJournalMark } from '@/lib/kernel/kernel-journal';
import type { KernelAttemptsRead, KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelAttemptRow } from '@/lib/kernel/kernel-wire';

import { CARD, INK, INK_2, KernelNoticeView, problemText, TextButton, useKernelText } from './kernel-parts';

/** `outcome` : ce que seule l'icône montre, dit à qui ne la voit pas. */
const MARKS: Readonly<Record<KernelJournalMark, { readonly glyph: keyof typeof KERNEL_GLYPHS; readonly color: string; readonly outcome?: KernelKey }>> = {
  succeeded: { glyph: 'checkCircle', color: 'var(--color-success)', outcome: 'kernel.attempt.succeeded' },
  failed: { glyph: 'xCircle', color: 'var(--color-error)', outcome: 'kernel.attempt.failed' },
  notice: { glyph: 'envelopeSimple', color: INK_2.color },
  paused: { glyph: 'pauseCircle', color: INK_2.color },
  erased: { glyph: 'trash', color: INK_2.color },
  other: { glyph: 'circle', color: INK_2.color },
};

/** Des faits de plusieurs langues : la ligne garde le sens de l'écran, chacun garde le sien. */
const FACTS = { ...INK_2, unicodeBidi: 'isolate' } as const;

/** Ce qui s'est passé, puis quand, où et depuis quel appareil (`KernelJournalRow` d'iOS). */
function JournalRow({ row }: { readonly row: KernelAttemptRow }) {
  const text = useKernelText();
  const { name, mark } = journalLineOf(row);
  const { glyph, color, outcome } = MARKS[mark];
  const at = new Date(row.at);
  const where = [row.location, row.ip, row.device === null ? null : journalDeviceOf(row.device)].filter((part) => part !== null);
  return (
    <li className="grid gap-1 px-4 py-3" data-kernel-attempt={mark}>
      <span className="flex items-start gap-2 text-body" style={INK}>
        <span className="mt-0.5 shrink-0" style={{ color }}><GlyphSvg glyph={KERNEL_GLYPHS[glyph]} size={20} /></span>
        <span data-kernel-attempt-name>{text.say(name)}</span>
        {outcome === undefined || outcome === name ? null : <span className="sr-only">{text.say(outcome)}</span>}
      </span>
      <span className="break-words text-caption" style={FACTS}>
        <time dir="auto" dateTime={at.toISOString()}>{at.toLocaleString(text.language, { dateStyle: 'medium', timeStyle: 'short' })}</time>
        {where.map((part) => (
          <Fragment key={part}>
            {' · '}
            <bdi>{part}</bdi>
          </Fragment>
        ))}
      </span>
    </li>
  );
}

/** N13 — le journal des tentatives. */
export function KernelJournal({ vault }: { readonly vault: KernelVault }) {
  const text = useKernelText();
  const [read, setRead] = useState<KernelAttemptsRead | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isHere = true;
    void vault.attempts().then((attempts) => isHere && setRead(attempts));
    return () => {
      isHere = false;
    };
  }, [vault, tries]);
  if (read === null) return <MeeshyProgressRing label={text.say('kernel.journal.loading')} diameter={40} tint={{ solid: 'var(--color-ios-brand)' }} />;
  if (read.kind === 'failed') {
    return (
      <KernelNoticeView glyph={KERNEL_GLYPHS.info} title={problemText(text, read.problem)}>
        <TextButton onClick={() => setTries((count) => count + 1)}>{text.say('kernel.retry')}</TextButton>
      </KernelNoticeView>
    );
  }
  return (
    <ul className="grid overflow-hidden rounded-card" style={CARD}>
      {read.rows.map((row) => (
        <JournalRow key={`${row.at}-${row.kind}`} row={row} />
      ))}
    </ul>
  );
}
