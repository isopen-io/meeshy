import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { GlyphSvg } from '@/components/glyph';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelText } from '@/lib/i18n-kernel';
import type { KernelAddingQueue } from '@/lib/kernel/kernel-adding';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { listingProblem, recentsOf, type KernelEntry, type KernelLibraryState } from '@/lib/kernel/kernel-library';
import { linkOf, type KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import { clockOf, isGrid, isShelf, keptOn, kernelTabs, placeOfEntry, readPart, type KernelTab } from '@/lib/kernel/kernel-screen-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { useHoldOrTap } from '@/lib/view/use-hold-or-tap';

import { BookmarkCell, useLiveLinks } from './kernel-bookmarks';
import { KernelFolderDoor } from './kernel-gate';
import { KernelLeftoverNotice } from './kernel-leftover-notice';
import { CARD, CATEGORY_GLYPHS, FOCUS, INK, INK_2, LoadProblem, problemText, QUIET_FOCUS, rankSaid, SelectionMark, TAB_NAMES, TextButton, useFocusWhenLost, useKernelText, useThumbnailUrl } from './kernel-parts';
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
  const { name, durationMs } = entry.manifest;
  const text = useKernelText();
  const factsId = useId();
  const said = [durationMs === undefined ? null : clockOf(durationMs), rankSaid(text, rank)].filter((part) => part !== null);
  return (
    <button type="button" data-kernel-entry={entry.id} aria-label={name} aria-describedby={said.length === 0 ? undefined : factsId} aria-pressed={rank === null ? undefined : rank > 0} {...press} className={`kernel-thumb btn-press relative grid aspect-square place-items-center overflow-hidden rounded-field ${FOCUS}`} style={{ ...CARD, ...INK_2, outlineColor: 'var(--color-ios-brand)' }}>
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

export function RowCell(cell: CellProps) {
  const { entry, rank } = cell;
  const press = usePress(cell);
  const text = useKernelText();
  return (
    <button type="button" data-kernel-entry={entry.id} aria-pressed={rank === null ? undefined : rank > 0} {...press} className={`btn-press-fade flex w-full items-center gap-3 rounded-card px-4 py-3 text-start ${FOCUS}`} style={{ ...CARD, minHeight: 60, outlineColor: 'var(--color-ios-brand)' }}>
      {rank === null ? (
        <span aria-hidden="true" style={{ color: 'var(--color-ios-brand)' }}>
          <GlyphSvg glyph={CATEGORY_GLYPHS[placeOfEntry(entry)]} size={22} />
        </span>
      ) : (
        <SelectionMark rank={rank} />
      )}
      <span className="grid min-w-0 flex-1">
        <span dir="auto" className="truncate text-body font-medium" style={INK}>
          {entry.manifest.name}
        </span>
        <span className="text-caption" style={INK_2}>
          {facts(entry, text.language)}
        </span>
        {rankSaid(text, rank) === null ? null : <span className="sr-only">{rankSaid(text, rank)}</span>}
      </span>
    </button>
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
        <div key={incoming.clientItemId} data-kernel-adding={state.kind} className="flex items-center gap-3 rounded-card px-4 py-2" style={CARD}>
          {state.kind === 'sending' ? <MeeshyProgressRing progress={state.fraction} label={text.say('kernel.web.sending')} diameter={28} tint={{ solid: 'var(--color-ios-brand)' }} /> : null}
          <span className="grid min-w-0 flex-1">
            <span dir="auto" className="truncate text-body" style={INK}>
              {incoming.name}
            </span>
            <span className="text-caption" role={state.kind === 'failed' ? 'alert' : undefined} style={state.kind === 'failed' ? { color: 'var(--color-error)' } : INK_2}>
              {state.kind === 'failed' ? problemText(text, state.problem) : text.say(state.kind === 'waiting' ? 'kernel.web.waiting' : 'kernel.web.sending')}
            </span>
          </span>
          {state.kind === 'failed' ? <TextButton onClick={() => adding.retry(incoming.clientItemId)}>{text.say('kernel.retry')}</TextButton> : null}
          {state.kind === 'sending' ? null : <TextButton onClick={() => adding.discard(incoming.clientItemId)}>{text.say('kernel.web.discard')}</TextButton>}
        </div>
      ))}
    </section>
  );
}

