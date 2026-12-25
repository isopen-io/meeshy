import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { exportedFile } from '@/lib/kernel/kernel-export';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { recentsOf, type KernelEntry } from '@/lib/kernel/kernel-library';
import { isGrid, type KernelTab } from '@/lib/kernel/kernel-screen-laws';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import type { PendingMark } from '@/lib/send/attachments';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelFolderDoor } from './kernel/kernel-gate';
import { GridCell, KernelTabs, RowCell, useFolderVisit } from './kernel/kernel-home';
import { INK_2, problemText, TAB_NAMES, useKernelText } from './kernel/kernel-parts';
import { KernelThreshold, useKernelThreshold } from './kernel/kernel-threshold';

export type KernelPageProps = {
  readonly session: KernelSession;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly attached: readonly string[];
  readonly onJoin: (files: readonly File[], markOf: (file: File) => PendingMark) => void;
  readonly onLeave: (sourceKey: string) => void;
  /** Quitter My Kernel : l'autre onglet. */
  readonly onExit: () => void;
};

/** La teinte de la conversation et la hauteur que le panneau laisse : le pavé s'y accorde. */
const HOST = { '--kernel-tint': 'var(--accent)', '--kernel-room': 'calc(min(56dvh, 520px) - 64px)' } as CSSProperties;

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

function Entered({ vault, names, sendPasswordLink, onExit, ...pick }: KernelPageProps & { readonly vault: KernelVault }) {
  const threshold = useKernelThreshold(vault);
  return (
    <div data-kernel-page style={HOST}>
      <KernelThreshold state={threshold} waiting={0} names={names} sendPasswordLink={sendPasswordLink} onLeave={onExit}>
        {() => <Pick vault={vault} {...pick} />}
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
    const life = (leaving.current = new AbortController());
    return () => life.abort();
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
  return { preparing, problem, join };
}

function Pick({ vault, attached, onJoin, onLeave }: Pick<KernelPageProps, 'attached' | 'onJoin' | 'onLeave'> & { readonly vault: KernelVault }) {
  const text = useKernelText();
  const [tab, setTab] = useState<KernelTab>('RECENTS');
  const [chosen, setChosen] = useState<readonly KernelEntry[]>([]);
  const { library, readable } = useStore(vault.store);
  const { preparing, problem, join } = useExport({ vault, onJoin });
  useFolderVisit(vault, tab);
  const isClosed = tab !== 'RECENTS' && !readable.includes(tab);
  const entries = tab === 'RECENTS' ? recentsOf(library.entries, (category) => vault.mode(category) === 'INHERITED') : (library.entries[tab] ?? []);
  const isListing = tab === 'RECENTS' ? library.listing.length > 0 : library.entries[tab] === undefined || library.listing.includes(tab);

  const press = (entry: KernelEntry): void => {
    if (preparing !== null) return;
    if (attached.includes(keyOf(entry))) return onLeave(keyOf(entry));
    setChosen((list) => (list.some(({ id }) => id === entry.id) ? list.filter(({ id }) => id !== entry.id) : [...list, entry]));
  };
  const change = (next: KernelTab): void => {
    setChosen([]);
    setTab(next);
  };
  const send = async (): Promise<void> => {
    if (await join(chosen)) setChosen([]);
  };
  const Cell = isGrid(tab) ? GridCell : RowCell;
  return (
    <div className="grid content-start gap-3">
      <KernelTabs tab={tab} onTab={change} />
      {problem === null ? null : (
        <p role="alert" className="text-center text-caption" style={{ color: 'var(--color-error)' }}>
          {problemText(text, problem)}
        </p>
      )}
      {isClosed ? (
        <KernelFolderDoor key={tab} vault={vault} category={tab} onCancel={() => change('RECENTS')} />
      ) : entries.length === 0 ? (
        <div role="status" className="grid justify-items-center py-10 text-center text-body" style={INK_2}>
          {isListing ? <MeeshyProgressRing label={text.say(TAB_NAMES[tab])} diameter={40} tint={{ solid: 'var(--accent)' }} /> : text.say('kernel.category.empty')}
        </div>
      ) : (
        <div className={isGrid(tab) ? 'grid grid-cols-4 gap-1.5 sm:grid-cols-6' : 'grid gap-2'}>
          {entries.map((entry) => (
            <Cell key={entry.id} entry={entry} selected={attached.includes(keyOf(entry)) || chosen.some(({ id }) => id === entry.id)} onPress={() => press(entry)} />
          ))}
        </div>
      )}
      {chosen.length === 0 ? null : <ExportBar count={chosen.length} fraction={preparing === null ? null : (chosen.findIndex(({ id }) => id === preparing.id) + preparing.fraction) / chosen.length} onSend={() => void send()} />}
    </div>
  );
}

/** S7, une fois par lot : la copie sort du Kernel, et on sait qui pourra la lire avant de toucher « Joindre ». */
function ExportBar({ count, fraction, onSend }: { readonly count: number; readonly fraction: number | null; readonly onSend: () => void }) {
  const text = useKernelText();
  const label = text.say('kernel.web.space.join', count);
  return (
    <div data-kernel-export className="sticky bottom-0 grid justify-items-center gap-2 rounded-card p-3 text-center" style={{ backgroundColor: 'var(--color-ios-surface)' }}>
      <p className="text-caption" style={INK_2}>
        {`${text.say('kernel.export.warning')} ${text.say('kernel.web.exportReadable')}`}
      </p>
      {fraction === null ? (
        <ActionButton onClick={onSend} data={{ 'data-kernel-action': 'export' }}>
          {label}
        </ActionButton>
      ) : (
        <MeeshyProgressRing progress={fraction} label={label} diameter={44} tint={{ solid: 'var(--accent)' }} />
      )}
    </div>
  );
}
