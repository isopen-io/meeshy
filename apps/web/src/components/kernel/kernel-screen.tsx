import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelText } from '@/lib/i18n-kernel';
import { deviceFile } from '@/lib/kernel/device-file';
import type { KernelAddingEnd } from '@/lib/kernel/kernel-adding';
import { kernelChatsDoor, type KernelChatsDoor, type KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import { kernelCategoryOf, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import { kernelLinkReader, type KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import { freeKernelName } from '@/lib/kernel/kernel-names';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import { canGoBack } from '@/lib/kernel/kernel-setup-flow';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { showFeedbackPill } from '@/lib/view/feedback-pill';

import { KernelUnreadableDeposits } from './kernel-deposit-parts';
import { KernelHome, type KernelLanding } from './kernel-home';
import { HeaderButton, INK, KernelTextProvider, keptPhrase, problemText } from './kernel-parts';
import { KernelSettings, type SettingsPage } from './kernel-settings';
import { showKernel, whenKernelShown } from './kernel-shown';
import { KernelThreshold, useKernelThreshold } from './kernel-threshold';
import { useKernelReading } from './use-kernel-reading';

export type KernelScreenProps = {
  readonly session: KernelSession;
  /** Le compte affiché : un autre démonte tout l'écran, son coffre avec lui. */
  readonly account: string | null;
  readonly text: KernelText;
  /** Le nom et l'identifiant du compte : un code qui les contient est refusé, ici même. */
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onLeave: () => void;
  /** Ouvre ce qu'un lien gardé désigne : l'écran part, le Kernel se referme avec lui. */
  readonly onOpenLink: (link: KernelLinkTarget) => void;
  /** Ouvre la conversation d'un message gardé, le Kernel déjà refermé (#26055). */
  readonly onOpenConversation: (place: KernelChatsPlace) => void;
  readonly linkReader?: KernelLinkReader;
  readonly chats?: KernelChatsDoor;
  readonly readFile?: (file: File, text: KernelText) => Promise<KernelIncoming>;
};

/** Ce que l'en-tête laisse au code. */
const ROOM = { '--kernel-room': 'calc(100dvh - 64px - var(--safe-top) - var(--safe-bottom))' } as CSSProperties;

export const KernelScreen = (props: KernelScreenProps) => <AccountKernel key={props.account} {...props} />;

/** L'écran entre, le coffre s'éveille ; il part, tout est effacé et la session serveur révoquée. */
function AccountKernel(props: KernelScreenProps) {
  const [vault, setVault] = useState<KernelVault | null>(null);
  const { session } = props;
  useEffect(() => {
    const entered = session.enter();
    setVault(entered.vault);
    return entered.exit;
  }, [session]);
  return <KernelTextProvider value={props.text}>{vault === null ? null : <KernelRoom {...props} vault={vault} />}</KernelTextProvider>;
}

function KernelRoom({ session, text, names, sendPasswordLink, onLeave, onOpenLink, onOpenConversation, linkReader = kernelLinkReader, chats = kernelChatsDoor, readFile = deviceFile, vault }: KernelScreenProps & { readonly vault: KernelVault }) {
  const threshold = useKernelThreshold(vault);
  const { phase, setup, dispatch, aside, setAside, isCreating, isOpen } = threshold;
  const waiting = useStore(session.adding.store, (list) => list.length);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [landing, setLanding] = useState<KernelLanding | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isViewing, setIsViewing] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLElement>(null);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  useEffect(() => showKernel(session, text), [session, text]);

  const { reading, read } = useKernelReading(readFile, text, isHere);

  const view = isCreating ? `setup-${setup.step}` : `${phase.kind}-${aside ?? (settingsPage === null ? '' : 'settings')}`;
  // Le coffre refermé emporte ce qui était posé dessus : rien d'un écran ouvert ne reparaît au code suivant.
  useEffect(() => {
    if (phase.kind === 'open') return;
    setSettingsPage(null);
    setNotice(null);
  }, [phase.kind]);
  useEffect(() => main.current?.scrollTo?.(0, 0), [view]);

  const add = async (files: readonly File[]): Promise<void> => {
    const last = files.at(-1);
    if (last === undefined) return;
    const category = kernelCategoryOf(last.type);
    setLanding({ tab: category === 'DOCUMENT' || category === 'AUDIO' ? category : 'RECENTS' });
    setNotice(null);
    const owner = session.account();
    const lot = Symbol('lot');
    let taken: readonly string[] = [];
    const given = new Map<File, KernelIncoming>();
    const give = (file: File, incoming: KernelIncoming): void => {
      session.adding.add([incoming], owner, lot);
      given.set(file, incoming);
    };
    // Un élément neuf paraît dans son dossier ; un fichier déjà là n'y change rien, il faut donc le dire.
    const ended = (end: KernelAddingEnd) => [...given].filter(([, incoming]) => session.adding.endOf(incoming) === end);
    let givingBack: Promise<void> = Promise.resolve();
    /** Quitté depuis, le Kernel a pu perdre ce qu'on y a trouvé : on ne le dit plus, et il retourne dans la file, écran quitté ou non. */
    const giveBack = (): void => {
      if (vault.store.getState().phase.kind === 'open') return;
      ended('already').forEach(([file, { name }]) => {
        given.delete(file);
        givingBack = givingBack.then(async () => give(file, { ...(await readFile(file, text)), name }));
      });
    };
    /** Dit ce qui était déjà là, et ne suit plus que ce qui est encore dans la file. */
    const sayEnded = (shown: KernelText): void => {
      const already = ended('already').length;
      const kept = ended('kept').map(([, { category }]) => category);
      const waiting = new Set(session.adding.store.getState().map(({ incoming }) => incoming));
      [...given].filter(([, incoming]) => !waiting.has(incoming)).forEach(([file]) => given.delete(file));
      if (already > 0) showFeedbackPill({ id: `kernel-add:${crypto.randomUUID()}`, kind: 'success', message: keptPhrase(shown, kept, already) });
    };
    const stopWatching = vault.store.subscribe(giveBack);
    try {
      await read(files, (file, one) => {
        if (!isHere.current) return one?.release();
        if (one === null) return setNotice(problemText(text, 'generic'));
        const incoming = { ...one, name: freeKernelName(one.name, taken) };
        taken = [...taken, incoming.name];
        give(file, incoming);
      });
      for (;;) {
        for (let settled: Promise<void> | null = null; settled !== givingBack; giveBack()) {
          settled = givingBack;
          await settled;
          await session.adding.over([...given.values()]);
        }
        const before = givingBack;
        if (session.account() !== owner) return;
        const shown = await whenKernelShown(session);
        // Le coffre refermé entre-temps, compte changé compris, a rendu à la file ce qu'on y avait trouvé.
        if (before !== givingBack) continue;
        sayEnded(shown);
        // Ce qui reste a échoué : repris, il se cherche de nouveau, et se dit à son tour, sur l'écran qu'on regarde alors.
        if (given.size === 0) return;
        await session.adding.resumed([...given.values()]);
      }
    } finally {
      stopWatching();
    }
  };

  const openConversation = (place: KernelChatsPlace): void => {
    void vault.leave();
    onOpenConversation(place);
  };
  const back = (): void => {
    if (isCreating && canGoBack(setup)) return dispatch({ type: 'back' });
    if (settingsPage !== null && settingsPage.kind !== 'home') return setSettingsPage({ kind: 'home' });
    if (settingsPage !== null) return setSettingsPage(null);
    if (aside !== null) return setAside(null);
    onLeave();
  };
  const title = isCreating ? text.say('kernel.setup.title') : settingsPage !== null && isOpen ? text.say('kernel.settings') : text.say('kernel.title');
  const isHome = isOpen && settingsPage === null;

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-kernel-phase={phase.kind}>
      {isViewing ? null : (
        <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: 64 }}>
          <HeaderButton glyph={GLYPHS.caretLeft} mirrored label={text.say('kernel.setup.back')} onClick={back} data="back" />
          <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={INK}>
            {title}
          </h1>
          {isHome ? (
            <>
              <HeaderButton glyph={GLYPHS.plus} label={text.say('kernel.web.add')} onClick={() => picker.current?.click()} data="add" />
              <HeaderButton glyph={KERNEL_GLYPHS.gear} label={text.say('kernel.home.settings')} onClick={() => setSettingsPage({ kind: 'home' })} data="settings" />
              <HeaderButton glyph={GLYPHS.lock} label={text.say('kernel.lock')} onClick={() => void vault.lock()} data="lock" />
            </>
          ) : null}
        </header>
      )}
      <main id="contenu" ref={main} className="flex-1 overflow-y-auto px-4 pb-safe" style={ROOM}>
        {notice === null || !isHome ? null : (
          <p role="alert" className="mx-auto max-w-5xl py-2 text-body" style={{ color: 'var(--color-error)' }}>
            {notice}
          </p>
        )}
        <KernelThreshold state={threshold} waiting={waiting + reading.length} names={names} sendPasswordLink={sendPasswordLink} onLeave={onLeave}>
          {() =>
            settingsPage === null ? (
              <>
                {isViewing ? null : <KernelUnreadableDeposits vault={vault} onProblem={setNotice} />}
                <KernelHome vault={vault} session={session} reading={reading} landing={landing} linkReader={linkReader} chats={chats} onOpenLink={onOpenLink} onOpenConversation={openConversation} onAdd={() => picker.current?.click()} onProblem={setNotice} onViewing={setIsViewing} />
              </>
            ) : (
              <KernelSettings vault={vault} names={names} page={settingsPage} onPage={setSettingsPage} sendPasswordLink={sendPasswordLink} />
            )
          }
        </KernelThreshold>
      </main>
      {/* Hors de l'accueil : sur un téléphone, choisir un fichier masque l'onglet, donc referme le coffre et démonte l'accueil. */}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        data-kernel-picker
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = '';
          void add(files);
        }}
      />
    </div>
  );
}
