import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { kernelChatsDoor, type KernelChatsDoor, type KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import { exportedFile } from '@/lib/kernel/kernel-export';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { linkOf } from '@/lib/kernel/kernel-kept';
import { messageOf } from '@/lib/kernel/kernel-kept-message';
import type { KernelEntry } from '@/lib/kernel/kernel-library';
import { kernelLinkReader, type KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import { isGrid, isShelf, type KernelTab } from '@/lib/kernel/kernel-screen-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { PendingMark } from '@/lib/send/attachments';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { ActionButton } from '@/routes/link-page-parts';

import { BookmarkCell, useLiveLinks } from './kernel/kernel-bookmarks';
import { KernelFolderDoor } from './kernel/kernel-gate';
import { GridCell, KernelTabs, RowCell, shelfOf, ShelfProblem, Thumbnail, useFolderVisit, useKernelTab } from './kernel/kernel-home';
import { keptLine, KeptGroups } from './kernel/kernel-kept-list';
import { KernelKeptReader } from './kernel/kernel-kept-reader';
import { KernelLeftoverNotice } from './kernel/kernel-leftover-notice';
import { CARD, INK_2, problemText, QUIET_FOCUS, TAB_NAMES, useFocusWhenLost, useKernelText } from './kernel/kernel-parts';
import { NextPage, useKernelWindow } from './kernel/kernel-paging';
import { KernelThreshold, useKernelThreshold } from './kernel/kernel-threshold';
import { KernelVaultReveal } from './kernel/kernel-vault-door';

export type KernelPageProps = {
  readonly session: KernelSession;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly attached: readonly string[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (sourceKey: string) => void;
  /** Au-dessus de la ligne de saisie : les pièces choisies et leur pourcentage y paraissent ; sinon, sur place. */
  readonly zone?: HTMLElement | null;
  readonly linkReader?: KernelLinkReader;
  readonly chats?: KernelChatsDoor;
  /** Ouvre la conversation d'un message gardé, le Kernel déjà refermé (#26055). */
  readonly onOpenConversation: (place: KernelChatsPlace) => void;
  /** Quitter My Kernel : l'autre onglet. */
  readonly onExit: () => void;
};

/** La teinte de la conversation et la hauteur que le panneau laisse : le pavé s'y accorde. */
const HOST = { '--kernel-tint': 'var(--accent)', '--kernel-room': 'calc(min((100dvh - var(--keyboard-inset, 0px)) * 0.56, 520px) - 76px)' } as CSSProperties;

const keyOf = ({ id }: KernelEntry): string => `kernel:${id}`;

/**
 * L'onglet My Kernel du panneau d'ajout (#24421, décision 22) : même porte que l'écran, rien de visible avant le code. Monté,
 * il entre dans le coffre ; démonté — autre onglet, panneau replié, autre écran —, il en sort et tout se verrouille.
 */
export default function KernelPage(props: KernelPageProps) {
  const [vault, setVault] = useState<KernelVault | null>(null);
  const { session, onExit } = props;
  const exit = useRef(onExit);
  exit.current = onExit;
  useEffect(() => session.watchAccount(() => exit.current()), [session]);
  useEffect(() => {
    const entered = session.enter();
    setVault(entered.vault);
    return entered.exit;
  }, [session]);
  return vault === null ? null : <Entered {...props} vault={vault} />;
}

function Entered({ vault, session, names, sendPasswordLink, onExit, ...pick }: KernelPageProps & { readonly vault: KernelVault }) {
  const threshold = useKernelThreshold(vault);
  return (
    <div data-kernel-page style={HOST}>
      <KernelThreshold state={threshold} waiting={0} names={names} sendPasswordLink={sendPasswordLink} onLeave={onExit}>
        {() => <Pick vault={vault} session={session} {...pick} />}
      </KernelThreshold>
    </div>
  );
}

type Preparing = { readonly id: string; readonly fraction: number };

/** Déchiffre la sélection en mémoire, puis la joint d'un seul geste : tout, ou rien et on le dit. */
function useExport({ vault, onJoin }: Pick<KernelPageProps, 'onJoin'> & { readonly vault: KernelVault }) {
  const [preparing, setPreparing] = useState<Preparing | null>(null);
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => leaving.current.abort();
  }, []);
  const join = async (chosen: readonly KernelEntry[]): Promise<boolean> => {
    const { signal } = leaving.current;
    const sources = new Map<File, string>();
    setProblem(null);
    for (const entry of chosen) {
      setPreparing({ id: entry.id, fraction: 0 });
      const read = await vault.library.content(entry, (fraction) => !signal.aborted && setPreparing({ id: entry.id, fraction }), signal);
      if (signal.aborted) return false;
      if ('problem' in read) {
        setPreparing(null);
        setProblem(read.problem);
        return false;
      }
      sources.set(exportedFile(entry, read.blob), keyOf(entry));
    }
    setPreparing(null);
    onJoin([...sources.keys()], (file) => ({ sourceKey: sources.get(file) ?? '', memoryOnly: true }));
    return true;
  };
  const cancel = (): void => {
    leaving.current.abort();
    leaving.current = new AbortController();
    setPreparing(null);
    setProblem(null);
  };
  return { preparing, problem, join, cancel };
}

function Pick({ vault, session, attached, zone = null, linkReader = kernelLinkReader, chats = kernelChatsDoor, onJoin, onLeave, onOpenConversation }: Pick<KernelPageProps, 'session' | 'attached' | 'zone' | 'linkReader' | 'chats' | 'onJoin' | 'onLeave' | 'onOpenConversation'> & { readonly vault: KernelVault }) {
  const text = useKernelText();
  const root = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<readonly KernelEntry[]>([]);
  const [readId, setReadId] = useState<string | null>(null);
  const languages = useDisplayLanguages();
  const { library, readable } = useStore(vault.store);
  const { tab, tabs, setTab } = useKernelTab(library);
  const links = useLiveLinks(linkReader);
  const { preparing, problem, join, cancel } = useExport({ vault, onJoin });
  useFolderVisit(vault, tab);
  const closed = tab === 'RECENTS' || isShelf(tab) || readable.includes(tab) ? null : tab;
  const { entries, isListing, problem: unread, opened } = shelfOf(vault, library, tab);
  const read = entries.find(({ id }) => id === readId);
  const message = read === undefined ? null : messageOf(read);
  useFocusWhenLost(root, `${closed !== null}:${chosen.length === 0}:${message === null}`);

  const press = (entry: KernelEntry): void => {
    if (preparing !== null) return;
    if (attached.includes(keyOf(entry))) return onLeave(keyOf(entry));
    setChosen((list) => (list.some(({ id }) => id === entry.id) ? list.filter(({ id }) => id !== entry.id) : [...list, entry]));
  };
  const change = (next: KernelTab): void => {
    cancel();
    setChosen([]);
    setTab(next);
  };
  const send = async (): Promise<void> => {
    if (await join(chosen)) setChosen([]);
  };
  /** Le rang dans l'envoi : les pièces déjà jointes, puis celles qu'on choisit. */
  const rankOf = (entry: KernelEntry): number => [...attached, ...chosen.map(keyOf)].indexOf(keyOf(entry)) + 1;
  const { shown: windowed, more } = useKernelWindow(entries, tab);
  /** Un lien ou un message se lit ici ; il ne se joint pas, et ouvrir un lien quitterait la conversation. */
  const cellOf = (entry: KernelEntry): ReactNode => {
    const link = entry.kept === undefined ? null : linkOf(entry.kept);
    if (link !== null) return <BookmarkCell key={entry.id} entry={entry} link={link} links={links} rank={null} />;
    if (entry.kept !== undefined) return <RowCell key={entry.id} entry={entry} rank={null} onPress={() => setReadId(entry.id)} line={keptLine(text, entry, languages)} />;
    const Cell = isGrid(tab) ? GridCell : RowCell;
    return <Cell key={entry.id} entry={entry} rank={rankOf(entry)} onPress={() => press(entry)} />;
  };
  const openConversation = (place: KernelChatsPlace): void => {
    void vault.leave();
    onOpenConversation(place);
  };
  if (read !== undefined && message !== null) return <KernelKeptReader key={read.id} library={vault.library} entry={read} message={message} chats={chats} onOpenConversation={openConversation} onClose={() => setReadId(null)} />;
  return (
    <div ref={root} tabIndex={-1} role="group" aria-label={text.say('kernel.title')} data-kernel-pick className={`grid content-start gap-3 ${QUIET_FOCUS}`}>
      <KernelTabs tab={tab} tabs={tabs} onTab={change} />
      <KernelLeftoverNotice session={session} />
      {problem === null ? null : (
        <p role="alert" className="text-center text-caption" style={{ color: 'var(--color-error)' }}>
          {problemText(text, problem)}
        </p>
      )}
      {closed !== null ? (
        <KernelFolderDoor key={closed} vault={vault} category={closed} />
      ) : (
        <KernelVaultReveal part={opened} className="grid gap-3">
          {entries.length === 0 && unread !== null && !isListing ? (
            <ShelfProblem vault={vault} problem={unread} />
          ) : entries.length === 0 ? (
            <div role="status" className="grid justify-items-center py-10 text-center text-body" style={INK_2}>
              {isListing ? <MeeshyProgressRing label={text.say(TAB_NAMES[tab])} diameter={40} tint={{ solid: 'var(--accent)' }} /> : text.say('kernel.category.empty')}
            </div>
          ) : (
            <>
              <ShelfProblem vault={vault} problem={unread} />
              {tab === 'CONVERSATIONS' ? <KeptGroups entries={windowed} cellOf={cellOf} /> : <div className={isGrid(tab) ? 'grid grid-cols-4 gap-1.5 sm:grid-cols-6' : 'grid gap-2'}>{windowed.map(cellOf)}</div>}
              {more === null ? null : <NextPage key={windowed.length} isLoading={false} onReach={more} />}
            </>
          )}
        </KernelVaultReveal>
      )}
      {chosen.length === 0 ? null : <ExportBar zone={zone} chosen={chosen} preparing={preparing} onSend={() => void send()} />}
    </div>
  );
}

/** Une pièce du lot : sa vignette, et le pourcentage de sa préparation dès que le lot part. */
function Staged({ entry, fraction }: { readonly entry: KernelEntry; readonly fraction: number | null }) {
  const text = useKernelText();
  const percent = new Intl.NumberFormat(text.language, { style: 'percent' }).format(fraction ?? 0);
  return (
    <li data-kernel-staged={entry.id} className="kernel-thumb relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-field" style={{ ...CARD, ...INK_2 }}>
      <Thumbnail entry={entry} />
      <span className="sr-only">{entry.manifest.name}</span>
      {fraction === null ? null : (
        <span className="absolute inset-0 grid place-items-center text-chip font-bold tabular-nums" style={{ backgroundColor: 'var(--color-scrim)', color: 'var(--color-on-media)' }}>
          {percent}
        </span>
      )}
    </li>
  );
}

/** S7, une fois par lot : la copie sort du Kernel, et on sait qui pourra la lire avant de toucher « Joindre ». */
function ExportBar({ zone, chosen, preparing, onSend }: { readonly zone: HTMLElement | null; readonly chosen: readonly KernelEntry[]; readonly preparing: Preparing | null; readonly onSend: () => void }) {
  const text = useKernelText();
  const reading = chosen.findIndex(({ id }) => id === preparing?.id);
  const fractionOf = (index: number): number | null => (preparing === null ? null : index < reading ? 1 : index === reading ? preparing.fraction : 0);
  const staged = (
    <ul className="flex max-w-full gap-2 overflow-x-auto">
      {chosen.map((entry, index) => (
        <Staged key={entry.id} entry={entry} fraction={fractionOf(index)} />
      ))}
    </ul>
  );
  return (
    <div data-kernel-export className="sticky bottom-0 grid justify-items-center gap-2 rounded-card p-3 text-center" style={{ backgroundColor: 'var(--color-ios-surface)' }}>
      {zone === null ? staged : createPortal(<div className="px-3 py-2">{staged}</div>, zone)}
      <p className="text-caption" style={INK_2}>
        {`${text.say('kernel.export.warning')} ${text.say('kernel.web.exportReadable')}`}
      </p>
      <ActionButton onClick={onSend} disabled={preparing !== null} data={{ 'data-kernel-action': 'export' }}>
        {text.say('kernel.web.space.join', chosen.length)}
      </ActionButton>
    </div>
  );
}