/** La puce choisie ; un étage vidé perd la sienne, et l'écran revient à Récents. */
export function useKernelTab(library: KernelLibraryState, initial: KernelTab = 'RECENTS') {
  const [chosen, setTab] = useState<KernelTab>(initial);
  const tabs = kernelTabs(library);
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
  if (isShelf(tab)) return { entries: keptOn(library, tab), isListing: false, problem: listingProblem(library, ['KEPT']), opened: 1 };
  const inherits = (folder: KernelFolder): boolean => folder === 'KEPT' || vault.mode(folder) === 'INHERITED';
  // Un étage qui n'a pas pu se lire n'a pas de puce : Récents le dit.
  const problem = listingProblem(library, tab === 'RECENTS' ? (['IMAGE', 'VIDEO', 'KEPT'] as const).filter(inherits) : [tab]);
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

/** Rien à montrer : encore en route, ou vide pour de bon. */
function EmptyShelf({ tab, isListing, onAdd }: { readonly tab: KernelTab; readonly isListing: boolean; readonly onAdd: () => void }) {
  const text = useKernelText();
  return (
    <div className="grid justify-items-center gap-4 py-16 text-center" role="status">
      {isListing ? (
        <MeeshyProgressRing label={text.say(TAB_NAMES[tab])} diameter={40} tint={{ solid: 'var(--color-ios-brand)' }} />
      ) : (
        <>
          <p className="text-body" style={INK_2}>
            {text.say('kernel.category.empty')}
          </p>
          <TextButton onClick={onAdd}>{text.say('kernel.web.add')}</TextButton>
        </>
      )}
    </div>
  );
}

/** Où montrer ce qu'on vient de choisir : Récents ne tient que des images et des vidéos. */
export type KernelLanding = { readonly tab: KernelTab };

/** Sous les puces, et la bascule du type de code dessous : ce qui reste au code d'un dossier. */
const BELOW_TABS = { '--kernel-room': 'calc(100dvh - 64px - 8rem - var(--safe-top) - var(--safe-bottom))' } as CSSProperties;

/** Retirer un lien ne touche pas ce qu'il désigne : la question le dit. */
function deleteQuestion(text: KernelText, gone: readonly KernelEntry[]): string {
  const link = gone.length === 1 && gone[0]?.kept !== undefined ? linkOf(gone[0].kept) : null;
  if (link === null) return text.count('kernel.selection.deleteForever', gone.length);
  return text.say(link.kind === 'post' ? 'kernel.bookmark.delete.question' : 'kernel.bookmark.community.delete.question');
}

export type KernelHomeProps = {
  readonly vault: KernelVault;
  readonly session: KernelSession;
  readonly landing: KernelLanding | null;
  readonly linkReader: KernelLinkReader;
  readonly onAdd: () => void;
  readonly onProblem: (problem: string) => void;
  readonly onViewing: (isViewing: boolean) => void;
  readonly onOpenLink: (link: KernelLinkTarget) => void;
};

export function KernelHome({ vault, session, landing, linkReader, onAdd, onProblem, onViewing, onOpenLink }: KernelHomeProps) {
  const text = useKernelText();
  const root = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<readonly KernelEntry[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const { library, readable } = useStore(vault.store);
  const { tab, tabs, setTab } = useKernelTab(library, landing?.tab);
  const links = useLiveLinks(linkReader);
  useFolderVisit(vault, tab);

  const closed = tab === 'RECENTS' || isShelf(tab) || readable.includes(tab) ? null : tab;
  const { entries, isListing, problem, opened } = shelfOf(vault, library, tab);
  const shown = entries.find(({ id }) => id === shownId);

  const close = useCallback(() => setShownId(null), []);
  const change = (next: KernelTab): void => {
    setSelection(null);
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
  const press = (entry: KernelEntry): void => {
    if (selection === null) return setShownId(entry.id);
    toggle(entry);
  };
  const toggle = (entry: KernelEntry): void => {
    if (selection !== null) setSelection(new Set(selection.has(entry.id) ? [...selection].filter((id) => id !== entry.id) : [...selection, entry.id]));
  };
  const erase = async (gone: readonly KernelEntry[]): Promise<void> => {
    setIsDeleting(true);
    setShownId(null);
    for (const entry of gone) {
      const problem = await vault.library.remove(entry);
      if (problem === null) continue;
      onProblem(problemText(text, problem));
      break;
    }
    setIsDeleting(false);
    setDeleting(null);
    setSelection(null);
  };

  const hold = (entry: KernelEntry): void => setSelection(new Set([...(selection ?? []), entry.id]));
  const { shown: windowed, more } = useKernelWindow(entries, tab);
  const cells = windowed.map((entry) => {
    const link = entry.kept === undefined ? null : linkOf(entry.kept);
    const cell = { entry, rank: selection === null ? null : [...selection].indexOf(entry.id) + 1, onPress: () => press(entry), onHold: () => hold(entry) };
    if (link !== null) return <BookmarkCell key={entry.id} {...cell} link={link} links={links} onPress={() => toggle(entry)} onOpen={() => onOpenLink(link)} />;
    return isGrid(tab) ? <GridCell key={entry.id} {...cell} /> : <RowCell key={entry.id} {...cell} />;
  });

  const confirmation =
    deleting === null ? null : (
      <ConfirmDialog name="kernel-delete" title={deleteQuestion(text, deleting)} cancelLabel={text.say('kernel.selection.cancel')} confirmLabel={text.say('kernel.delete')} tone="destructive" busy={isDeleting} onConfirm={() => void erase(deleting)} onCancel={() => setDeleting(null)} />
    );
  if (shown !== undefined) {
    return (
      <>
        <KernelViewer key={shown.id} library={vault.library} entry={shown} onDelete={() => setDeleting([shown])} onClose={close} />
        {confirmation}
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
            <EmptyShelf tab={tab} isListing={isListing} onAdd={onAdd} />
          ) : (
            <>
              <ShelfProblem vault={vault} problem={problem} />
              <div className="flex min-h-11 items-center justify-end gap-2">
                {selection === null ? (
                  <TextButton data="select" onClick={() => setSelection(new Set())}>
                    {text.say('kernel.selection.select')}
                  </TextButton>
                ) : (
                  <>
                    <span className="me-auto text-body" style={INK} aria-live="polite">
                      {text.count('kernel.selection.count', selection.size)}
                    </span>
                    <TextButton danger data="delete-selected" disabled={selection.size === 0} onClick={() => setDeleting(entries.filter(({ id }) => selection.has(id)))}>
                      {text.say('kernel.delete')}
                    </TextButton>
                    <TextButton onClick={() => setSelection(null)}>{text.say('kernel.selection.cancel')}</TextButton>
                  </>
                )}
              </div>
              <div className={isGrid(tab) ? 'grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6' : 'grid gap-2'}>{cells}</div>
              {more === null ? null : <NextPage key={windowed.length} isLoading={false} onReach={more} />}
            </>
          )}
        </KernelVaultReveal>
      )}
      {confirmation}
    </div>
  );
}
