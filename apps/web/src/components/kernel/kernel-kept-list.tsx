import type { ReactNode } from 'react';

import type { GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { translate } from '@/lib/i18n-catalog';
import type { KernelText } from '@/lib/i18n-kernel';
import { groupKept, messageOf, servedKept, textOf } from '@/lib/kernel/kernel-kept-message';
import type { KernelEntry } from '@/lib/kernel/kernel-library';

import type { RowLine } from './kernel-home';
import { INK_2, useKernelText } from './kernel-parts';

type Kind = { readonly glyph: GlyphShape; readonly name: string };

/** Ce qu'est un message sans texte, en un mot. */
export function kindOf(text: KernelText, messageType: string): Kind {
  switch (messageType.toLowerCase()) {
    case 'image':
      return { glyph: GLYPHS.image, name: translate(text.language, 'starred.messages.media.image') };
    case 'video':
      return { glyph: KERNEL_GLYPHS.videoCamera, name: translate(text.language, 'starred.messages.media.video') };
    case 'audio':
      return { glyph: GLYPHS.microphone, name: translate(text.language, 'starred.messages.media.audio') };
    case 'file':
      return { glyph: KERNEL_GLYPHS.fileText, name: translate(text.language, 'starred.messages.media.file') };
    case 'location':
      return { glyph: KERNEL_GLYPHS.chatCircle, name: text.say('kernel.kept.kind.location') };
    case 'poll':
      return { glyph: KERNEL_GLYPHS.chatCircle, name: text.say('kernel.kept.kind.poll') };
    case 'sticker':
      return { glyph: KERNEL_GLYPHS.chatCircle, name: text.say('kernel.kept.kind.sticker') };
    default:
      return { glyph: KERNEL_GLYPHS.chatCircle, name: text.say('kernel.kept.kind.text') };
  }
}

export const dayOf = (text: KernelText, date: number | string): string => new Date(date).toLocaleDateString(text.language, { dateStyle: 'medium' });

/** Une ligne : qui, quand, quoi. Ce qui ne se lit pas ici le dit, et ne s'ouvre pas. */
export function keptLine(text: KernelText, entry: KernelEntry, languages: readonly string[]): RowLine {
  const message = messageOf(entry);
  if (message === null) return { glyph: GLYPHS.warningCircle, title: text.say(entry.kept?.state === 'newer' ? 'kernel.kept.newer' : 'kernel.kept.unreadable'), detail: dayOf(text, entry.createdAt), opens: false };
  const written = textOf(message);
  const { glyph, name } = kindOf(text, message.messageType);
  const line = { glyph, title: message.author.displayName || text.say('kernel.kept.author.unknown'), opens: true };
  const day = dayOf(text, message.keptAt);
  return written === null ? { ...line, detail: `${day} · ${name}` } : { ...line, detail: day, excerpt: servedKept(written, languages).text.slice(0, 200) };
}

/** Les messages gardés, sous le nom de leur conversation d'origine. */
export function KeptGroups({ entries, cellOf }: { readonly entries: readonly KernelEntry[]; readonly cellOf: (entry: KernelEntry) => ReactNode }) {
  const text = useKernelText();
  return (
    <div className="grid gap-4">
      {groupKept(entries).map(({ id, title, entries: inGroup }) => (
        <section key={id ?? ''} data-kernel-group className="grid gap-2">
          <h2 dir="auto" className="truncate px-4 text-caption font-semibold" style={INK_2}>
            {id === null ? text.say('kernel.kept.group.other') : title || text.say('kernel.kept.group.untitled')}
          </h2>
          {inGroup.map(cellOf)}
        </section>
      ))}
    </div>
  );
}
