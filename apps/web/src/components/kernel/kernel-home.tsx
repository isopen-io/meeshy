import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyMedallion } from '@/components/kit/meeshy-medallion';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import type { KernelAddingQueue } from '@/lib/kernel/kernel-adding';
import type { KernelChatsDoor, KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { listingProblem, recentsOf, type KernelEntry, type KernelLibraryState } from '@/lib/kernel/kernel-library';
import { shownKernelName } from '@/lib/kernel/kernel-names';
import { linkOf, type KernelLinkTarget, type KernelShelf } from '@/lib/kernel/kernel-kept';
import { groupKept, messageOf } from '@/lib/kernel/kernel-kept-message';
import type { KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import { clockOf, isGrid, isShelf, keptOn, kernelTabs, placeOfEntry, readPart, type KernelTab } from '@/lib/kernel/kernel-screen-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { BookmarkCell, useLiveLinks } from './kernel-bookmarks';
import { KernelFolderDoor } from './kernel-gate';
import { keptLine, KeptGroups } from './kernel-kept-list';
import { KernelKeptReader } from './kernel-kept-reader';
import { KernelLeftoverNotice } from './kernel-leftover-notice';
import { CARD, CATEGORY_GLYPHS, DetailLine, FOCUS, INK, INK_2, LoadProblem, problemText, QUIET_FOCUS, rankSaid, SelectionMark, TAB_NAMES, TextButton, useFocusWhenLost, useKeepsMessages, useKernelText, useThumbnailUrl } from './kernel-parts';
import { NextPage, useKernelWindow } from './kernel-paging';
import { KernelVaultReveal } from './kernel-vault-door';
import { KernelViewer } from './kernel-viewer';

export function Thumbnail({ entry }: { readonly entry: KernelEntry }) {
  const url = useThumbnailUrl(entry.manifest.thumbnail);
  return url === null ? <GlyphSvg glyph={CATEGORY_GLYPHS[placeOfEntry(entry)]} size={26} /> : <img src={url} alt="" draggable={false} />;
}

type CellProps = { readonly entry: KernelEntry; /** Hors sélection : `null` ; non coché : 0 ; sinon son rang, qui est celui de l'envoi. */ readonly rank: number | null; readonly onPress: () => void; /** L'appui long, le clic droit ou la touche Menu ouvre la sélection en cochant l'élément. */ readonly onHold?: () => void };

const usePress = ({ onPress, onHold }: CellProps) => useHoldOrTap<HTMLButtonElement>({ onTap: onPress, onHold: onHold ?? null });

const facts = (entry: KernelEntry, language: string): string => {
  const { durationMs, plainSize, addedAtMs } = entry.manifest;
  const inMega = plainSize >= 1_000_000;
  const size = new Intl.NumberFormat(language, { style: 'unit', unit: inMega ? 'megabyte' : 'kilobyte', maximumFractionDigits: inMega ? 1 : 0 }).format(Math.max(plainSize / (inMega ? 1_000_000 : 1000), 1));
  const day = new Date(addedAtMs).toLocaleDateString(language, { dateStyle: 'medium' });
  return [durationMs === undefined ? null : clockOf(durationMs), size, day].filter((part) => part !== null).join(' · ');
};

export function GridCell(cell: CellProps) {
  const { entry, rank } = cell;
  const press = usePress(cell);
  const { durationMs } = entry.manifest;
  const text = useKernelText();
  const factsId = useId();
  const said = [durationMs === undefined ? null : clockOf(durationMs), rankSaid(text, rank)].filter((part) => part !== null);
  return (
    <button type="button" data-kernel-entry={entry.id} aria-label={shownKernelName(entry.manifest, text)} aria-describedby={said.length === 0 ? undefined : factsId} aria-pressed={rank === null ? undefined : rank > 0} {...press} className={`kernel-thumb btn-press relative grid aspect-square place-items-center overflow-hidden rounded-field ${FOCUS}`} style={{ ...CARD, ...INK_2, outlineColor: 'var(--color-ios-brand)' }}>
      <Thumbnail entry={entry} />
      {said.length === 0 ? null : (
        <span id={factsId} className="sr-only">
          {said.join(', ')}
        </span>
      )}
      {durationMs === undefined ? null : (
        <span aria-hidden="true" className="absolute end-1 bottom-1 rounded-chip px-1.5 text-chip tabular-nums" style={{ backgroundColor: 'var(--color-scrim)', color: 'var(--color-on-media)' }}>
          {clockOf(durationMs)}
        </span>
      )}
      {rank === null ? null : (
        <span className="absolute start-1 top-1 rounded-full" style={CARD}>
          <SelectionMark rank={rank} />
        </span>
      )}
    </button>
  );
}

export type RowLine = { readonly glyph: GlyphShape; readonly title: string; readonly detail: string; /** Les mots de quelqu'un, après `detail`. */ readonly excerpt?: string; /** Faux, toucher ne fait rien hors d'une sélection : la ligne n'est pas un bouton. */ readonly opens: boolean };

const fileLine = (text: KernelText, entry: KernelEntry): RowLine => ({ glyph: CATEGORY_GLYPHS[placeOfEntry(entry)], title: shownKernelName(entry.manifest, text), detail: facts(entry, text.language), opens: true });

export function RowCell({ entry, rank, onPress, onHold, line }: CellProps & { readonly line?: RowLine }) {
  const text = useKernelText();
  const { glyph, title, detail, excerpt, opens } = line ?? fileLine(text, entry);
  const isPressable = opens || rank !== null;
  const press = useHoldOrTap<HTMLElement>({ onTap: () => isPressable && onPress(), onHold: onHold ?? null });
  const Row = isPressable ? 'button' : 'div';
  return (
    <Row {...(isPressable ? { type: 'button' as const, 'aria-pressed': rank === null ? undefined : rank > 0 } : {})} data-kernel-entry={entry.id} {...press} className={`${isPressable ? 'btn-press-fade ' : ''}flex w-full items-center gap-3 rounded-card px-4 py-3 text-start ${FOCUS}`} style={{ ...CARD, minHeight: 60, outlineColor: 'var(--color-ios-brand)' }}>
      {rank === null ? (
        <span aria-hidden="true" style={{ color: opens ? 'var(--color-ios-brand)' : 'var(--color-ios-ink-2)' }}>
          <GlyphSvg glyph={glyph} size={22} />
        </span>
      ) : (
        <SelectionMark rank={rank} />
      )}
      <span className="grid min-w-0 flex-1">
        <span dir="auto" className="truncate text-body font-medium" style={INK}>
          {title}
        </span>
        <DetailLine facts={detail} excerpt={excerpt} />
        {rankSaid(text, rank) === null ? null : <span className="sr-only">{rankSaid(text, rank)}</span>}
      </span>
    </Row>
  );
}

/** Ce qui n'est pas encore rangé : en route, en attente d'un dossier, ou en échec et on le reprend. */
function AddingList({ adding }: { readonly adding: KernelAddingQueue }) {
  const text = useKernelText();
  const list = useStore(adding.store);
  if (list.length === 0) return null;
  return (
    <section aria-label={text.say('kernel.web.adding')} className="grid gap-2">
      {list.map(({ incoming, state }) => (
        <div key={incoming.clientItemId} data-kernel-adding={state.kind} className="flex flex-wrap items-center gap-x-3 rounded-card px-4 py-2" style={CARD}>
          {state.kind === 'sending' ? <MeeshyProgressRing progress={state.fraction} label={text.say('kernel.web.sending')} diameter={28} tint={{ solid: 'var(--color-ios-brand)' }} /> : null}
          <span className="grid min-w-0 flex-1 basis-48">
            <span dir="auto" className="truncate text-body" style={INK}>
              {incoming.name}
            </span>
            <span className="text-caption" role={state.kind === 'failed' ? 'alert' : undefined} style={state.kind === 'failed' ? { color: 'var(--color-error)' } : INK_2}>
              {state.kind === 'failed' ? problemText(text, state.problem) : text.say(state.kind === 'waiting' ? 'kernel.web.waiting' : 'kernel.web.sending')}
            </span>
          </span>
          {state.kind === 'sending' ? null : (
            <span className="ms-auto flex flex-wrap justify-end">
              {state.kind === 'failed' ? <TextButton onClick={() => adding.retry(incoming.clientItemId)}>{text.say('kernel.retry')}</TextButton> : null}
              <TextButton onClick={() => adding.discard(incoming.clientItemId)}>{text.say('kernel.web.discard')}</TextButton>
            </span>
          )}
        </div>
      ))}
    </section>
  );
}

/** La puce choisie ; celle que la passerelle ne sert plus rend l'écran à Récents. */
export function useKernelTab(initial: KernelTab = 'RECENTS') {
  const [chosen, setTab] = useState<KernelTab>(initial);
  const tabs = kernelTabs(useKeepsMessages());
  const tab = tabs.includes(chosen) ? chosen : 'RECENTS';
  useEffect(() => setTab(tab), [tab]);
  return { tab, tabs, setTab };
}

export function KernelTabs({ tab, tabs, onTab }: { readonly tab: KernelTab; readonly tabs: readonly KernelTab[]; readonly onTab: (tab: KernelTab) => void }) {
  const text = useKernelText();
  const chips = tabs.map((id) => ({ id, title: text.say(TAB_NAMES[id]), probe: { 'data-kernel-tab': id } as const }));
  return <MeeshyChipRow chips={chips} selection={[tab]} label={text.say('kernel.home.chips')} surface="theme" onChange={(_, tapped) => onTab(tabs.find((id) => id === tapped) ?? 'RECENTS')} />;
}

/** Entrer dans un dossier à code propre et en sortir : sa clé reste une minute, puis il se referme. */
export function useFolderVisit(vault: KernelVault, tab: KernelTab): void {
  const readable = useStore(vault.store, (state) => state.readable);
  useEffect(() => {
    void vault.library.loadReadable();
  }, [vault, readable, tab]);
  useEffect(() => {
    if (tab === 'RECENTS' || isShelf(tab)) return;
    vault.categoryEntered(tab);
    return () => vault.categoryLeft(tab);
  }, [vault, tab]);
}

type Shelf = { readonly entries: readonly KernelEntry[]; readonly isListing: boolean; readonly problem: KernelProblem | null; /** Où en est la porte du coffre : grande ouverte (1) dès qu'il y a quelque chose à montrer. */ readonly opened: number };

/** Ce qu'une puce montre : ses éléments, s'il en vient encore, et ce qui a empêché de tout lire. */
export function shelfOf(vault: KernelVault, library: KernelLibraryState, tab: KernelTab): Shelf {
  if (isShelf(tab)) {
    const problem = listingProblem(library, ['KEPT']);
    const { readable, status } = vault.store.getState();
    const isAwaited = readable.includes('KEPT') || (status?.kept?.itemCount ?? 0) > 0;
    const isListing = library.listing.includes('KEPT') || (isAwaited && library.entries.KEPT === undefined && problem === null);
    return { entries: groupKept(keptOn(library, tab)).flatMap(({ entries }) => entries), isListing, problem, opened: 1 };
  }
  const inherits = (folder: KernelFolder): boolean => folder === 'KEPT' || vault.mode(folder) === 'INHERITED';
  const problem = listingProblem(library, tab === 'RECENTS' ? (['IMAGE', 'VIDEO'] as const).filter(inherits) : [tab]);
  const read = readPart(library, tab === 'RECENTS' || inherits(tab) ? vault.store.getState().readable.filter(inherits) : [tab]);
  const entries = tab === 'RECENTS' ? recentsOf(library.entries, inherits) : library.entries[tab] ?? [];
  const isListing = tab === 'RECENTS' ? library.listing.length > 0 || read < 1 : library.listing.includes(tab) || (library.entries[tab] === undefined && problem === null);
  return { entries, isListing, problem, opened: entries.length === 0 && isListing ? read : 1 };
}

/** Au-dessus de ce qui a pu se lire : un dossier en panne n'est pas un dossier vide. */
export function ShelfProblem({ vault, problem }: { readonly vault: KernelVault; readonly problem: KernelProblem | null }) {
  const text = useKernelText();
  return problem === null ? null : <LoadProblem message={problemText(text, problem)} onRetry={() => void vault.library.loadReadable()} />;
}

/** Un message, une publication, une communauté se gardent d'ailleurs : la phrase est la marche à suivre. */
const SHELF_EMPTY: Readonly<Record<KernelShelf, KernelKey>> = { CONVERSATIONS: 'kernel.kept.empty', PUBLICATIONS: 'kernel.bookmark.empty', COMMUNITIES: 'kernel.bookmark.community.empty' };

/** Rien à montrer : encore en route, ou vide pour de bon. `onAdd` absent, on ne range pas de fichier d'ici. */
export function EmptyShelf({ tab, isListing, tint = 'var(--color-ios-brand)', onAdd }: { readonly tab: KernelTab; readonly isListing: boolean; readonly tint?: string; readonly onAdd?: () => void }) {
  const text = useKernelText();
  if (isListing) return <MeeshyProgressRing label={text.say(TAB_NAMES[tab])} diameter={40} tint={{ solid: tint }} />;
  return (
    <>
      {isShelf(tab) ? <MeeshyMedallion glyph={<GlyphSvg glyph={tab === 'CONVERSATIONS' ? KERNEL_GLYPHS.chatCircle : GLYPHS.linkSimple} />} size={52} /> : null}
      <p className="max-w-sm text-body" style={INK_2}>
        {text.say(isShelf(tab) ? SHELF_EMPTY[tab] : 'kernel.category.empty')}
      </p>
      {isShelf(tab) || onAdd === undefined ? null : <TextButton onClick={onAdd}>{text.say('kernel.web.add')}</TextButton>}
    </>
  );
}

/** Où montrer ce qu'on vient de choisir : Récents ne tient que des images et des vidéos. */
export type KernelLanding = { readonly tab: KernelTab };

/** Sous les puces, et la bascule du type de code dessous : ce qui reste au code d'un dossier. */
const BELOW_TABS = { '--kernel-room': 'calc(100dvh - 64px - 8rem - var(--safe-top) - var(--safe-bottom))' } as CSSProperties;

/** Retirer un lien ne touche pas ce qu'il désigne : la question le dit. */
function deleteQuestion(text: KernelText, gone: readonly KernelEntry[]): string {
  const kept = gone.length === 1 ? gone[0]?.kept : undefined;
  if (kept === undefined) return text.count('kernel.selection.deleteForever', gone.length);
  const link = linkOf(kept);
  if (link === null) return text.say('kernel.kept.delete.question');
  return text.say(link.kind === 'post' ? 'kernel.bookmark.delete.question' : 'kernel.bookmark.community.delete.question');
}

/** Ce qu'on a coché, dans l'ordre ; `null` hors sélection. */
function useSelection() {
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const toggle = ({ id }: KernelEntry): void => setSelection((all) => (all === null ? null : new Set(all.has(id) ? [...all].filter((one) => one !== id) : [...all, id])));
  const hold = ({ id }: KernelEntry): void => setSelection((all) => new Set([...(all ?? []), id]));
  const rankOf = ({ id }: KernelEntry): number | null => (selection === null ? null : [...selection].indexOf(id) + 1);
  return { selection, toggle, hold, rankOf, start: () => setSelection(new Set()), clear: () => setSelection(null) };
}

function SelectionBar({ selection, onStart, onDelete, onCancel }: { readonly selection: ReadonlySet<string> | null; readonly onStart: () => void; readonly onDelete: () => void; readonly onCancel: () => void }) {
  const text = useKernelText();
  return (
    <div className="flex min-h-11 items-center justify-end gap-2">
      {selection === null ? (
        <TextButton data="select" onClick={onStart}>
          {text.say('kernel.selection.select')}
        </TextButton>
      ) : (
        <>
          <span className="me-auto text-body" style={INK} aria-live="polite">
            {text.count('kernel.selection.count', selection.size)}
          </span>
          <TextButton danger data="delete-selected" disabled={selection.size === 0} onClick={onDelete}>
            {text.say('kernel.delete')}
          </TextButton>
          <TextButton onClick={onCancel}>{text.say('kernel.selection.cancel')}</TextButton>
        </>
      )}
    </div>
  );
}

/** La question avant de retirer, puis le retrait un à un, arrêté au premier refus. */
function useDeletion(vault: KernelVault, { onProblem, onStart, onDone }: { readonly onProblem: (problem: string) => void; readonly onStart: () => void; readonly onDone: () => void }) {
  const text = useKernelText();
  const [gone, setGone] = useState<readonly KernelEntry[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const erase = async (entries: readonly KernelEntry[]): Promise<void> => {
    setIsDeleting(true);
    onStart();
    for (const entry of entries) {
      const problem = await vault.library.remove(entry);
      if (problem === null) continue;
      onProblem(problemText(text, problem));
      break;
    }
    setIsDeleting(false);
    setGone(null);
    onDone();
  };
  const question =
    gone === null ? null : (
      <ConfirmDialog name="kernel-delete" title={deleteQuestion(text, gone)} cancelLabel={text.say('kernel.selection.cancel')} confirmLabel={text.say('kernel.delete')} tone="destructive" busy={isDeleting} onConfirm={() => void erase(gone)} onCancel={() => setGone(null)} />
    );
  return { ask: setGone, question };
}

export type KernelHomeProps = {
  readonly vault: KernelVault;
  readonly session: KernelSession;
  readonly landing: KernelLanding | null;
  readonly linkReader: KernelLinkReader;
  readonly chats: KernelChatsDoor;
  readonly onAdd: () => void;
  readonly onProblem: (problem: string) => void;
  readonly onViewing: (isViewing: boolean) => void;
  readonly onOpenLink: (link: KernelLinkTarget) => void;
  readonly onOpenConversation: (place: KernelChatsPlace) => void;
};

export function KernelHome({ vault, session, landing, linkReader, chats, onAdd, onProblem, onViewing, onOpenLink, onOpenConversation }: KernelHomeProps) {
  const text = useKernelText();
  const root = useRef<HTMLDivElement>(null);
  const { selection, rankOf, toggle, hold, start, clear } = useSelection();
  const [shownId, setShownId] = useState<string | null>(null);
  const { library, readable } = useStore(vault.store);
  const { tab, tabs, setTab } = useKernelTab(landing?.tab);
  const links = useLiveLinks(linkReader);
  const languages = useDisplayLanguages();
  const close = useCallback(() => setShownId(null), []);
  const { ask, question } = useDeletion(vault, { onProblem, onStart: close, onDone: clear });
  useFolderVisit(vault, tab);

  const closed = tab === 'RECENTS' || isShelf(tab) || readable.includes(tab) ? null : tab;
  const { entries, isListing, problem, opened } = shelfOf(vault, library, tab);
  const shown = entries.find(({ id }) => id === shownId);
  const change = (next: KernelTab): void => {
    clear();
    setTab(next);
  };
  useEffect(() => {
    if (landing !== null) change(landing.tab);
  }, [landing]);
  const isViewing = shown !== undefined;
  useFocusWhenLost(root, `${closed !== null}:${isViewing}`);
  useEffect(() => {
    onViewing(isViewing);
    return () => onViewing(false);
  }, [isViewing, onViewing]);

  const { shown: windowed, more } = useKernelWindow(entries, tab);
  const cellOf = (entry: KernelEntry): ReactNode => {
    const link = entry.kept === undefined ? null : linkOf(entry.kept);
    const cell = { entry, rank: rankOf(entry), onPress: () => (selection === null ? setShownId(entry.id) : toggle(entry)), onHold: () => hold(entry) };
    if (link !== null) return <BookmarkCell key={entry.id} {...cell} link={link} links={links} onPress={() => toggle(entry)} onOpen={() => onOpenLink(link)} />;
    if (entry.kept !== undefined) return <RowCell key={entry.id} {...cell} line={keptLine(text, entry, languages)} />;
    return isGrid(tab) ? <GridCell key={entry.id} {...cell} /> : <RowCell key={entry.id} {...cell} />;
  };

  if (shown !== undefined) {
    const viewing = { library: vault.library, entry: shown, onDelete: () => ask([shown]), onClose: close };
    const message = messageOf(shown);
    return (
      <>
        {message === null ? <KernelViewer key={shown.id} {...viewing} /> : <KernelKeptReader key={shown.id} {...viewing} message={message} chats={chats} onOpenConversation={onOpenConversation} />}
        {question}
      </>
    );
  }

  return (
    <div ref={root} tabIndex={-1} role="group" aria-label={text.say('kernel.title')} className={`mx-auto grid w-full max-w-5xl gap-4 py-2 ${QUIET_FOCUS}`} style={BELOW_TABS} data-kernel-home={tab}>
      <KernelTabs tab={tab} tabs={tabs} onTab={change} />
      <KernelLeftoverNotice session={session} />
      <AddingList adding={session.adding} />
      {closed !== null ? (
        <KernelFolderDoor key={closed} vault={vault} category={closed} />
      ) : (
        <KernelVaultReveal part={opened} className="grid gap-4">
          {entries.length === 0 && problem !== null && !isListing ? (
            <ShelfProblem vault={vault} problem={problem} />
          ) : entries.length === 0 ? (
            <div className="grid justify-items-center gap-4 py-16 text-center" role="status">
              <EmptyShelf tab={tab} isListing={isListing} onAdd={onAdd} />
            </div>
          ) : (
            <>
              <ShelfProblem vault={vault} problem={problem} />
              <SelectionBar selection={selection} onStart={start} onDelete={() => ask(entries.filter(({ id }) => selection?.has(id)))} onCancel={clear} />
              {tab === 'CONVERSATIONS' ? <KeptGroups entries={windowed} cellOf={cellOf} /> : <div className={isGrid(tab) ? 'grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6' : 'grid gap-2'}>{windowed.map(cellOf)}</div>}
              {more === null ? null : <NextPage key={windowed.length} isLoading={false} onReach={more} />}
            </>
          )}
        </KernelVaultReveal>
      )}
      {question}
    </div>
  );
}
