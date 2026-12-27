import { KERNEL_DESTROY_AT } from '@meeshy/shared/utils/kernel-attempt-policy';

import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelKey } from '@/lib/i18n-kernel';
import { ActionButton } from '@/routes/link-page-parts';

import { CARD, FOCUS, INK, INK_2, TextButton, useKernelText } from './kernel-parts';

const PAGES: readonly { readonly glyph: GlyphShape; readonly title: KernelKey; readonly body: KernelKey }[] = [
  { glyph: GLYPHS.lock, title: 'kernel.setup.welcome.title', body: 'kernel.setup.welcome.body' },
  { glyph: GLYPHS.plus, title: 'kernel.intro.adding.title', body: 'kernel.web.addIntro' },
  { glyph: GLYPHS.key, title: 'kernel.intro.privacy.title', body: 'kernel.intro.privacy.body' },
  { glyph: KERNEL_GLYPHS.hourglass, title: 'kernel.intro.defense.title', body: 'kernel.intro.defense.body' },
];

/** La présentation : ce que le Kernel garde, comment, et ce qui le détruit. */
export function KernelIntro({ page, onPage, doneLabel, onDone }: { readonly page: number; readonly onPage: (page: number) => void; readonly doneLabel: string; readonly onDone: () => void }) {
  const text = useKernelText();
  const shown = PAGES[page] ?? PAGES[0];
  if (shown === undefined) return null;
  const isLast = page === PAGES.length - 1;
  return (
    <section className="mx-auto grid w-full max-w-md justify-items-center gap-5 py-8 text-center" data-kernel-setup="welcome">
      <span aria-hidden="true" className="grid size-24 place-items-center rounded-full" style={{ ...CARD, color: 'var(--color-ios-brand)' }}>
        <GlyphSvg glyph={shown.glyph} size={44} />
      </span>
      <div className="grid content-start gap-2" style={{ minHeight: 132 }} aria-live="polite">
        <h2 className="text-thread font-semibold" style={INK}>
          {text.say(shown.title)}
        </h2>
        <p className="text-body" style={INK_2}>
          {text.say(shown.body, KERNEL_DESTROY_AT)}
        </p>
      </div>
      <div className="flex">
        {PAGES.map(({ title }, index) => (
          <button key={title} type="button" aria-label={text.say('kernel.intro.page', index + 1, PAGES.length)} aria-current={index === page ? 'step' : undefined} onClick={() => onPage(index)} className={`btn-press grid size-11 place-items-center rounded-full ${FOCUS}`}>
            <span className="size-2 rounded-full" style={{ backgroundColor: index === page ? 'var(--color-ios-brand)' : 'var(--color-ios-ink-3)' }} />
          </button>
        ))}
      </div>
      <div className="grid w-full gap-2">
        <ActionButton onClick={onDone} data={{ 'data-kernel-action': 'begin' }}>
          {doneLabel}
        </ActionButton>
        {isLast ? null : <TextButton onClick={() => onPage(page + 1)}>{text.say('kernel.setup.continue')}</TextButton>}
      </div>
    </section>
  );
}
