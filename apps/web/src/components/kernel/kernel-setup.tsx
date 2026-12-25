import { useEffect, useId, useRef, type Dispatch, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { InfoAlone } from '@/components/info-hint';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { KernelKey } from '@/lib/i18n-kernel';
import type { KernelCodeRejection } from '@/lib/kernel/kernel-code-rules';
import { folderOf, SETUP_NUMBERED, type KernelSetup, type SetupEvent } from '@/lib/kernel/kernel-setup-flow';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { KERNEL_FOLDER_ORDER, type KernelCategory, type KernelCodeKind } from '@/lib/kernel/kernel-wire';
import { ActionButton } from '@/routes/link-page-parts';

import { CodeEntry, CodeTitle, SwitchableCodeEntry } from './kernel-code-entry';
import { KernelIntro } from './kernel-intro';
import { NewCodeField } from './kernel-new-code';
import { CARD, FOCUS, INK, INK_2, KernelNoticeView, TAB_NAMES, TextButton, useKernelText } from './kernel-parts';

type StepProps = { readonly setup: KernelSetup; readonly dispatch: Dispatch<SetupEvent> };

export const REJECTIONS: Readonly<Record<KernelCodeRejection, KernelKey>> = {
  'too-short': 'kernel.code.tooShort',
  repeated: 'kernel.code.repeated',
  sequence: 'kernel.code.sequence',
  date: 'kernel.code.date',
};

const INFO: Readonly<Partial<Record<KernelSetup['step'], KernelKey>>> = { kind: 'kernel.setup.info.kind', code: 'kernel.setup.info.code', consent: 'kernel.setup.info.consent' };

function StepHeading({ setup, title, sentence }: { readonly setup: KernelSetup; readonly title: string; readonly sentence: string }) {
  const text = useKernelText();
  const info = INFO[setup.step];
  return (
    <div className="grid justify-items-center gap-2 text-center">
      <p className="text-caption" style={INK_2}>
        {text.say('kernel.setup.step', SETUP_NUMBERED.indexOf(setup.step) + 1, SETUP_NUMBERED.length)}
      </p>
      <h2 className="text-thread font-semibold" style={INK}>
        {title}
      </h2>
      <p className="text-body" style={INK_2}>
        {sentence}
      </p>
      {info === undefined ? null : <InfoAlone hint={{ label: text.say('kernel.setup.info'), text: text.say(info), glyph: KERNEL_GLYPHS.info }} />}
    </div>
  );
}

const KINDS: readonly { readonly kind: KernelCodeKind; readonly title: KernelKey; readonly detail: KernelKey }[] = [
  { kind: 'alphanumeric', title: 'kernel.setup.kind.alphanumeric', detail: 'kernel.setup.kind.alphanumeric.detail' },
  { kind: 'digits', title: 'kernel.setup.kind.digits', detail: 'kernel.setup.kind.digits.detail' },
];

function KindStep({ setup, dispatch }: StepProps) {
  const text = useKernelText();
  return (
    <>
      <StepHeading setup={setup} title={text.say('kernel.setup.kind.title')} sentence={text.say('kernel.setup.kind.sentence')} />
      <div role="radiogroup" aria-label={text.say('kernel.setup.kind.title')} className="grid gap-3">
        {KINDS.map(({ kind, title, detail }) => (
          <label key={kind} data-kernel-kind={kind} className="flex cursor-pointer items-center gap-3 rounded-card p-4 has-focus-visible:outline-2" style={{ ...CARD, outlineColor: 'var(--color-ios-brand)', border: `2px solid ${setup.kind === kind ? 'var(--color-ios-brand)' : 'transparent'}` }}>
            <input type="radio" name="kernel-kind" className="size-5 accent-(--color-ios-brand)" checked={setup.kind === kind} onChange={() => dispatch({ type: 'kind', kind })} />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-body font-semibold" style={INK}>
                {text.say(title)}
              </span>
              <span className="text-caption" style={INK_2}>
                {text.say(detail)}
              </span>
            </span>
            {kind === 'alphanumeric' ? (
              <span className="text-caption font-medium" style={{ color: 'var(--color-ios-brand)' }}>
                {text.say('kernel.setup.recommended')}
              </span>
            ) : null}
          </label>
        ))}
      </div>
      <ActionButton onClick={() => dispatch({ type: 'continue' })}>{text.say('kernel.setup.continue')}</ActionButton>
    </>
  );
}

function CodeStep({ setup, dispatch, names }: StepProps & { readonly names: readonly string[] }) {
  const text = useKernelText();
  return (
    <>
      <StepHeading setup={setup} title={text.say('kernel.setup.code.title')} sentence={text.say(setup.kind === 'digits' ? 'kernel.setup.code.digitsHint' : 'kernel.setup.code.sentence')} />
      <NewCodeField key={setup.kind} kind={setup.kind} names={names} initial={setup.draft} submitLabel={text.say('kernel.setup.continue')} onSubmit={(code) => dispatch({ type: 'code', code, names })} />
      {setup.kind === 'digits' ? null : (
        <TextButton onClick={() => dispatch({ type: 'kind', kind: 'digits' })}>{text.say('kernel.setup.switchToDigits')}</TextButton>
      )}
    </>
  );
}

function ConfirmStep({ setup, dispatch }: StepProps) {
  const text = useKernelText();
  const alertId = useId();
  const refusals = useRefusals(setup.mismatch);
  return (
    <>
      <StepHeading setup={setup} title={text.say('kernel.setup.confirm.title')} sentence={text.say('kernel.setup.confirm.hint')} />
      <p id={alertId} role="alert" className="min-h-6 text-center text-body" style={{ color: 'var(--color-error)' }}>
        {setup.mismatch ? text.say('kernel.setup.mismatch') : ''}
      </p>
      <CodeEntry kind={setup.kind} refusals={refusals} label={text.say('kernel.setup.confirm.title')} describedBy={alertId} submitLabel={text.say('kernel.setup.continue')} onSubmit={(code) => dispatch({ type: 'confirm', code })} />
      <TextButton onClick={() => dispatch({ type: 'restart' })}>{text.say('kernel.setup.restart')}</TextButton>
    </>
  );
}

const useRefusals = (refused: boolean): number => {
  const count = useRef(0);
  const before = useRef(false);
  if (refused && !before.current) count.current += 1;
  before.current = refused;
  return count.current;
};

function PromiseCard({ glyph, title, details }: { readonly glyph: GlyphShape; readonly title: string; readonly details: readonly string[] }) {
  return (
    <div className="flex gap-3 rounded-card p-4" style={CARD}>
      <span aria-hidden="true" style={{ color: 'var(--color-ios-brand)' }}>
        <GlyphSvg glyph={glyph} size={22} />
      </span>
      <div className="grid gap-1">
        <h3 className="text-body font-semibold" style={INK}>
          {title}
        </h3>
        {details.map((detail) => (
          <p key={detail} className="text-caption" style={INK_2}>
            {detail}
          </p>
        ))}
      </div>
    </div>
  );
}

function ConsentStep({ setup, dispatch }: StepProps) {
  const text = useKernelText();
  const requiredId = useId();
  return (
    <>
      <StepHeading setup={setup} title={text.say('kernel.setup.forgot.title')} sentence={text.say('kernel.setup.forgot.detail')} />
      <PromiseCard glyph={GLYPHS.warningCircle} title={text.say('kernel.setup.attempts.title')} details={[text.say('kernel.setup.promise.attempts.detail'), text.say('kernel.setup.attempts.mail')]} />
      <label className="flex cursor-pointer items-center gap-3 rounded-card p-4 has-focus-visible:outline-2" style={{ ...CARD, outlineColor: 'var(--color-ios-brand)' }}>
        <input type="checkbox" className="size-5 shrink-0 accent-(--color-ios-brand)" checked={setup.consented} onChange={(event) => dispatch({ type: 'consent', consented: event.currentTarget.checked })} data-kernel-consent />
        <span className="text-body" style={INK}>
          {text.say('kernel.setup.noRecovery')}
        </span>
      </label>
      {setup.consented ? null : (
        <p id={requiredId} className="text-center text-caption" style={INK_2}>
          {text.say('kernel.setup.consent.required')}
        </p>
      )}
      <ActionButton disabled={!setup.consented} onClick={() => dispatch({ type: 'continue' })}>
        {text.say('kernel.setup.continue')}
      </ActionButton>
    </>
  );
}

function CategoriesStep({ setup, dispatch }: StepProps) {
  const text = useKernelText();
  const choosing = setup.chosen.length > 0;
  return (
    <>
      <StepHeading setup={setup} title={text.say('kernel.setup.categories.title')} sentence={text.say('kernel.setup.categories.body')} />
      <div className="grid gap-2">
        {KERNEL_FOLDER_ORDER.map((category) => {
          const own = setup.chosen.includes(category);
          return (
            <button key={category} type="button" role="switch" aria-checked={own} data-kernel-folder={category} onClick={() => dispatch({ type: 'folder', category })} className={`btn-press flex items-center justify-between gap-3 rounded-card px-4 text-start ${FOCUS}`} style={{ ...CARD, minHeight: 56 }}>
              <span className="text-body font-medium" style={INK}>
                {text.say(TAB_NAMES[category])}
              </span>
              <span className="flex items-center gap-2 text-caption" style={own ? { color: 'var(--color-ios-brand)' } : INK_2}>
                {text.say(own ? 'kernel.setup.categories.ownCode' : 'kernel.setup.categories.kernelCode')}
                <GlyphSvg glyph={own ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={20} />
              </span>
            </button>
          );
        })}
      </div>
      {choosing ? (
        <p className="text-center text-caption" style={INK_2}>
          {text.say('kernel.setup.categories.next')}
        </p>
      ) : null}
      <ActionButton onClick={() => dispatch({ type: choosing ? 'continue' : 'skip-categories' })} data={{ 'data-kernel-action': 'create' }}>
        {text.say(choosing ? 'kernel.setup.continue' : 'kernel.setup.createMine')}
      </ActionButton>
      {choosing ? <TextButton onClick={() => dispatch({ type: 'skip-categories' })}>{text.say('kernel.setup.categories.skip')}</TextButton> : null}
    </>
  );
}

function FolderCodeStep({ setup, dispatch }: StepProps) {
  const text = useKernelText();
  const alertId = useId();
  const category = folderOf(setup);
  const refusals = useRefusals(setup.mismatch || setup.rejection !== null);
  if (category === null) return null;
  const confirming = setup.step === 'folder-confirm';
  const title = text.say(confirming ? 'kernel.setup.categoryConfirm' : 'kernel.setup.categoryCode', text.say(TAB_NAMES[category]));
  const alert = setup.mismatch ? text.say('kernel.create.mismatch') : setup.rejection === null ? null : text.say(REJECTIONS[setup.rejection]);
  return (
    <>
      <CodeTitle title={title} detail={confirming ? undefined : text.say('kernel.setup.categoryCode.hint')} alert={alert} alertId={alertId} />
      <SwitchableCodeEntry key={`${category}-${setup.step}`} initial={/^\d*$/.test(setup.folderDraft) ? 'digits' : 'alphanumeric'} canSwitch={!confirming} refusals={refusals} label={title} describedBy={alertId} onSubmit={(code) => dispatch({ type: confirming ? 'folder-confirm' : 'folder-code', code })} />
    </>
  );
}

function CreatingStep() {
  const text = useKernelText();
  return (
    <section role="status" className="grid justify-items-center gap-4 py-12 text-center">
      <MeeshyProgressRing label={text.say('kernel.setup.creating')} diameter={72} tint={{ solid: 'var(--color-ios-brand)' }} />
      <h2 className="text-thread font-semibold" style={INK}>
        {text.say('kernel.setup.creating')}
      </h2>
      <p className="text-body" style={INK_2}>
        {text.say('kernel.setup.creating.sentence')}
      </p>
    </section>
  );
}

/** Les dossiers encore sous le code du Kernel, d'après la passerelle ; plus aucun, et l'étape se conclut d'elle-même. */
function useStillUnposed({ step, folderCodes, unposed }: KernelSetup, dispatch: Dispatch<SetupEvent>, vault: KernelVault): readonly KernelCategory[] {
  const status = useStore(vault.store, (state) => state.status);
  const named = step === 'pending' ? [...folderCodes.keys()] : step === 'unposed' ? unposed : [];
  const still = status === null ? named : named.filter((category) => vault.mode(category) !== 'OWN_CODE');
  const isSettled = named.length > 0 && still.length === 0;
  useEffect(() => {
    if (isSettled) dispatch(step === 'pending' ? { type: 'created', remaining: new Map() } : { type: 'done' });
  }, [isSettled, step, dispatch]);
  return still;
}

function OutcomeStep({ setup, dispatch, vault, onLeave }: StepProps & { readonly vault: KernelVault; readonly onLeave: () => void }) {
  const text = useKernelText();
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const still = useStillUnposed(setup, dispatch, vault);
  if (setup.step === 'ready') {
    return (
      <KernelNoticeView glyph={KERNEL_GLYPHS.checkCircle} title={text.say('kernel.setup.ready.title')} body={text.say('kernel.setup.ready.body')}>
        <ActionButton onClick={() => dispatch({ type: 'done' })} data={{ 'data-kernel-action': 'open-new' }}>
          {text.say('kernel.setup.ready.open')}
        </ActionButton>
      </KernelNoticeView>
    );
  }
  const listed = (folders: Iterable<KernelCategory>): string => new Intl.ListFormat(text.language, { type: 'conjunction' }).format([...folders].map((category) => text.say(TAB_NAMES[category])));
  if (setup.step === 'unposed') {
    return (
      <KernelNoticeView glyph={GLYPHS.warningCircle} title={text.say('kernel.setup.pending.title')} body={text.say('kernel.setup.pending.body', listed(still))}>
        <ActionButton onClick={() => dispatch({ type: 'done' })} data={{ 'data-kernel-action': 'unposed-understood' }}>
          {text.say('kernel.setup.continue')}
        </ActionButton>
      </KernelNoticeView>
    );
  }
  if (setup.step === 'pending') {
    const names = listed(still);
    const again = async (): Promise<void> => dispatch({ type: 'created', remaining: await vault.applyOwnCodes(setup.folderCodes) });
    return (
      <KernelNoticeView glyph={GLYPHS.warningCircle} title={text.say('kernel.setup.pending.title')} body={text.say('kernel.setup.pending.body', names)}>
        <ActionButton busy={isWorking} disabled={isWorking} onClick={() => void again()}>
          {text.say('kernel.retry')}
        </ActionButton>
        <TextButton onClick={() => dispatch({ type: 'created', remaining: new Map() })}>{text.say('kernel.setup.pending.keep')}</TextButton>
      </KernelNoticeView>
    );
  }
  return (
    <KernelNoticeView glyph={GLYPHS.warningCircle} title={text.say('kernel.setup.interrupted.stopped')} body={text.say(setup.unconfirmed ? 'kernel.created.unconfirmed' : 'kernel.setup.interrupted.check')}>
      <ActionButton onClick={() => dispatch({ type: 'retry' })}>{text.say('kernel.retry')}</ActionButton>
      <TextButton onClick={onLeave}>{text.say('kernel.setup.resumeLater')}</TextButton>
    </KernelNoticeView>
  );
}

/** Crée le coffre puis pose les codes propres choisis, une fois par passage à « creating ». */
function useCreation(setup: KernelSetup, dispatch: Dispatch<SetupEvent>, vault: KernelVault): void {
  const latest = useRef(setup);
  latest.current = setup;
  const isCreating = setup.step === 'creating';
  useEffect(() => {
    if (!isCreating) return;
    const { code, kind, folderCodes } = latest.current;
    const conclude = async (): Promise<SetupEvent> => {
      const outcome = await vault.create(code, kind);
      if (outcome === 'created') return { type: 'created', remaining: await vault.applyOwnCodes(folderCodes) };
      if (outcome === 'created-but-locked') return { type: 'created-but-locked' };
      if (outcome === 'unconfirmed') await vault.refresh();
      return { type: 'not-created', unconfirmed: outcome === 'unconfirmed' };
    };
    void conclude().then((event) => {
      dispatch(event);
      // La conclusion arrive onglet masqué : ce qui tient encore un code s'oublie, comme si on venait de partir.
      if (document.visibilityState === 'hidden') dispatch({ type: 'left' });
    });
  }, [isCreating, dispatch, vault]);
}

export function KernelSetupView({ setup, dispatch, vault, names, onLeave }: StepProps & { readonly vault: KernelVault; readonly names: readonly string[]; readonly onLeave: () => void }) {
  const text = useKernelText();
  useCreation(setup, dispatch, vault);
  if (setup.step === 'welcome') {
    return <KernelIntro page={setup.page} onPage={(page) => dispatch({ type: 'page', page })} doneLabel={text.say('kernel.setup.createMine')} onDone={() => dispatch({ type: 'begin' })} />;
  }
  const steps: Readonly<Partial<Record<KernelSetup['step'], () => ReactNode>>> = {
    kind: () => <KindStep setup={setup} dispatch={dispatch} />,
    code: () => <CodeStep setup={setup} dispatch={dispatch} names={names} />,
    confirm: () => <ConfirmStep setup={setup} dispatch={dispatch} />,
    consent: () => <ConsentStep setup={setup} dispatch={dispatch} />,
    categories: () => <CategoriesStep setup={setup} dispatch={dispatch} />,
    'folder-code': () => <FolderCodeStep setup={setup} dispatch={dispatch} />,
    'folder-confirm': () => <FolderCodeStep setup={setup} dispatch={dispatch} />,
    creating: () => <CreatingStep />,
  };
  const step = steps[setup.step];
  return (
    <div className="mx-auto grid w-full max-w-md gap-5 py-4" data-kernel-setup={setup.step}>
      {step === undefined ? <OutcomeStep setup={setup} dispatch={dispatch} vault={vault} onLeave={onLeave} /> : step()}
    </div>
  );
}
