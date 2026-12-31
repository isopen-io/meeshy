import { isKernelCategory, isKernelSeparateFolder, KERNEL_KEPT_FOLDER } from '@meeshy/shared/types/kernel-kept';
import { kernelAttemptsBeforeNextConsequence } from '@meeshy/shared/utils/kernel-attempt-policy';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { SharedLocationFix } from '../shared-locations/shared-location-sending';

import { wipe, type Bytes } from './bytes';
import { NO_ALERT_POSITION, type KernelAlertPositionSource } from './kernel-alert-position';
import { createKernelApart } from './kernel-apart';
import { doorMode, doorTarget, proveDoor, proveFolders, proveReturned, withKey, wrapDoor, type KernelCodeDoor } from './kernel-code-door';
import { kek, openRecoveryKey, ownCategoryWrappingKey, randomKey, sealRecoveryKey, unwrapCategoryKey, unwrapMasterKey, VAULT, wrapCategoryKey } from './kernel-crypto';
import type { KernelDepositHost, KernelDepositRing } from './kernel-deposit-ring';
import { createKernelKeyRing, type KernelKeys } from './kernel-key-ring';
import {
  createCategoryGrace,
  createOwnEchoes,
  HOUR_MS,
  KernelCategoryClosed,
  KernelLeftDuringOperation,
  KernelNotRecoverable,
  newOrigin,
  phaseOf,
  problemOf,
  statusAfter,
  type KernelCreateOutcome,
  type KernelLockInfo,
  type KernelPhase,
  type KernelProblem,
  type KernelUnlockOutcome,
} from './kernel-laws';
import { createKernelLibrary, EMPTY_LIBRARY, type KernelLibrary, type KernelLibraryState } from './kernel-library';
import type { KernelOpaque } from './kernel-opaque';
import { KernelRefused, mayHaveBeenApplied, type KernelRefusal } from './kernel-refusal';
import type { KernelCodeChange, KernelService } from './kernel-service';
import { KERNEL_FOLDER_ORDER, type KernelAttemptRow, type KernelCategory, type KernelCategoryMode, type KernelCodeFolder, type KernelCodeKind, type KernelCodeProof, type KernelFolder, type KernelGrant, type KernelRecoverable, type KernelSeparateFolder, type KernelStatus } from './kernel-wire';

export type KernelVaultState = {
  readonly phase: KernelPhase;
  readonly status: KernelStatus | null;
  /** Avance à chaque état posé, même identique : l'échec que l'essai vient de rendre prime jusque-là. */
  readonly statusReads: number;
  readonly readable: readonly KernelFolder[];
  readonly expiresAt: number | null;
  readonly library: KernelLibraryState;
  readonly isWorking: boolean;
  /** Avance à chaque code que la passerelle accepte, du coffre ou d'un dossier. */
  readonly codesAccepted: number;
  readonly createdWhileLeaving: boolean;
  readonly creationUnconfirmed: boolean;
};

export type KernelStateNews = { readonly reason: string; readonly origin?: string | undefined };
export type KernelAttemptsRead = { readonly kind: 'rows'; readonly rows: readonly KernelAttemptRow[] } | { readonly kind: 'failed'; readonly problem: KernelProblem };
export type KernelOwnCodes = ReadonlyMap<KernelCategory, string>;

export type KernelVault = {
  readonly store: StoreApi<KernelVaultState>;
  readonly library: KernelLibrary;
  /** L'ajout sans code (#25160) ; `null` là où rien ne le porte. */
  readonly deposits: KernelDepositRing | null;
  /** « Demander le code à chaque ajout ». La mémoire du navigateur compte autant que la parole du serveur. */
  asksCodeOnAdd(): boolean;
  setCodeOnAdd(required: boolean): Promise<KernelProblem | null>;
  /** « Position dans les alertes » (#26500). Refusée par le navigateur, rien ne part. */
  setAlertPosition(enabled: boolean): Promise<KernelProblem | null>;
  refusesPosition(): Promise<boolean>;
  /** Un pavé paraît : la position consentie se mesure à côté, pour que l'essai en trouve une récente. */
  prepareAttempt(): void;
  /** Un écran LIT ce coffre ; faux, il ne sert qu'à garder. */
  reads(isReading: boolean): void;
  now(): number;
  mode(category: KernelCodeFolder): KernelCategoryMode;
  isReadable(category: KernelFolder): boolean;
  /** Ce dossier peut recevoir maintenant : celui des éléments gardés naît au premier. */
  mayKeep(category: KernelFolder): boolean;
  refresh(): Promise<void>;
  create(code: string, codeKind: KernelCodeKind): Promise<KernelCreateOutcome>;
  /** Relit l'état avant tout envoi. Quand un échec de plus détruit, rien ne part sans `lastTryAccepted`. */
  unlock(code: string, category?: KernelCodeFolder | null, options?: { readonly lastTryAccepted?: boolean }): Promise<KernelUnlockOutcome>;
  recoverable(category: KernelCodeFolder): KernelRecoverable;
  /**
   * Le code d'un dossier est oublié (#26902) : celui du KERNEL, un essai réel et compté, rend sa clé. Le dossier ne se montre pas
   * pour autant : `setOwnCode` ou `removeOwnCode` conclut, `endRecovery` renonce.
   */
  recoverFolder(code: string, category: KernelCodeFolder, options?: { readonly lastTryAccepted?: boolean }): Promise<KernelUnlockOutcome>;
  endRecovery(): void;
  /** Clés et clair effacés AVANT le retour, session serveur révoquée dans la foulée. */
  leave(): Promise<void>;
  lock(): Promise<void>;
  /** Le compte a changé : ce coffre se referme et ne se rouvrira plus, quel que soit l'écran qui le tient encore. */
  retire(): void;
  hidden(): void;
  shown(): void;
  stateChanged(news: KernelStateNews | null): void;
  /** À l'échéance d'une session, d'une pause ou de la minute d'un dossier. */
  tick(): void;
  categoryEntered(category: KernelCodeFolder): void;
  categoryLeft(category: KernelCodeFolder): void;
  nextGraceDeadline(): number | null;
  changeVaultCode(code: string, codeKind: KernelCodeKind): Promise<KernelProblem | null>;
  /** D'un genre gardé à part (#26896), ce qui l'est déjà rejoint son dossier. */
  setOwnCode(code: string, category: KernelCodeFolder): Promise<KernelProblem | null>;
  /** D'un genre gardé à part, tout revient d'abord au dossier commun ; ce qui ne peut pas en sortir garde le code. */
  removeOwnCode(category: KernelCodeFolder): Promise<KernelProblem | null>;
  /** Les codes propres choisis à la création ; rend ceux qui n'ont PAS pu être posés. */
  applyOwnCodes(codes: KernelOwnCodes): Promise<KernelOwnCodes>;
  attempts(): Promise<KernelAttemptsRead>;
  destroy(accountPassword: string): Promise<KernelProblem | null>;
  /** `null` : inconnu, l'écran demande le mot de passe et la passerelle tranche. */
  accountHasPassword(): Promise<boolean | null>;
};

