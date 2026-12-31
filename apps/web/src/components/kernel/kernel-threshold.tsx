import { useEffect, useReducer, useState, type Dispatch, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { GLYPHS } from '@/components/glyphs';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelPhase } from '@/lib/kernel/kernel-laws';
import { NEW_SETUP, setupReducer, type KernelSetup, type SetupEvent } from '@/lib/kernel/kernel-setup-flow';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { ActionButton } from '@/routes/link-page-parts';

import { KernelDestroyed, KernelLocked, KernelPaused } from './kernel-gate';
import { KernelKeepsMessagesProvider, KernelMayExportProvider, KernelNoticeView, problemText, useKernelText } from './kernel-parts';
import { KernelDestroyForm } from './kernel-settings';
import { KernelSetupView } from './kernel-setup';
import { KernelVaultNews } from './kernel-vault-door';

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

type Aside = 'destroy' | 'recreate' | null;

export type KernelThresholdState = {
  readonly vault: KernelVault;
  readonly phase: KernelPhase;
  readonly setup: KernelSetup;
  readonly dispatch: Dispatch<SetupEvent>;
  readonly aside: Aside;
  readonly setAside: (aside: Aside) => void;
  /** La création guidée occupe l'écran, jusqu'à sa conclusion comprise. */
  readonly isCreating: boolean;
  readonly isOpen: boolean;
};

/** Le seuil du Kernel, commun à l'écran, à la feuille « Ajouter au Kernel » et au panneau d'ajout : une seule porte. */
export function useKernelThreshold(vault: KernelVault): KernelThresholdState {
  const phase = useStore(vault.store, (state) => state.phase);
  const { setup, dispatch } = useSetup();
  const [aside, setAside] = useState<Aside>(null);
  useDeadlines(vault);
  useEffect(() => {
    if (phase.kind === 'open') setAside(null);
  }, [phase.kind]);
  const isConcluding = setup.step === 'creating' || setup.step === 'pending' || setup.step === 'unposed' || setup.step === 'ready';
  const isCreating = phase.kind === 'intro' || aside === 'recreate' || (isConcluding && (phase.kind === 'open' || setup.step === 'creating' || setup.step === 'unposed'));
  return { vault, phase, setup, dispatch, aside, setAside, isCreating, isOpen: phase.kind === 'open' && !isCreating && aside !== 'destroy' };
}

export type KernelThresholdProps = {
  readonly state: KernelThresholdState;
  /** Ce qui attend l'ouverture : la porte le dit. */
  readonly waiting: number;
  readonly names: readonly string[];
  readonly sendPasswordLink: () => Promise<boolean>;
  readonly onLeave: () => void;
  /** Rendu seulement une fois le coffre ouvert : rien ne transparaît avant le code. */
  readonly children: () => ReactNode;
};

export function KernelThreshold(props: KernelThresholdProps) {
  const accepted = useStore(props.state.vault.store, ({ codesAccepted }) => codesAccepted);
  const keepsMessages = useStore(props.state.vault.store, ({ status }) => status?.keepsMessages === true);
  const mayExport = useStore(props.state.vault.store, ({ status }) => status?.mayExport === true);
  return (
    <KernelKeepsMessagesProvider value={keepsMessages}>
      <KernelMayExportProvider value={mayExport}>
        <KernelVaultNews accepted={accepted} />
        <Stage {...props} />
      </KernelMayExportProvider>
    </KernelKeepsMessagesProvider>
  );
}

function Stage({ state, waiting, names, sendPasswordLink, onLeave, children }: KernelThresholdProps) {
  const text = useKernelText();
  const { vault, phase, setup, dispatch, aside, setAside, isCreating } = state;
  const failures = useStore(vault.store, ({ status }) => status?.consecutiveFailures ?? 0);
  if (isCreating) return <KernelSetupView setup={setup} dispatch={dispatch} vault={vault} names={names} onLeave={onLeave} />;
  if (aside === 'destroy') return <KernelDestroyForm vault={vault} sendPasswordLink={sendPasswordLink} onDone={() => setAside(null)} />;
  switch (phase.kind) {
    case 'loading':
      return (
        <div className="grid justify-items-center py-24">
          <MeeshyProgressRing label={text.say('kernel.loading')} diameter={48} tint={{ solid: 'var(--color-ios-brand)' }} />
        </div>
      );
    case 'unavailable':
      return <KernelNoticeView glyph={GLYPHS.lock} title={text.say('kernel.unavailable')} />;
    case 'failed':
      return (
        <KernelNoticeView glyph={GLYPHS.warningCircle} title={problemText(text, phase.problem)}>
          <ActionButton onClick={() => void vault.refresh()} data={{ 'data-kernel-action': 'refresh' }}>
            {text.say('kernel.retry')}
          </ActionButton>
        </KernelNoticeView>
      );
    case 'locked':
      return <KernelLocked vault={vault} info={phase.info} waiting={waiting} />;
    case 'paused':
      return <KernelPaused vault={vault} phase={phase} onDestroy={() => setAside('destroy')} />;
    case 'destroyed':
      return <KernelDestroyed phase={phase} failures={failures} onRecreate={() => setAside('recreate')} />;
    default:
      return children();
  }
}
