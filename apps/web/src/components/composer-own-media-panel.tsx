import { Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';

import { Glyph } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import { servedSpaceFilters, SPACE_SOURCES, type SpaceFilter } from '@/lib/view/meeshy-space';

import { ConversationLinksPage, ConversationMediaPage, type OwnLinks } from './composer-own-conversations';
import type { OwnKernel, OwnPageProps } from './composer-own-parts';
import { ScenesPage, type OwnMessage } from './composer-own-scenes';
import { CARD, HeaderButton, INK, KernelTextProvider, QUIET_FOCUS, useFocusWhenLost, useKernelText } from './kernel/kernel-parts';

export type { OwnMediaDeps } from './composer-own-parts';

export type OwnMediaPanelProps = OwnPageProps & {
  readonly text: KernelText;
  /** Les liens de la conversation ouverte ; `null` hors d'une conversation, ou quand la passerelle ne peut pas les lire. */
  readonly links: OwnLinks | null;
  /** Le message en cours d'écriture : une publication entière y entre par son adresse. */
  readonly message: OwnMessage;
  /** Ce lecteur peut envoyer un fichier : « Parcourir les fichiers » a un effet. */
  readonly canBrowse: boolean;
  /** Rend les portes du panneau d'ajout. */
  readonly onBack: () => void;
  /** Replie tout le panneau : on part lire une conversation. */
  readonly onClose: () => void;
};

const FILTER_NAMES: Readonly<Record<SpaceFilter, KernelKey>> = {
  scene: 'kernel.web.space.scene',
  story: 'kernel.web.space.story',
  reel: 'kernel.web.space.reel',
  post: 'kernel.web.space.post',
  conversation: 'kernel.web.conversations',
  media: 'kernel.web.space.media',
  audio: 'kernel.category.audio',
  document: 'kernel.category.document',
  link: 'kernel.web.space.link',
};

/** Le sélecteur de fichiers de l'appareil : il n'a plus de tuile à lui dans le panneau d'ajout (#23089). */
function BrowseFiles({ onJoin }: Pick<OwnPageProps, 'onJoin'>) {
  const text = useKernelText();
  return (
    <label data-own-browse className="btn-press flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-chip px-4 text-body font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2" style={{ ...CARD, ...INK, outlineColor: 'var(--accent)' }}>
      <Glyph name="file" size={18} />
      {text.say('kernel.web.space.browse')}
      <input
        type="file"
        multiple
        className="sr-only"
        onChange={(event) => {
          onJoin([...(event.currentTarget.files ?? [])], () => ({}));
          event.currentTarget.value = '';
        }}
      />
    </label>
  );
}

/** L'onglet Meeshy : mes Scènes, les médias de mes conversations, leurs liens, et les fichiers de l'appareil. */
function MeeshyPage({ links, message, canBrowse, canKeep, ...props }: OwnPageProps & Pick<OwnMediaPanelProps, 'links' | 'message' | 'canBrowse'> & { readonly canKeep: boolean }) {
  const text = useKernelText();
  const [hasScenes, setHasScenes] = useState(() => !mediaLibraryAvailability.isAbsent());
  const forgetScenes = useCallback(() => setHasScenes(false), []);
  const filters = servedSpaceFilters({ hasScenes, hasLinks: links !== null });
  const [chosen, setChosen] = useState<SpaceFilter>('scene');
  const filter = filters.find((id) => id === chosen) ?? filters[0] ?? 'conversation';
  const source = SPACE_SOURCES[filter];
  const chips = filters.map((id) => ({ id, title: text.say(FILTER_NAMES[id]), probe: { 'data-space-filter': id } as const }));
  return (
    <div className="grid content-start gap-3">
      <MeeshyChipRow chips={chips} selection={[filter]} label={text.say('kernel.web.space.filters')} surface="theme" onChange={(_, tapped) => setChosen(filters.find((id) => id === tapped) ?? filter)} />
      {canBrowse ? <BrowseFiles onJoin={props.onJoin} /> : null}
      {source.from === 'scenes' ? (
        <ScenesPage {...props} kinds={source.kinds} message={message} canKeep={canKeep} onAbsent={forgetScenes} />
      ) : source.from === 'conversations' ? (
        <ConversationMediaPage {...props} family={source.family} canKeep={canKeep} />
      ) : links !== null ? (
        <ConversationLinksPage links={links} client={props.deps.client} />
      ) : null}
    </div>
  );
}

/** Une passerelle sans Kernel ⇒ pas d'onglet ; la réponse peut arriver pendant que le panneau est ouvert. */
function useKernelOffered({ isOffered, prepare }: OwnKernel): boolean {
  const [offer, setOffer] = useState(isOffered);
  useEffect(() => {
    let isHere = true;
    void prepare().then(() => isHere && setOffer(isOffered()));
    return () => {
      isHere = false;
    };
  }, [isOffered, prepare]);
  return offer;
}

type Tab = 'meeshy' | 'kernel';
/** Deux noms de marque : les mêmes dans toutes les langues. */
const TABS: readonly { readonly id: Tab; readonly title: string; readonly marker: { readonly name: 'data-own-tab'; readonly value: string } }[] = [
  { id: 'meeshy', title: 'Meeshy', marker: { name: 'data-own-tab', value: 'meeshy' } },
  { id: 'kernel', title: 'Kernel', marker: { name: 'data-own-tab', value: 'kernel' } },
];

/** Ce que j'ai déjà dans Meeshy, sous la barre de saisie : le panneau reste ouvert pendant qu'on choisit. */
export default function OwnMediaPanel({ text, links, message, canBrowse, onBack, onClose, ...page }: OwnMediaPanelProps) {
  const { Page } = page.deps.kernel;
  const hasKernel = useKernelOffered(page.deps.kernel);
  const [chosen, setChosen] = useState<Tab>('meeshy');
  const shown = hasKernel ? chosen : 'meeshy';
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  useFocusWhenLost(body);
  const title = TABS.find((tab) => tab.id === shown)?.title;
  const named = hasKernel ? { role: 'tabpanel', id } : { role: 'group' };
  return (
    <KernelTextProvider value={text}>
      <section data-own-media data-composer-panel className="flex flex-col" style={{ maxHeight: 'min((100dvh - var(--keyboard-inset, 0px)) * 0.56, 520px)' }}>
        <div ref={body} tabIndex={-1} {...named} aria-label={title} data-own-body className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 ${QUIET_FOCUS}`}>
          {shown === 'kernel' ? (
            <Suspense fallback={null}>
              <Page
                {...page}
                onExit={() => setChosen('meeshy')}
                onOpenConversation={(place) => {
                  onClose();
                  page.deps.kernel.openConversation(place);
                }}
              />
            </Suspense>
          ) : (
            <MeeshyPage {...page} links={links} message={message} canBrowse={canBrowse} canKeep={hasKernel} />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 px-2 pb-2">
          <HeaderButton glyph={GLYPHS.caretLeft} mirrored label={text.say('kernel.setup.back')} onClick={onBack} data="own-media-back" />
          {hasKernel ? <MeeshySegmented label={text.say('kernel.web.space.tabs')} role="tabs" tone="theme" value={shown} onChange={setChosen} options={TABS.map((tab) => ({ ...tab, controls: id }))} className="flex-1" /> : null}
        </div>
      </section>
    </KernelTextProvider>
  );
}