const INITIAL: KernelVaultState = {
  phase: { kind: 'loading' },
  status: null,
  statusReads: 0,
  readable: [],
  expiresAt: null,
  library: EMPTY_LIBRARY,
  isWorking: false,
  codesAccepted: 0,
  createdWhileLeaving: false,
  creationUnconfirmed: false,
};

/** Ce qu'un code ouvre : `recover` est celui du Kernel, tapé pour le dossier dont le code est oublié. */
type KernelOpening = { readonly category: KernelCodeFolder | null; readonly recover: boolean; readonly lastTryAccepted: boolean };

/** Une création tire la clé des quatre dossiers de médias ; celui des éléments gardés naît plus tard. */
type KernelBirthKeys = { readonly masterKey: Bytes; readonly categories: ReadonlyMap<KernelCategory, Bytes> };

const eraseKeys = ({ masterKey, categories }: KernelKeys): void => wipe(masterKey, ...categories.values());

/** La clé maîtresse puis chaque dossier qui hérite ; un échec efface ce qui a déjà été déchiffré. */
async function unwrapAll(exportKey: Bytes, wrappedMasterKey: string, grant: KernelGrant): Promise<KernelKeys> {
  const masterKey = await withKey(await kek(exportKey, VAULT), (wrapping) => unwrapMasterKey(wrappedMasterKey, wrapping));
  const categories = new Map<KernelFolder, Bytes>();
  try {
    for (const { category, mode, wrappedKey } of grant.categories) {
      if (mode === 'INHERITED' && wrappedKey !== null) categories.set(category, await unwrapCategoryKey(wrappedKey, masterKey, category));
    }
  } catch (error) {
    eraseKeys({ masterKey, categories });
    throw error;
  }
  // Un de ces dossiers-là abîmé ne ferme pas le Kernel : le reste se lit.
  const kept: readonly { readonly folder: KernelFolder; readonly wrappedKey: string | null }[] = [{ folder: KERNEL_KEPT_FOLDER, wrappedKey: grant.keptKey }, ...grant.apart];
  for (const { folder, wrappedKey } of kept) {
    const key = wrappedKey === null ? null : await unwrapCategoryKey(wrappedKey, masterKey, folder).catch(() => null);
    if (key !== null) categories.set(folder, key);
  }
  return { masterKey, categories };
}

/**
 * Le coffre (conception § 3.2) : OPAQUE, AES-GCM et les routes, même règles que `KernelVaultModel` d'iOS et `KernelVault`
 * d'Android. Les clés et tout manifeste déchiffré vivent EN MÉMOIRE et s'effacent dès qu'on sort : écran quitté, onglet
 * masqué, compte changé, session échue, ou `kernel:state` venu d'ailleurs. Il n'y a pas de délai de verrouillage.
 */
