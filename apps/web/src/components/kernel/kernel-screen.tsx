import { useEffect, useReducer, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelText } from '@/lib/i18n-kernel';
import { deviceFile } from '@/lib/kernel/device-file';
import type { KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelSession } from '@/lib/kernel/kernel-session';
import { canGoBack, NEW_SETUP, setupReducer } from '@/lib/kernel/kernel-setup-flow';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelDestroyed, KernelLocked, KernelPaused } from './kernel-gate';
import { KernelHome, type KernelLanding } from './kernel-home';
import { HeaderButton, INK, KernelNoticeView, KernelTextProvider, problemText } from './kernel-parts';
import { KernelDestroyForm, KernelSettings, type SettingsPage } from './kernel-settings';
import { KernelSetupView } from './kernel-setup';

export type KernelScreenProps = {
  readonly session: KernelSession;
  /** Le compte affiché : un autre démonte tout l'écran, son coffre avec lui. */
  readonly account: string | null;
  readonly text: KernelText;
  /** Le nom et l'identifiant du compte : un code qui les contient est refusé, ici même. */
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onLeave: () => void;
  readonly readFile?: (file: File) => Promise<KernelIncoming>;
};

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

/** Les échéances — session, pause, minute d'un dossier — se relisent chaque seconde tant qu'il y en a une. */
function useDeadlines(vault: KernelVault): void {
  const kind = useStore(vault.store, (state) => state.phase.kind);
  const isTicking = kind === 'open' || kind === 'paused';
  useEffect(() => {
    if (!isTicking) return;
    const timer = setInterval(vault.tick, 1000);
    return () => clearInterval(timer);
  }, [vault, isTicking]);
}

function useSetup() {
  const [setup, dispatch] = useReducer(setupReducer, NEW_SETUP);
  useEffect(() => {
    const hidden = (): void => {
      if (document.visibilityState === 'hidden') dispatch({ type: 'left' });
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
  return { setup, dispatch };
}

type Overlay = { readonly kind: 'settings'; readonly page: SettingsPage } | { readonly kind: 'destroy' } | { readonly kind: 'recreate' } | null;

function KernelRoom({ session, text, names, sendPasswordLink, onLeave, readFile = deviceFile, vault }: KernelScreenProps & { readonly vault: KernelVault }) {
  const { phase, status } = useStore(vault.store);
  const waiting = useStore(session.adding.store, (list) => list.length);
  const { setup, dispatch } = useSetup();
  const [overlay, setOverlay] = useState<Overlay>(null);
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
  useDeadlines(vault);

  const isConcluding = setup.step === 'creating' || setup.step === 'pending' || setup.step === 'unposed' || setup.step === 'ready';
  const isCreating = phase.kind === 'intro' || overlay?.kind === 'recreate' || (isConcluding && (phase.kind === 'open' || setup.step === 'creating' || setup.step === 'unposed'));
  const view = isCreating ? `setup-${setup.step}` : `${phase.kind}-${overlay?.kind ?? ''}`;
  // Le coffre refermé emporte ce qui était posé dessus : rien d'un écran ouvert ne reparaît au code suivant.
  useEffect(() => {
    if (phase.kind !== 'open') setOverlay((shown) => (shown?.kind === 'settings' ? null : shown));
    if (phase.kind === 'open') setOverlay((shown) => (shown?.kind === 'recreate' || shown?.kind === 'destroy' ? null : shown));
    if (phase.kind !== 'open') setNotice(null);
  }, [phase.kind]);
  useEffect(() => main.current?.scrollTo?.(0, 0), [view]);

  const add = async (files: readonly File[]): Promise<void> => {
    const owner = session.account();
    for (const file of files) {
      const incoming = await readFile(file);
      if (!isHere.current) return incoming.release();
      session.adding.add([incoming], owner);
      setLanding({ tab: incoming.category === 'IMAGE' || incoming.category === 'VIDEO' ? 'RECENTS' : incoming.category });
    }
  };

  const settingsPage = overlay?.kind === 'settings' ? overlay.page : null;
  const back = (): void => {
    if (isCreating && canGoBack(setup)) return dispatch({ type: 'back' });
    if (settingsPage !== null && settingsPage.kind !== 'home') return setOverlay({ kind: 'settings', page: { kind: 'home' } });
    if (overlay !== null) return setOverlay(null);
    onLeave();
  };
  const title = isCreating ? text.say('kernel.setup.title') : settingsPage !== null && phase.kind === 'open' ? text.say('kernel.settings') : text.say('kernel.title');
  const isHome = phase.kind === 'open' && !isCreating && settingsPage === null;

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
              <HeaderButton glyph={KERNEL_GLYPHS.gear} label={text.say('kernel.home.settings')} onClick={() => setOverlay({ kind: 'settings', page: { kind: 'home' } })} data="settings" />
              <HeaderButton glyph={GLYPHS.lock} label={text.say('kernel.lock')} onClick={() => void vault.lock()} data="lock" />
            </>
          ) : null}
        </header>
      )}
      <main id="contenu" ref={main} className="flex-1 overflow-y-auto px-4 pb-safe">
        {notice === null || !isHome ? null : (
          <p role="alert" className="mx-auto max-w-5xl py-2 text-body" style={{ color: 'var(--color-error)' }}>
            {notice}
          </p>
        )}
        {isCreating ? (
          <KernelSetupView setup={setup} dispatch={dispatch} vault={vault} names={names} onLeave={onLeave} />
        ) : overlay?.kind === 'destroy' ? (
          <KernelDestroyForm vault={vault} sendPasswordLink={sendPasswordLink} onDone={() => setOverlay(null)} />
        ) : phase.kind === 'loading' ? (
          <div className="grid justify-items-center py-24">
            <MeeshyProgressRing label={text.say('kernel.loading')} diameter={48} tint={{ solid: 'var(--color-ios-brand)' }} />
          </div>
        ) : phase.kind === 'unavailable' ? (
          <KernelNoticeView glyph={GLYPHS.lock} title={text.say('kernel.unavailable')} />
        ) : phase.kind === 'failed' ? (
          <KernelNoticeView glyph={GLYPHS.warningCircle} title={problemText(text, phase.problem)}>
            <ActionButton onClick={() => void vault.refresh()}>{text.say('kernel.retry')}</ActionButton>
          </KernelNoticeView>
        ) : phase.kind === 'locked' ? (
          <KernelLocked vault={vault} info={phase.info} waiting={waiting} onCancel={onLeave} />
        ) : phase.kind === 'paused' ? (
          <KernelPaused vault={vault} phase={phase} onDestroy={() => setOverlay({ kind: 'destroy' })} />
        ) : phase.kind === 'destroyed' ? (
          <KernelDestroyed phase={phase} failures={status?.consecutiveFailures ?? 0} onRecreate={() => setOverlay({ kind: 'recreate' })} />
        ) : settingsPage !== null ? (
          <KernelSettings vault={vault} names={names} page={settingsPage} onPage={(page) => setOverlay({ kind: 'settings', page })} sendPasswordLink={sendPasswordLink} />
        ) : (
          <KernelHome vault={vault} adding={session.adding} landing={landing} onAdd={() => picker.current?.click()} onProblem={setNotice} onViewing={setIsViewing} />
        )}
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
