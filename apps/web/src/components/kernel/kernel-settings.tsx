import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { PasswordInput } from '@/components/password-input';
import { codeRejection } from '@/lib/kernel/kernel-code-rules';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { KERNEL_SHELVES } from '@/lib/kernel/kernel-kept';
import { separateOf } from '@/lib/kernel/kernel-separate-shelves';
import { mayDestroy } from '@/lib/kernel/kernel-screen-laws';
import type { KernelVault } from '@/lib/kernel/kernel-vault';
import { KERNEL_FOLDER_ORDER, type KernelCodeFolder, type KernelCodeKind } from '@/lib/kernel/kernel-wire';
import { ActionButton, LinkAlert } from '@/routes/link-page-parts';

import { KernelAlertPosition } from './kernel-alert-position';
import { CodeEntry, CodeTitle, SwitchableCodeEntry } from './kernel-code-entry';
import { KernelCodeOnAdd } from './kernel-deposit-parts';
import { KernelFolderDoor } from './kernel-gate';
import { KernelIntro } from './kernel-intro';
import { KernelJournal } from './kernel-journal';
import { NewCodeField } from './kernel-new-code';
import { CARD, FOCUS, folderName, INK, INK_2, problemText, TAB_NAMES, TextButton, useKeepsMessages, useKernelText } from './kernel-parts';
import { useForgetWhenHidden } from './use-forget-when-hidden';
import { REJECTIONS } from './kernel-setup';

export type SettingsPage = { readonly kind: 'home' } | { readonly kind: 'code'; readonly category: KernelCodeFolder | null } | { readonly kind: 'return'; readonly category: KernelCodeFolder } | { readonly kind: 'journal' } | { readonly kind: 'intro' } | { readonly kind: 'destroy' };

const ROW = `flex w-full items-center justify-between gap-3 px-4 text-start text-body ${FOCUS}`;

const Card = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid overflow-hidden rounded-card" style={CARD}>
    {children}
  </div>
);