export function createKernelVault(params: { readonly service: KernelService; readonly opaque: KernelOpaque; readonly deposits?: (host: KernelDepositHost) => KernelDepositRing; readonly alertPosition?: KernelAlertPositionSource; readonly now?: () => number }): KernelVault {
  const { service, opaque, alertPosition = NO_ALERT_POSITION } = params;
  const now = params.now ?? Date.now;
  const store = createStore<KernelVaultState>(() => INITIAL);
  const ring = createKernelKeyRing();
  const echoes = createOwnEchoes();
  const grace = createCategoryGrace();
  /** Un dossier lu avant que sa clé d'ajout ne soit prouvée se relit : ses ajouts s'ouvrent maintenant. */
  const proved = (folder: KernelFolder): void => {
    if ((store.getState().library.unreadable[folder]?.length ?? 0) > 0) void library.loadEntries(folder);
  };
  const deposits = params.deposits?.({ masterKey: ring.masterKey, categoryKey: ring.categoryKey, readable: () => ring.readable().filter((folder) => !isKernelSeparateFolder(folder)), proved }) ?? null;
  let isAway = false;
  let isReading = false;
  let isRetired = false;
  let settling = 0;
  let mustCloseOpaque = false;
  let working = 0;
  let lastRead = 0;
  /** Rouvert par le code du Kernel, en attente de son nouveau code : sa clé est là, l'écran ne le montre pas encore. */
  let recovering: KernelCodeFolder | null = null;

  const patch = (change: Partial<KernelVaultState>): void => store.setState(change);
  const isShown = (folder: KernelFolder): boolean => folder !== recovering && ring.isReadable(folder);
  const publishKeys = (): void => patch({ readable: ring.readable().filter(isShown), expiresAt: ring.expiresAt() });

  const busy = async <T>(work: () => Promise<T>): Promise<T> => {
    working += 1;
    patch({ isWorking: true });
    try {
      return await work();
    } finally {
      working -= 1;
      patch({ isWorking: working > 0 });
    }
  };

  /** Détruit ou mis en pause : aucune clé ne survit à un coffre qui n'est plus ouvert. */
  const follow = (status: KernelStatus): void => {
    const phase = phaseOf(status, ring.isOpen(), now());
    if (phase.kind !== 'open' && ring.isOpen()) void leave();
    store.setState((state) => ({ status, statusReads: state.statusReads + 1, phase }));
    deposits?.read(status);
  };

  /** Rend ce que cette lecture a appris. Doublée par une plus récente, elle ne s'affiche pas : elle rendrait l'état d'avant une création. */
  const readStatus = async (): Promise<{ readonly status: KernelStatus } | { readonly problem: KernelProblem }> => {
    if (isRetired) return { problem: 'locked' };
    const read = ++lastRead;
    // Hors d'une page sûre (http), le navigateur ne chiffre pas : le Kernel n'existe pas.
    if (globalThis.crypto?.subtle === undefined) {
      patch({ phase: { kind: 'unavailable' } });
      return { problem: 'unavailable' };
    }
    try {
      const status = await service.status();
      if (read === lastRead) follow(status);
      return { status };
    } catch (error) {
      const problem = problemOf(error);
      if (read !== lastRead) return { problem };
      if (problem === 'unavailable') {
        if (ring.isOpen()) void leave();
        patch({ phase: { kind: 'unavailable' } });
      } else store.setState(({ phase }) => (phase.kind === 'loading' || phase.kind === 'failed' ? { phase: { kind: 'failed', problem } } : {}));
      return { problem };
    }
  };
  const refresh = async (): Promise<void> => void (await readStatus());

  const revoke = (token: string): Promise<void> => service.lock(token).catch(() => undefined);

  /** Un code envoyé se conclut d'abord : couper son calcul laisserait chez la passerelle une ouverture interrompue, comptée. */
  const closeOpaque = (): void => {
    mustCloseOpaque = settling > 0;
    if (!mustCloseOpaque) opaque.close();
  };
  const settled = async <T>(work: () => Promise<T>): Promise<T> => {
    settling += 1;
    try {
      return await work();
    } finally {
      settling -= 1;
      if (settling === 0 && mustCloseOpaque) closeOpaque();
    }
  };

  /** Quitté des yeux ou changé ailleurs, un compte d'échecs peut dater : le pavé ne se rend qu'une fois l'état relu. */
  const doubt = (): void => store.setState(({ phase }) => (phase.kind === 'locked' ? { phase: { kind: 'loading' } } : {}));

  /** Efface toute clé et tout manifeste déchiffré ; rend le jeton à révoquer. */
  const forgetKeys = (): string | null => {
    const token = ring.forget();
    recovering = null;
    deposits?.forget();
    grace.reset();
    library.forget();
    apart.forget();
    alertPosition.forget();
    closeOpaque();
    store.setState(({ phase }) => ({ readable: [], expiresAt: null, library: EMPTY_LIBRARY, phase: phase.kind === 'open' || phase.kind === 'locked' ? { kind: 'loading' } : phase }));
    return token;
  };

  const leave = async (): Promise<void> => {
    const token = forgetKeys();
    if (token !== null) await revoke(token);
  };
  const lock = async (): Promise<void> => {
    await leave();
    await refresh();
  };

  /** Une session échue ici l'est peut-être pas là-bas : on SORT, révocation comprise. */
  const session = (): string => {
    const token = ring.session(now());
    if (token !== null) return token;
    if (ring.isOpen()) void lock();
    throw new KernelRefused({ kind: 'session-required' });
  };

  const masterKeyOf = (): Bytes => {
    const key = ring.masterKey();
    if (key === null) throw new KernelRefused({ kind: 'session-required' });
    return key;
  };
  const categoryKeyOf = (category: KernelFolder): Bytes => {
    const key = ring.categoryKey(category);
    if (key === null) throw new KernelCategoryClosed();
    return key;
  };

  const handle = (error: unknown): KernelProblem => {
    if (error instanceof KernelLeftDuringOperation) return 'locked';
    if (error instanceof KernelRefused && error.refusal.kind === 'session-required' && ring.isOpen()) void lock();
    return problemOf(error);
  };

  const servedCategory = (category: KernelFolder) => store.getState().status?.categories.find((row) => row.category === category);
  const servedApart = (folder: KernelFolder) => store.getState().status?.apart.find((row) => row.folder === folder);
  const mode = (category: KernelCodeFolder): KernelCategoryMode => (servedCategory(category) ?? servedApart(category))?.mode ?? 'INHERITED';
  const recoverable = (category: KernelCodeFolder): KernelRecoverable => (servedCategory(category) ?? servedApart(category))?.recoverable ?? null;

  const servedCount = (category: KernelFolder): number | null => (category === KERNEL_KEPT_FOLDER ? store.getState().status?.kept?.itemCount : (servedCategory(category) ?? servedApart(category))?.itemCount) ?? null;

  /** La passerelle garde la PREMIÈRE clé et la rend : la nôtre, ou celle qu'un autre appareil a posée. `false` : il a son propre code. */
  const ensureFolder = async (folder: KernelFolder, ask: (wrapped: string, token: string) => Promise<string | null>): Promise<boolean> => {
    if (ring.isReadable(folder)) return true;
    const startedAt = ring.epoch();
    const token = session();
    const held = await withKey(masterKeyOf(), async (masterKey) => {
      const inPlace = await ask(await withKey(randomKey(), (key) => wrapCategoryKey(key, masterKey, folder)), token);
      return inPlace === null ? null : unwrapCategoryKey(inPlace, masterKey, folder);
    });
    if (held === null) return false;
    const isAdded = await withKey(held, async (key) => ring.addCategory(startedAt, folder, key, ring.expiresAt() ?? 0));
    if (!isAdded) throw new KernelLeftDuringOperation();
    publishKeys();
    return true;
  };
  const ensureKept = async (): Promise<void> => void (await ensureFolder(KERNEL_KEPT_FOLDER, service.ensureKeptFolder));
  const ensureSeparate = (folder: KernelSeparateFolder): Promise<boolean> => ensureFolder(folder, (wrapped, token) => service.ensureSeparateFolder(folder, wrapped, token));

  const library = createKernelLibrary(service, {
    epoch: ring.epoch,
    isOpen: ring.isOpen,
    now,
    session,
    categoryKey: categoryKeyOf,
    isReadable: ring.isReadable,
    ensureKept,
    settleApart: () => apart.settle(),
    servedCount,
    state: () => store.getState().library,
    publish: (change) => store.setState((state) => ({ library: change(state.library) })),
    refresh,
    handle,
    working: busy,
    deposits,
  });

  const apart = createKernelApart(service, {
    epoch: ring.epoch,
    session,
    categoryKey: categoryKeyOf,
    status: () => store.getState().status,
    isReadable: ring.isReadable,
    isStale: library.isStale,
    ensureKept,
    ensureSeparate,
    refresh,
    handle,
    relocated: library.relocated,
    unsettled: library.unsettled,
    deposits,
  });

  const adopt = (startedAt: number, grant: KernelGrant, keys: KernelKeys): boolean => {
    const adoption = isAway || isRetired ? null : ring.adopt(startedAt, { token: grant.sessionToken, expiresAt: grant.expiresAt }, keys);
    eraseKeys(keys);
    if (adoption === null) return false;
    if (adoption.previous !== null) void revoke(adoption.previous);
    patch({ readable: ring.readable(), expiresAt: ring.expiresAt(), phase: { kind: 'open' }, createdWhileLeaving: false, creationUnconfirmed: false });
    deposits?.opened(grant, 'vault');
    return true;
  };

  // Création

  const propose = async (code: string, codeKind: KernelCodeKind, keys: KernelBirthKeys) => {
    const door: KernelCodeDoor = { category: null, key: keys.masterKey, masterKey: keys.masterKey };
    const registration = await opaque.startRegistration(code);
    const started = await service.setupStart(registration.request);
    const finished = await opaque.finishRegistration(code, registration.state, started.registrationResponse);
    const wrappedMasterKey = await withKey(finished.exportKey, (exportKey) => wrapDoor(door, exportKey));
    const categories = await Promise.all([...keys.categories].map(async ([category, key]) => ({ category, wrappedKey: await wrapCategoryKey(key, keys.masterKey, category) })));
    const proposal = { registrationRecord: finished.record, wrappedMasterKey, categories, epoch: started.epoch, codeKind };
    const login = await opaque.startLogin(code);
    const trial = await service.setupTrial(proposal, login.request);
    if (trial === null) return { proposal, proof: null };
    const proof = await proveDoor({ door, trial, code, state: login.state, opaque });
    await proveFolders(trial, keys.categories, keys.masterKey);
    return { proposal, proof };
  };

  const create = (code: string, codeKind: KernelCodeKind): Promise<KernelCreateOutcome> =>
    busy(async () => {
      if (isAway || isRetired) return 'failed';
      const startedAt = ring.epoch();
      const keys: KernelBirthKeys = { masterKey: randomKey(), categories: new Map(KERNEL_FOLDER_ORDER.map((category) => [category, randomKey()])) };
      const origin = newOrigin();
      let finishSent = false;
      try {
        const { proposal, proof } = await propose(code, codeKind, keys);
        if (ring.epoch() !== startedAt) return 'failed';
        echoes.expect('created', origin, now());
        finishSent = true;
        const grant = await service.setupFinish(proposal, origin, proof);
        const adopted = adopt(startedAt, grant, keys);
        if (!adopted) {
          await revoke(grant.sessionToken);
          patch({ createdWhileLeaving: true });
        }
        await refresh();
        return adopted ? 'created' : 'created-but-locked';
      } catch (error) {
        const lost = finishSent && mayHaveBeenApplied(error);
        if (!lost) echoes.cancel(origin);
        else patch({ creationUnconfirmed: !echoes.wasAbsorbed(origin) });
        return lost ? 'unconfirmed' : 'failed';
      } finally {
        eraseKeys(keys);
      }
    });

  // Ouverture

  const sharesPosition = (): boolean => store.getState().status?.alertPosition === true;
  const attemptPosition = (): SharedLocationFix | null => (sharesPosition() ? alertPosition.known() : null);

  /** Le code d'un dossier ne se compte pas (#26902), sauf devant une passerelle plus ancienne, qui le dit en taisant `recoverable`. */
  const isCountedOpening = ({ category, recover }: KernelOpening): boolean => category === null || recover || recoverable(category) === null;

  /** Un échec compté ailleurs peut avoir fait de cet essai le dernier : le code ne part que sur l'état lu à l'instant. */
  const heldBack = async (opening: KernelOpening): Promise<KernelUnlockOutcome | null> => {
    const read = await readStatus();
    if ('problem' in read) return { kind: 'failed', problem: read.problem };
    const phase = phaseOf(read.status, ring.isOpen(), now());
    if (phase.kind === 'paused') return { kind: 'paused', until: phase.until };
    if (phase.kind === 'destroyed') return { kind: 'destroyed' };
    return read.status.nextFailureDestroys && !opening.lastTryAccepted && isCountedOpening(opening) ? { kind: 'last-try' } : null;
  };

  /** Ce que l'essai a appris s'affiche sans attendre la relecture : manquée, elle ne tait ni une pause ni une destruction. */
  const outcomeOf = async (refusal: KernelRefusal): Promise<KernelUnlockOutcome> => {
    const { status } = store.getState();
    const learned = status === null ? null : statusAfter(status, refusal, now());
    if (learned !== null) follow(learned);
    const read = await readStatus();
    if (refusal.kind === 'attempt-in-progress' && refusal.until !== null && refusal.until > now()) {
      const { until, interrupted } = refusal;
      // La pause des ouvertures interrompues vient de l'état ; illisible, elle s'apprend du refus.
      if (interrupted && status !== null && 'problem' in read) follow({ ...status, unlockRetryAt: until });
      return { kind: 'waiting', until, interrupted };
    }
    if (refusal.kind === 'locked') return { kind: 'paused', until: refusal.until ?? now() + HOUR_MS };
    if (refusal.kind === 'destroyed') return { kind: 'destroyed' };
    if (refusal.kind !== 'wrong-code') return { kind: 'failed', problem: problemOf(new KernelRefused(refusal)) };
    const { failure } = refusal;
    if (failure.destroyed) return { kind: 'destroyed' };
    if (failure.lockedUntil !== null && failure.lockedUntil > now()) return { kind: 'paused', until: failure.lockedUntil };
    const plan = kernelAttemptsBeforeNextConsequence(failure.consecutiveFailures);
    const info: KernelLockInfo = {
      failures: failure.consecutiveFailures,
      attemptsBeforeNextConsequence: failure.attemptsBeforeNextConsequence,
      nextConsequenceIsDestroy: plan.consequence === 'destroy',
      nextPauseMs: plan.lockForMs,
      nextFailureDestroys: failure.nextFailureDestroys,
    };
    return { kind: 'wrong', info };
  };

  const openCategory = async (startedAt: number, grant: KernelGrant, exportKey: Bytes, category: KernelCodeFolder): Promise<boolean> => {
    const isApart = isKernelSeparateFolder(category);
    const wrapped = (isApart ? grant.apart.find(({ folder }) => folder === category) : grant.categories.find((row) => row.category === category))?.wrappedKey ?? null;
    if (wrapped === null) return false;
    const key = await withKey(masterKeyOf(), async (masterKey) =>
      withKey(await ownCategoryWrappingKey(masterKey, exportKey, category), (wrapping) => unwrapCategoryKey(wrapped, wrapping, category)),
    );
    const added = await withKey(key, async (opened) => ring.addCategory(startedAt, category, opened, grant.expiresAt));
    if (added) {
      publishKeys();
      // Rien ne s'ajoute directement dans un dossier à part : il n'a pas de clé d'ajout sans code.
      if (!isApart) deposits?.opened(grant, 'folder');
    }
    return added;
  };

  /** La copie s'ouvre avec la clé maîtresse que ce coffre tient déjà : le code tapé n'a servi qu'à la faire rendre. */
  const openRecovered = async (startedAt: number, grant: KernelGrant, category: KernelCodeFolder): Promise<boolean> => {
    const { recovery, epoch } = grant;
    if (recovering !== category) endRecovery();
    if (recovery === null || recovery.folder !== category || epoch === null) throw new KernelNotRecoverable();
    const key = await withKey(masterKeyOf(), (masterKey) =>
      openRecoveryKey(recovery.recoveryKey, masterKey, category, epoch).catch(() => {
        throw new KernelNotRecoverable();
      }),
    );
    const added = await withKey(key, async (opened) => {
      recovering = category;
      return ring.addCategory(startedAt, category, opened, grant.expiresAt);
    });
    if (!added) {
      recovering = null;
      return false;
    }
    publishKeys();
    if (!isKernelSeparateFolder(category)) deposits?.opened(grant, 'folder');
    return true;
  };

  /** Un dossier posé avant #26902, ou par une app plus ancienne, reçoit sa copie à sa première ouverture. Manquée, elle attend la suivante. */
  const keepRecovery = async (grant: KernelGrant, category: KernelCodeFolder): Promise<void> => {
    const { epoch } = grant;
    if (grant.recoverable !== false || epoch === null) return;
    const wrappedKey = [...grant.categories.map((row) => ({ folder: row.category, wrappedKey: row.wrappedKey })), ...grant.apart].find(({ folder }) => folder === category)?.wrappedKey ?? null;
    if (wrappedKey === null) return;
    try {
      const recoveryKey = await withKey(masterKeyOf(), (masterKey) => withKey(categoryKeyOf(category), (key) => sealRecoveryKey(key, masterKey, category, epoch)));
      await service.keepRecoveryKey({ folder: category, wrappedKey, recoveryKey }, session());
    } catch {
      // Le dossier est ouvert : ce confort-là ne dérange personne.
    }
  };

  const openWith = async (startedAt: number, grant: KernelGrant, exportKey: Bytes, { category, recover }: KernelOpening): Promise<boolean> => {
    if (category !== null && recover) return openRecovered(startedAt, grant, category);
    if (category !== null) return openCategory(startedAt, grant, exportKey, category);
    if (grant.wrappedMasterKey === null) return false;
    return adopt(startedAt, grant, await unwrapAll(exportKey, grant.wrappedMasterKey, grant));
  };

  /**
   * Un code parti chez la passerelle va TOUJOURS à son terme, même si on sort pendant le calcul : le finir ou le déclarer
   * faux, puis révoquer la session obtenue sans rien en adopter. Sinon elle compterait une ouverture interrompue, et la
   * troisième ferme le Kernel. Une réponse illisible n'est ni l'un ni l'autre : elle ne se déclare jamais fausse.
   */
  const tryCode = (code: string, opening: KernelOpening): Promise<KernelUnlockOutcome> =>
    busy(() =>
      settled(async () => {
        const outcome = await openWithCode(code, opening);
        // Le code était juste, et une panne a rendu sa place : rien n'est compté, l'ouverture entière se refait, une fois.
        return outcome === 'attempt-lost' ? orSilent(await openWithCode(code, opening)) : outcome;
      }),
    );
  const unlock: KernelVault['unlock'] = (code, category = null, { lastTryAccepted = false } = {}) => tryCode(code, { category, recover: false, lastTryAccepted });
  const recoverFolder: KernelVault['recoverFolder'] = (code, category, { lastTryAccepted = false } = {}) => tryCode(code, { category, recover: true, lastTryAccepted });
  const orSilent = (opening: KernelUnlockOutcome | 'attempt-lost'): KernelUnlockOutcome => (opening === 'attempt-lost' ? { kind: 'failed', problem: 'no-answer' } : opening);

  const openWithCode = async (code: string, opening: KernelOpening): Promise<KernelUnlockOutcome | 'attempt-lost'> => {
    const left: KernelUnlockOutcome = { kind: 'failed', problem: 'locked' };
    if (isAway || isRetired) return left;
    const startedAt = ring.epoch();
    const hasLeft = (): boolean => ring.epoch() !== startedAt;
    const { category, recover } = opening;
    const held = category === null ? null : ring.session(now());
    // Rouvrir un dossier se fait dans la session tenue : sans elle, la clé maîtresse n'est plus là pour ouvrir la copie.
    if (recover && held === null) return left;
    let orphan: string | null = null;
    let copyOf: KernelGrant | null = null;
    try {
      const [refused, login] = await Promise.all([heldBack(opening), opaque.startLogin(code)]);
      if (refused !== null) return refused;
      if (hasLeft()) return left;
      const started = await service.unlockStart(recover ? VAULT : (category ?? VAULT), login.request, held);
      const done = await opaque.finishLogin(code, login.state, started.loginResponse);
      if (done === null) {
        const refusal = await service.unlockAbort(started.loginId, attemptPosition());
        return hasLeft() ? left : outcomeOf(refusal);
      }
      const opened = await withKey(done.exportKey, async (exportKey) => {
        const grant = await service.unlockFinish(started.loginId, done.finishRequest, held, { position: attemptPosition(), ...(recover && category !== null ? { recover: category } : {}) });
        orphan = grant.sessionToken === held ? null : grant.sessionToken;
        const isOpened = !hasLeft() && (await openWith(startedAt, grant, exportKey, opening));
        if (isOpened && category !== null && !recover) copyOf = grant;
        return isOpened;
      });
      if (opened) {
        orphan = null;
        store.setState(({ codesAccepted }) => ({ codesAccepted: codesAccepted + 1 }));
      }
      if (copyOf !== null && category !== null && !hasLeft()) await keepRecovery(copyOf, category);
      if (!hasLeft()) await refresh();
      if (opened) convertDeposits();
      return opened ? { kind: 'opened' } : left;
    } catch (error) {
      if (hasLeft()) return left;
      if (error instanceof KernelRefused && error.refusal.kind === 'attempt-lost') return 'attempt-lost';
      return error instanceof KernelRefused ? outcomeOf(error.refusal) : { kind: 'failed', problem: problemOf(error) };
    } finally {
      if (orphan !== null) await revoke(orphan);
    }
  };

  const asksCodeOnAdd = (): boolean => deposits?.asksCode() === true || store.getState().status?.deposit?.requiresCode === true;

  /** Une passe par ouverture. Le code exigé à chaque ajout, une garde n'envoie rien de plus : la passe attend un écran. */
  const convertDeposits = (): void => {
    if ((store.getState().status?.deposit?.unconverted ?? 0) > 0 && (isReading || !asksCodeOnAdd())) void deposits?.convert();
  };

  // Codes

  const finishChange = async (change: KernelCodeChange, reason: string, options: { readonly session: string; readonly proof: KernelCodeProof | null; readonly codeKind: KernelCodeKind | null }) => {
    // Sortir du Kernel pendant l'essai l'arrête là : l'ancien code reste.
    if (ring.session(now()) !== options.session) throw new KernelLeftDuringOperation();
    const origin = newOrigin();
    echoes.expect(reason, origin, now());
    try {
      await service.codeFinish(change, { ...options, origin });
    } catch (error) {
      echoes.cancel(origin);
      throw error;
    }
  };

  /** Le nouveau code ouvre une fois AVANT d'être posé (#26067) : s'il n'ouvre pas, l'ancien reste. */
  const pose = async (door: KernelCodeDoor, code: string, codeKind: KernelCodeKind | null): Promise<void> => {
    const token = session();
    const registration = await opaque.startRegistration(code);
    const response = await service.codeStart(doorTarget(door), registration.request, token);
    const finished = await opaque.finishRegistration(code, registration.state, response);
    const wrappedKey = await withKey(finished.exportKey, (exportKey) => wrapDoor(door, exportKey));
    const epoch = store.getState().status?.vault?.epoch ?? null;
    // Le code du Kernel pourra remplacer celui-ci s'il s'oublie (#26902). Sans copie, la passerelle efface l'ancienne.
    const copy = door.category === null || epoch === null ? {} : { recoveryKey: await sealRecoveryKey(door.key, door.masterKey, door.category, epoch) };
    const change: KernelCodeChange = { target: doorTarget(door), mode: doorMode(door), registrationRecord: finished.record, wrappedKey, ...copy };
    const login = await opaque.startLogin(code);
    const trial = await service.codeTrial(change, login.request, token);
    const proof = trial === null ? null : await proveDoor({ door, trial, code, state: login.state, opaque });
    await finishChange(change, door.category === null ? 'code-changed' : 'category-code-changed', { session: token, proof, codeKind });
  };

  const attempt = (work: () => Promise<void>): Promise<KernelProblem | null> =>
    busy(async () => {
      const startedAt = ring.epoch();
      try {
        await work();
        await refresh();
        return null;
      } catch (error) {
        // Le refus d'une session quittée depuis ne referme pas celle qu'on a rouverte.
        if (ring.epoch() !== startedAt) return error instanceof KernelLeftDuringOperation ? 'locked' : problemOf(error);
        return handle(error);
      }
    });

  const changeVaultCode = (code: string, codeKind: KernelCodeKind) =>
    attempt(() => withKey(masterKeyOf(), (masterKey) => pose({ category: null, key: masterKey, masterKey }, code, codeKind)));

  const poseOwn = (code: string, category: KernelCodeFolder) => (): Promise<void> =>
    withKey(masterKeyOf(), (masterKey) => withKey(categoryKeyOf(category), (key) => pose({ category, key, masterKey }, code, null)));

  const returnOwn = (category: KernelCodeFolder) => async (): Promise<void> => {
    const token = session();
    const { change, proof } = await withKey(masterKeyOf(), (masterKey) =>
      withKey(categoryKeyOf(category), async (key) => {
        const wrapped: KernelCodeChange = { target: category, mode: 'INHERITED', registrationRecord: null, wrappedKey: await wrapCategoryKey(key, masterKey, category) };
        const trial = await service.codeTrial(wrapped, '', token);
        return { change: wrapped, proof: trial === null ? null : await proveReturned(trial, category, key, masterKey) };
      }),
    );
    await finishChange(change, 'category-code-changed', { session: token, proof, codeKind: null });
  };

  const closeCategories = (categories: readonly KernelCodeFolder[]): void => {
    ring.close(categories);
    apart.closed(categories);
    library.forgetFolders(categories);
    deposits?.followFolders();
    store.setState(({ library: { entries, listing, failed, unreadable } }) => ({
      library: {
        unreadable: Object.fromEntries(Object.entries(unreadable).filter(([category]) => !categories.some((closed) => closed === category))),
        entries: Object.fromEntries(Object.entries(entries).filter(([category]) => !categories.some((closed) => closed === category))),
        listing: listing.filter((category) => !categories.some((closed) => closed === category)),
        failed: Object.fromEntries(Object.entries(failed).filter(([category]) => !categories.some((closed) => closed === category))),
      },
    }));
    publishKeys();
  };

  /** Le code se pose sur un dossier encore vide ; ce qui est déjà gardé de ce genre s'y range ensuite. */
  const setApartCode = async (code: string, folder: KernelSeparateFolder): Promise<KernelProblem | null> => {
    const startedAt = ring.epoch();
    grace.hold(folder);
    const problem = await attempt(async () => {
      if (!(await ensureSeparate(folder))) {
        await refresh();
        throw new KernelCategoryClosed();
      }
      await poseOwn(code, folder)();
    });
    // Quitté pendant l'envoi : le code est peut-être posé, sa clé ne revient pas en mémoire.
    if (ring.epoch() !== startedAt || !ring.isReadable(folder)) return problem;
    if (problem === null) await library.loadReadable();
    // L'état relu peut manquer ou dater : le dossier se referme sans l'attendre.
    if (ring.epoch() === startedAt) grace.closeSoon(folder, now());
    return problem;
  };

  const removeApartCode = async (folder: KernelSeparateFolder): Promise<KernelProblem | null> => {
    const startedAt = ring.epoch();
    grace.hold(folder);
    const problem = await attempt(async () => {
      await apart.empty(folder);
      await returnOwn(folder)();
      closeCategories([folder]);
    });
    if (ring.epoch() !== startedAt) return problem;
    await library.loadReadable();
    if (ring.epoch() === startedAt && problem !== null && ring.isReadable(folder)) grace.closeSoon(folder, now());
    return problem;
  };

  /** Conclue, la reprise d'un dossier au code oublié le montre ; refusée, elle attend un autre choix. */
  const concluding = async (category: KernelCodeFolder, change: Promise<KernelProblem | null>): Promise<KernelProblem | null> => {
    const problem = await change;
    if (problem === null && recovering === category) {
      recovering = null;
      publishKeys();
    }
    return problem;
  };
  const setOwnCode = (code: string, category: KernelCodeFolder) => concluding(category, isKernelCategory(category) ? attempt(poseOwn(code, category)) : setApartCode(code, category));
  const removeOwnCode = (category: KernelCodeFolder) => concluding(category, isKernelCategory(category) ? attempt(returnOwn(category)) : removeApartCode(category));

  const endRecovery = (): void => {
    if (recovering === null) return;
    const folder = recovering;
    recovering = null;
    closeCategories([folder]);
  };

  return {
    store,
    library,
    deposits,
    asksCodeOnAdd,
    /** Un autre appareil a tranché entre-temps : son choix s'affiche, celui-ci ne repart pas. */
    setCodeOnAdd: (required) =>
      attempt(async () => {
        if (deposits === null || required === asksCodeOnAdd()) return;
        session();
        const origin = newOrigin();
        echoes.expect('deposit-setting-changed', origin, now());
        try {
          await deposits.requireCode(required, store.getState().status?.deposit ?? null, origin);
        } catch (error) {
          echoes.cancel(origin);
          if (!(error instanceof KernelRefused) || error.refusal.kind !== 'deposit-setting-conflict') throw error;
        }
      }),
    async setAlertPosition(enabled) {
      if (enabled && !(await alertPosition.authorize())) return 'position-refused';
      if (!enabled) alertPosition.forget();
      return attempt(async () => {
        await service.setAlertPosition(enabled, session());
        // La passerelle l'a accepté : ce choix vaut, que la relecture revienne ou non.
        store.setState(({ status }) => (status === null ? {} : { status: { ...status, alertPosition: enabled } }));
      });
    },
    refusesPosition: alertPosition.isRefused,
    prepareAttempt() {
      if (sharesPosition()) void alertPosition.prepare().catch(() => undefined);
    },
    reads(isScreen) {
      isReading = isScreen;
    },
    now,
    mode,
    isReadable: isShown,
    mayKeep: (category) => (category === KERNEL_KEPT_FOLDER ? ring.isOpen() : isShown(category)),
    recoverable,
    recoverFolder,
    endRecovery,
    refresh,
    create,
    unlock,
    leave,
    lock,
    retire() {
      isRetired = true;
      void leave();
    },
    hidden() {
      isAway = true;
      if (ring.isOpen() || working > 0) void lock();
      else doubt();
    },
    shown() {
      isAway = false;
      doubt();
      void refresh();
    },
    stateChanged(news) {
      if (news !== null && echoes.absorb(news.reason, news.origin, now())) {
        if (news.reason === 'created') patch({ creationUnconfirmed: false });
        return;
      }
      void lock();
    },
    tick() {
      const until = ring.expiresAt();
      if (until !== null && until <= now()) return void lock();
      const expired = grace.takeExpired(now());
      if (expired.length > 0) closeCategories(expired);
      const { phase, status } = store.getState();
      if (phase.kind !== 'paused' || phase.until > now() || status === null) return;
      patch({ phase: phaseOf(status, ring.isOpen(), now()) });
      void refresh();
    },
    categoryEntered: grace.entered,
    categoryLeft(category) {
      grace.left(category, now(), mode(category) === 'OWN_CODE' && isShown(category));
    },
    nextGraceDeadline: grace.nextDeadline,
    changeVaultCode,
    setOwnCode,
    removeOwnCode,
    async applyOwnCodes(codes) {
      const remaining = new Map(codes);
      for (const [category, code] of codes) {
        if (ring.isOpen() && (await setOwnCode(code, category)) === null) remaining.delete(category);
      }
      if (remaining.size === 0) return remaining;
      // Une réponse perdue ne dit pas que le code n'est pas posé : seule la passerelle le sait.
      await refresh();
      return new Map([...remaining].filter(([category]) => mode(category) !== 'OWN_CODE'));
    },
    async attempts() {
      try {
        return { kind: 'rows', rows: await service.attempts(session()) };
      } catch (error) {
        return { kind: 'failed', problem: handle(error) };
      }
    },
    destroy: (accountPassword) =>
      attempt(async () => {
        await service.destroy(accountPassword);
        forgetKeys();
      }),
    accountHasPassword: () => service.accountHasPassword().catch(() => null),
  };
}
