import { KERNEL_DESTROY_AT } from '@meeshy/shared/utils/kernel-attempt-policy';

import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyMedallion } from '@/components/kit/meeshy-medallion';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import { KERNEL_SHELVES, type KernelShelf } from '@/lib/kernel/kernel-kept';
import { KERNEL_FOLDER_ORDER, type KernelCategory } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { CARD, CATEGORY_GLYPHS, CATEGORY_TINTS, FOCUS, INK, INK_2, TAB_NAMES, TextButton, useKeepsMessages, useKernelText } from './kernel-parts';

type Page = { readonly glyph: GlyphShape; readonly title: KernelKey; readonly body: (text: KernelText, keepsMessages: boolean) => string };

/** Une phrase ne nomme que ce que le serveur sait garder (`KernelIntroCopy` d'iOS). */
const PAGES: readonly Page[] = [
  { glyph: GLYPHS.lock, title: 'kernel.setup.welcome.title', body: (text, keepsMessages) => text.say(keepsMessages ? 'kernel.intro.purpose.body.kept' : 'kernel.setup.welcome.body') },
  { glyph: GLYPHS.plus, title: 'kernel.intro.adding.title', body: (text, keepsMessages) => (keepsMessages ? text.say('kernel.intro.adding.body.messages', text.say('kernel.keep.action')) : text.say('kernel.web.addIntro')) },
  { glyph: GLYPHS.key, title: 'kernel.intro.privacy.title', body: (text) => text.say('kernel.intro.privacy.body') },
  { glyph: KERNEL_GLYPHS.hourglass, title: 'kernel.intro.defense.title', body: (text) => text.say('kernel.intro.defense.body', KERNEL_DESTROY_AT) },
];
/** La page qui dit comment ranger montre aussi quoi. */
const ADDING = 1;

/** Une conversation entière ne se garde pas encore : ici, « Messages ». */
const contentName = (content: KernelCategory | KernelShelf): KernelKey => (content === 'CONVERSATIONS' ? 'kernel.intro.kind.messages' : TAB_NAMES[content]);

/** Les sortes de contenu, telles que le Kernel les range. */
function Contents() {
  const text = useKernelText();
  const keepsMessages = useKeepsMessages();
  return (
    <div className="grid w-full gap-3">
      {[KERNEL_FOLDER_ORDER, ...(keepsMessages ? [KERNEL_SHELVES] : [])].map((row) => (
        <ul key={row[0]} className="flex">
          {row.map((content) => (
            <li key={content} data-kernel-content={content} className="grid min-w-0 flex-1 justify-items-center gap-1.5 text-caption font-medium" style={INK_2}>
              <MeeshyMedallion glyph={<GlyphSvg glyph={CATEGORY_GLYPHS[content]} />} tint={CATEGORY_TINTS[content]} shape="squircle" size={44} />
              {text.say(contentName(content))}
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

/** La présentation : ce que le Kernel garde, comment, et ce qui le détruit. */
export function KernelIntro({ page, onPage, doneLabel, onDone }: { readonly page: number; readonly onPage: (page: number) => void; readonly doneLabel: string; readonly onDone: () => void }) {
  const text = useKernelText();
  const keepsMessages = useKeepsMessages();
  const shown = PAGES[page] ?? PAGES[0];
  if (shown === undefined) return null;
  const isLast = page === PAGES.length - 1;
  return (
    <section className="mx-auto grid w-full max-w-md justify-items-center gap-5 py-8 text-center" data-kernel-setup="welcome">
      {/* La même place à chaque page : les points et les boutons ne bougent pas sous le doigt. */}
      <div className="grid w-full place-items-center" style={{ minHeight: keepsMessages ? '10rem' : '6rem' }}>
        {page === ADDING ? (
          <Contents />
        ) : (
          <span aria-hidden="true" className="grid size-24 place-items-center rounded-full" style={{ ...CARD, color: 'var(--color-ios-brand)' }}>
            <GlyphSvg glyph={shown.glyph} size={44} />
          </span>
        )}
      </div>
      <div className="grid content-start gap-2" style={{ minHeight: 132 }} aria-live="polite">
        <h2 className="text-thread font-semibold" style={INK}>
          {text.say(shown.title)}
        </h2>
        <p className="text-body" style={INK_2}>
          {shown.body(text, keepsMessages)}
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