const Row = ({ label, onClick, danger = false, data }: { readonly label: string; readonly onClick: () => void; readonly danger?: boolean; readonly data: string }) => (
  <button type="button" onClick={onClick} data-kernel-setting={data} className={`btn-press-fade ${ROW}`} style={{ minHeight: 52, color: danger ? 'var(--color-error)' : 'var(--color-ios-ink)' }}>
    {label}
    <GlyphSvg glyph={KERNEL_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
  </button>
);

function SettingsHome({ vault, onPage }: { readonly vault: KernelVault; readonly onPage: (page: SettingsPage) => void }) {
  const text = useKernelText();
  const { status, isWorking } = useStore(vault.store);
  const keepsMessages = useKeepsMessages();
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  const separates = status?.separates ?? [];
  const isOwn = (category: KernelCodeFolder): boolean => vault.mode(category) === 'OWN_CODE';
  const flip = async (category: KernelCodeFolder): Promise<void> => {
    setProblem(null);
    if (isOwn(category) && !vault.isReadable(category)) return onPage({ kind: 'return', category });
    if (isOwn(category)) return setProblem(await vault.removeOwnCode(category));
    onPage({ kind: 'code', category });
  };
  return (
    <div className="grid gap-5">
      <Card>
        <Row data="code" label={text.say('kernel.settings.changeCode')} onClick={() => onPage({ kind: 'code', category: null })} />
        <Row data="journal" label={text.say('kernel.settings.journal')} onClick={() => onPage({ kind: 'journal' })} />
        <Row data="intro" label={text.say('kernel.intro.replay')} onClick={() => onPage({ kind: 'intro' })} />
      </Card>
      <KernelCodeOnAdd vault={vault} />
      <KernelAlertPosition vault={vault} />
      <section className="grid gap-2" aria-label={text.say('kernel.settings.ownCodes')}>
        <h2 className="px-4 text-caption font-semibold" style={INK_2}>
          {text.say('kernel.settings.ownCodes')}
        </h2>
        <Card>
          {[...KERNEL_FOLDER_ORDER, ...(keepsMessages ? KERNEL_SHELVES.map(separateOf).filter((folder) => separates.includes(folder)) : [])].map((category) => (
            <button key={category} type="button" role="switch" aria-checked={isOwn(category)} disabled={isWorking} data-kernel-own={category} onClick={() => void flip(category)} className={`btn-press-fade ${ROW} disabled:opacity-60`} style={{ minHeight: 52, ...INK }}>
              {text.say(folderName(category))}
              <span className="flex items-center gap-2 text-caption" style={isOwn(category) ? { color: 'var(--color-ios-brand)' } : INK_2}>
                {text.say(isOwn(category) ? 'kernel.setup.categories.ownCode' : 'kernel.setup.categories.kernelCode')}
                <GlyphSvg glyph={isOwn(category) ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={20} />
              </span>
            </button>
          ))}
          {/* Sans second code possible devant cette passerelle : la ligne dit lequel les ouvre. */}
          {!keepsMessages ? null : KERNEL_SHELVES.filter((shelf) => !separates.includes(separateOf(shelf))).map((shelf) => (
            <p key={shelf} data-kernel-own={shelf} className={ROW} style={{ minHeight: 52, ...INK }}>
              {text.say(TAB_NAMES[shelf])} <span className="text-caption" style={INK_2}>{text.say('kernel.setup.categories.kernelCode')}</span>
            </p>
          ))}
        </Card>
        <p className="px-4 text-caption" style={INK_2}>
          {text.say('kernel.settings.ownCodesFooter')}
        </p>
        {keepsMessages && separates.length > 0 ? <p className="px-4 text-caption" style={INK_2}>{text.say('kernel.kept.apartNotice')}</p> : null}
        {keepsMessages && !isOwn('KEPT_MESSAGE') ? <p className="px-4 text-caption" style={INK_2}>{text.say('kernel.kept.opensWithKernelCode')}</p> : null}
        {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
      </section>
      <Card>
        <Row danger data="destroy" label={text.say('kernel.settings.destroyAll')} onClick={() => onPage({ kind: 'destroy' })} />
      </Card>
    </div>
  );
}

/** Rendre un dossier fermé au code du Kernel : son code d'abord, puis il se vide et le rend. */
function ReturnOwnCode({ vault, category, onDone }: { readonly vault: KernelVault; readonly category: KernelCodeFolder; readonly onDone: () => void }) {
  const text = useKernelText();
  const [stage, setStage] = useState<'door' | 'returning' | KernelProblem>('door');
  const isReadable = useStore(vault.store, ({ readable }) => readable.includes(category));
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  useEffect(() => {
    if (stage !== 'door' || !isReadable || isWorking) return;
    setStage('returning');
    void vault.removeOwnCode(category).then((problem) => (problem === null ? onDone() : setStage(problem)));
  }, [vault, category, stage, isReadable, isWorking, onDone]);
  if (stage === 'door' && !isReadable) return <KernelFolderDoor vault={vault} category={category} />;
  if (stage === 'door' || stage === 'returning') return <MeeshyProgressRing label={text.say(folderName(category))} diameter={40} tint={{ solid: 'var(--color-ios-brand)' }} />;
  return <LinkAlert>{problemText(text, stage)}</LinkAlert>;
}

/** Un nouveau code se tape deux fois ; le coffre l'essaie avant de le poser, et un échec laisse l'ancien. */
function NewCode({ vault, category, names, onDone }: { readonly vault: KernelVault; readonly category: KernelCodeFolder | null; readonly names: readonly string[]; readonly onDone: () => void }) {
  const text = useKernelText();
  const alertId = useId();
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const served = useStore(vault.store, (state) => state.status?.codeKind ?? null);
  const [kind, setKind] = useState<KernelCodeKind>(category === null ? (served ?? 'alphanumeric') : 'digits');
  const [first, setFirst] = useState<string | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [refusals, setRefusals] = useState(0);
  const refuse = (why: string): void => {
    setFirst(null);
    setAlert(why);
    setRefusals((count) => count + 1);
  };
  const choose = (code: string, chosen: KernelCodeKind): void => {
    const rejection = codeRejection(code);
    if (rejection !== null) return refuse(text.say(REJECTIONS[rejection]));
    setKind(chosen);
    setAlert(null);
    setFirst(code);
  };
  const confirm = async (code: string): Promise<void> => {
    if (code !== first) return refuse(text.say('kernel.create.mismatch'));
    const problem = category === null ? await vault.changeVaultCode(code, kind) : await vault.setOwnCode(code, category);
    if (problem === null) return onDone();
    refuse(problemText(text, problem));
  };
  const title = first !== null ? text.say('kernel.setup.confirm.title') : category === null ? text.say('kernel.settings.newCode') : text.say('kernel.settings.categoryCode', text.say(folderName(category)));
  const next = text.say('kernel.setup.continue');
  return (
    <div className="mx-auto grid w-full max-w-md gap-4" data-kernel-new-code={first === null ? 'choose' : 'confirm'}>
      <CodeTitle title={title} detail={first === null && category !== null ? text.say('kernel.setup.categoryCode.hint') : undefined} alert={alert} alertId={alertId} />
      {first !== null ? (
        <CodeEntry key="confirm" kind={kind} busy={isWorking} label={title} describedBy={alertId} onSubmit={(code) => void confirm(code)} />
      ) : category !== null ? (
        <SwitchableCodeEntry initial={kind} refusals={refusals} label={title} describedBy={alertId} submitLabel={next} onSubmit={choose} />
      ) : (
        <>
          <NewCodeField key={kind} kind={kind} names={names} submitLabel={next} onSubmit={(code) => choose(code, kind)} />
          <TextButton data="code-kind" onClick={() => setKind(kind === 'digits' ? 'alphanumeric' : 'digits')}>
            {text.say(kind === 'digits' ? 'kernel.pin.useAlphanumeric' : 'kernel.pin.useDigits')}
          </TextButton>
        </>
      )}
    </div>
  );
}

/** Un compte sans mot de passe le dit dès l'ouverture, et de nouveau au retour du courriel qui en crée un. `null` : inconnu, la passerelle tranche. */
function useHasPassword(vault: KernelVault) {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  useEffect(() => {
    let isHere = true;
    const read = (): void => void vault.accountHasPassword().then((known) => (isHere ? setHasPassword(known) : undefined));
    const shown = (): void => (document.visibilityState === 'visible' ? read() : undefined);
    read();
    document.addEventListener('visibilitychange', shown);
    return () => {
      isHere = false;
      document.removeEventListener('visibilitychange', shown);
    };
  }, [vault]);
  return { hasPassword, setHasPassword };
}

function PasswordToCreate({ sendPasswordLink }: { readonly sendPasswordLink: () => Promise<boolean> }) {
  const text = useKernelText();
  const [linkSent, setLinkSent] = useState<boolean | null>(null);
  return (
    <section className="mx-auto grid w-full max-w-md gap-4" data-kernel-destroy>
      <h2 className="text-thread font-semibold" style={INK}>
        {text.say('kernel.destroy.title')}
      </h2>
      <p className="text-body" style={INK_2}>
        {text.say('kernel.destroy.needsPassword')}
      </p>
      <ActionButton disabled={linkSent === true} onClick={() => void sendPasswordLink().then(setLinkSent)}>
        {text.say('kernel.destroy.createPassword')}
      </ActionButton>
      {linkSent === null ? null : (
        <p role="status" className="text-caption" style={INK_2}>
          {text.say(linkSent ? 'kernel.web.passwordLink' : 'kernel.error.generic')}
        </p>
      )}
    </section>
  );
}

/** Effacer pour toujours : le mot tapé en entier et le mot de passe du compte, jamais le code du Kernel. */
export function KernelDestroyForm({ vault, sendPasswordLink, onDone }: { readonly vault: KernelVault; readonly sendPasswordLink: () => Promise<boolean>; readonly onDone: () => void }) {
  const text = useKernelText();
  const wordId = useId();
  const passwordId = useId();
  const isWorking = useStore(vault.store, (state) => state.isWorking);
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  useForgetWhenHidden(() => setPassword(''));
  const [problem, setProblem] = useState<KernelProblem | null>(null);
  const { hasPassword, setHasPassword } = useHasPassword(vault);
  const expected = text.say('kernel.destroy.word');
  const complete = mayDestroy(word, expected, password);
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!complete || isWorking) return;
    const failure = await vault.destroy(password);
    setPassword('');
    if (failure === null) return onDone();
    if (failure === 'password-not-set') return setHasPassword(false);
    setProblem(failure);
  };
  if (hasPassword === false) return <PasswordToCreate sendPasswordLink={sendPasswordLink} />;
  const field = { minHeight: 52, ...INK, ...CARD, border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 60%, transparent)', outlineColor: 'var(--color-ios-brand)' } as const;
  const fieldClass = 'w-full rounded-field px-4 text-body focus-visible:outline-2';
  return (
    <form onSubmit={(event) => void submit(event)} className="mx-auto grid w-full max-w-md gap-4" data-kernel-destroy>
      <h2 className="text-thread font-semibold" style={INK}>
        {text.say('kernel.destroy.title')}
      </h2>
      <p className="text-body" style={INK_2}>
        {text.say('kernel.destroy.body')}
      </p>
      <label htmlFor={wordId} className="grid gap-1 text-caption" style={INK_2}>
        {text.say('kernel.destroy.type', expected)}
        <input id={wordId} type="text" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={word} onInput={(event) => setWord(event.currentTarget.value)} className={fieldClass} style={field} />
      </label>
      <label htmlFor={passwordId} className="text-caption" style={INK_2}>
        {text.say('kernel.destroy.password')}
      </label>
      <PasswordInput id={passwordId} autoComplete="current-password" value={password} onValue={setPassword} className={fieldClass} style={field} />
      {problem === null ? null : <LinkAlert>{problemText(text, problem)}</LinkAlert>}
      <ActionButton type="submit" tone="danger" busy={isWorking} disabled={!complete || isWorking}>
        {text.say('kernel.destroy.confirm')}
      </ActionButton>
      {complete ? null : (
        <p className="text-center text-caption" style={INK_2}>
          {text.say('kernel.destroy.incomplete')}
        </p>
      )}
    </form>
  );
}

export function KernelSettings({ vault, names, page, onPage, sendPasswordLink }: { readonly vault: KernelVault; readonly names: readonly string[]; readonly page: SettingsPage; readonly onPage: (page: SettingsPage) => void; readonly sendPasswordLink: () => Promise<boolean> }) {
  const text = useKernelText();
  const [introPage, setIntroPage] = useState(0);
  const home = (): void => onPage({ kind: 'home' });
  return (
    <div className="mx-auto w-full max-w-xl py-4" data-kernel-settings={page.kind}>
      {page.kind === 'home' ? <SettingsHome vault={vault} onPage={onPage} /> : null}
      {page.kind === 'code' ? <NewCode vault={vault} category={page.category} names={names} onDone={home} /> : null}
      {page.kind === 'return' ? <ReturnOwnCode vault={vault} category={page.category} onDone={home} /> : null}
      {page.kind === 'journal' ? <KernelJournal vault={vault} /> : null}
      {page.kind === 'intro' ? <KernelIntro page={introPage} onPage={setIntroPage} doneLabel={text.say('kernel.intro.done')} onDone={home} /> : null}
      {page.kind === 'destroy' ? <KernelDestroyForm vault={vault} sendPasswordLink={sendPasswordLink} onDone={home} /> : null}
    </div>
  );
}
