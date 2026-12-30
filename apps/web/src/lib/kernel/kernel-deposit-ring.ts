import type { KernelDepositPair, KernelDepositSettingReply, KernelDepositStatus, KernelUnconvertedDeposit } from '@meeshy/shared/types/kernel-deposit';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { sameBytes, wipe, type Bytes } from './bytes';
import { withKey } from './kernel-code-door';
import type { KernelDepositBox } from './kernel-deposit-box';
import {
  depositVaultOf,
  generateDepositPair,
  openConvertedKey,
  openSealedDek,
  proveDepositPair,
  sealConvertedKey,
  sealDepositSetting,
  type KernelDepositVault,
  type KernelFolderPair,
  type KernelProvenDepositKey,
} from './kernel-deposit-crypto';
import { entering, forgettingFolder, forgettingKeys, hardening, nextSettingVersion, pinning, reading, settingAtOpening, withdrew, type KernelDepositPin, type KernelDepositPins } from './kernel-deposit-pin';
import { DEPOSIT_BATCH, type KernelConvertedDeposit, type KernelDepositKeeping } from './kernel-deposit-service';
import { unwrapItemKey } from './kernel-crypto';
import { KernelLeftDuringOperation } from './kernel-laws';
import { KernelRefused } from './kernel-refusal';
import type { KernelFolder, KernelGrant, KernelItemRow, KernelStatus } from './kernel-wire';

/** Les clés que le coffre tient À CET INSTANT, en copies à effacer ; `null` : refermé. */
export type KernelDepositHost = {
  readonly masterKey: () => Bytes | null;
  readonly categoryKey: (folder: KernelFolder) => Bytes | null;
  readonly readable: () => readonly KernelFolder[];
  /** La clé d'ajout d'un dossier vient d'être prouvée : ce qu'elle ouvre n'est plus illisible. */
  readonly proved: (folder: KernelFolder) => void;
};

export type KernelDepositRingState = {
  /** « Demander le code à chaque ajout », tel que ce navigateur s'en souvient. */
  readonly requiresCode: boolean;
  /** Le réglage s'écrit sous la clé maîtresse d'un coffre qu'on a reconnu. */
  readonly canChangeSetting: boolean;
};

export type KernelDepositRing = {
  readonly store: StoreApi<KernelDepositRingState>;
  /** Relu dans la mémoire du navigateur : l'ajout sans code et les autres onglets l'écrivent aussi. */
  asksCode(): boolean;
  /** Une ouverture : le coffre, ou un dossier à code propre par-dessus. Ses clés sont déjà tenues ; rien ne l'attend. */
  opened(grant: KernelGrant, opens: 'vault' | 'folder'): void;
  /** Un état relu, coffre ouvert ou non : il efface et durcit, il ne relâche jamais. */
  read(status: KernelStatus): void;
  /** Le coffre se ferme : rien ne reste en mémoire, et ce qui est en vol n'épingle ni ne convertit plus rien. */
  forget(): void;
  /** Des clés de dossier viennent de s'effacer : les leurs aussi. */
  followFolders(): void;
  /** Ce qui prépare le prochain ajout, borné ; `null` : rien n'est en route. */
  settling(): Promise<void> | null;
  /** Retire ce que le Kernel fermé n'a pas pu retirer ; un échec reste dû. `true` : quelque chose est parti. */
  withdraw(remove: (itemId: string) => Promise<void>): Promise<boolean>;
  /** Ceux dont le retrait est encore dû : ils ne se rangent nulle part. */
  owed(): readonly string[];
  /** Remet sous la clé de leur dossier les éléments ajoutés sans code, page après page. */
  convert(): Promise<void>;
  /** La DEK d'une ligne, ajoutée avec ou sans le code ; à effacer. */
  itemKey(row: KernelItemRow, folderKey: Bytes): Promise<Bytes>;
  /** Cet appareil peut-il dire d'un ajout de ce dossier qu'il est illisible ? */
  canJudge(folder: KernelFolder): boolean;
  discard(rows: readonly KernelItemRow[], session: string): Promise<void>;
  requireCode(required: boolean, above: KernelDepositStatus | null, origin: string): Promise<void>;
};

export type KernelDepositRingDeps = {
  readonly service: KernelDepositKeeping;
  readonly box: () => Promise<KernelDepositBox>;
  readonly pins: KernelDepositPins;
  readonly account: string;
  readonly patienceMs?: number;
};

/** `trusted` faux : le serveur donne un autre nom au coffre dont on se souvient. Rien ne s'épingle ni ne s'écrit. */
type Opening = { readonly session: string; readonly vault: KernelDepositVault; readonly trusted: boolean };

const SETTLING_MS = 3_000;
const isFolderPair = (pair: KernelDepositPair, folder: KernelFolder): pair is KernelFolderPair => pair.folder === folder;
const isSamePair = (a: KernelDepositPair, b: KernelDepositPair): boolean => a.keyId === b.keyId && a.publicKey === b.publicKey && a.sealedPrivateKey === b.sealedPrivateKey;

/**
 * L'ajout sans code, vu d'un coffre OUVERT (#25160), même règles que `KernelDepositRing` d'iOS : prouver les clés de dépôt
 * servies, les épingler, en donner une aux dossiers qui n'en ont pas, et remettre sous la clé de leur dossier les éléments
 * ajoutés sans code. Tout s'y fait À CÔTÉ de ce pour quoi on a ouvert : rien ici ne fait échouer ni attendre une ouverture.
 */
export function createKernelDepositRing(deps: KernelDepositRingDeps, host: KernelDepositHost): KernelDepositRing {
  const { service, box, pins, account } = deps;
  const store = createStore<KernelDepositRingState>(() => ({ requiresCode: pins.pin(account)?.setting?.requiresCode === true, canChangeSetting: false }));
  const keys = new Map<KernelFolder, KernelProvenDepositKey>();
  /** La paire servie a raté la preuve : elle ne se remplace pas, le dossier reste sur le code. */
  const refused = new Set<KernelFolder>();
  /** Cette ouverture a déjà offert une paire. */
  const offered = new Set<KernelFolder>();
  let opening: Opening | null = null;
  let isOpen = false;
  let isAvailable = false;
  let generation = 0;
  let proofs: Promise<void> = Promise.resolve();
  let offers: Promise<void> = Promise.resolve();
  let underWay = 0;
  /** Des paires servies se prouvent : rien ne s'offre à un dossier qui en a peut-être déjà une. */
  let proving = 0;

  const edit = (change: (pin: KernelDepositPin) => KernelDepositPin): void => {
    const requiresCode = pins.edit(account, change).setting?.requiresCode === true;
    if (requiresCode !== store.getState().requiresCode) store.setState({ requiresCode });
  };

  const alongside = (previous: Promise<void>, work: () => Promise<void>): Promise<void> => {
    underWay += 1;
    return previous
      .then(work)
      .catch(() => undefined)
      .finally(() => {
        underWay -= 1;
      });
  };

  const drop = (folder: KernelFolder): void => {
    wipe(keys.get(folder)?.privateKey);
    keys.delete(folder);
  };

  /** Le réglage servi, jugé sous la clé maîtresse. Un autre onglet a pu changer la mémoire entre-temps : on juge de nouveau. */
  const judgeSetting = async (served: KernelDepositSettingReply, vault: KernelDepositVault, startedAt: number): Promise<{ readonly trusted: boolean } | null> => {
    for (let tries = 0; tries < 3; tries += 1) {
      const masterKey = host.masterKey();
      if (masterKey === null || generation !== startedAt) return null;
      const memory = pins.pin(account)?.setting ?? null;
      const verdict = await withKey(masterKey, (key) => settingAtOpening(served, vault, memory, key));
      if (generation !== startedAt) return null;
      if (JSON.stringify(pins.pin(account)?.setting ?? null) !== JSON.stringify(memory)) continue;
      edit((pin) => ({ ...pin, setting: verdict.memory }));
      return { trusted: verdict.trustsTheVault };
    }
    edit(hardening);
    return { trusted: false };
  };

  const prove = async (engine: KernelDepositBox, pair: KernelDepositPair, folder: KernelFolder, vault: KernelDepositVault, startedAt: number): Promise<void> => {
    const folderKey = host.categoryKey(folder);
    if (folderKey === null) return;
    const proven = await withKey(folderKey, async (key) => (isFolderPair(pair, folder) ? proveDepositPair(engine, pair, vault, key) : null)).catch(() => null);
    if (generation !== startedAt) return wipe(proven?.privateKey);
    drop(folder);
    if (proven === null) {
      refused.add(folder);
      return edit((pin) => forgettingFolder(pin, folder));
    }
    refused.delete(folder);
    edit((pin) => pinning(pin, proven));
    if (!host.readable().includes(folder)) return wipe(proven.privateKey);
    keys.set(folder, proven);
    host.proved(folder);
  };

  /** La passerelle garde la PREMIÈRE paire d'un dossier et la rend : la nôtre, ou celle d'un autre appareil, à prouver. */
  const offer = async (folder: KernelFolder, { vault, session }: Opening, startedAt: number): Promise<void> => {
    const engine = await box();
    const folderKey = host.categoryKey(folder);
    if (folderKey === null || generation !== startedAt || store.getState().requiresCode) return;
    offered.add(folder);
    const { pair, key } = await withKey(folderKey, (held) => generateDepositPair(engine, folder, vault, held));
    wipe(key.privateKey);
    if (generation !== startedAt) return;
    try {
      const held = await service.writeKey(pair, session);
      if (generation !== startedAt) return;
      if (host.readable().includes(folder)) await prove(engine, held, folder, vault, startedAt);
      else if (isSamePair(held, pair)) edit((pin) => pinning(pin, { vault, folder, publicKey: pair.publicKey }));
    } catch (error) {
      if (generation === startedAt && error instanceof KernelRefused && error.refusal.kind === 'deposit-code-required') edit(hardening);
    }
  };

  /** Seulement si la passerelle annonce l'ajout sans code : fermé, aucune paire n'est tirée et rien ne se télécharge. */
  const provision = (): void => {
    const current = opening;
    if (current === null || proving > 0 || !current.trusted || !isAvailable || store.getState().requiresCode) return;
    const missing = host.readable().filter((folder) => !keys.has(folder) && !refused.has(folder) && !offered.has(folder));
    if (missing.length === 0) return;
    const startedAt = generation;
    offers = alongside(offers, async () => {
      for (const folder of missing) {
        if (keys.has(folder) || refused.has(folder) || offered.has(folder)) continue;
        await offer(folder, current, startedAt).catch(() => undefined);
      }
    });
  };

  const adopt = async (grant: KernelGrant, startedAt: number): Promise<void> => {
    if (grant.deposit === null || generation !== startedAt) return;
    const vault = depositVaultOf(grant);
    if (vault === null) return edit(forgettingKeys);
    const judged = await judgeSetting(grant.deposit, vault, startedAt);
    if (judged === null) return;
    edit((pin) => entering(pin, vault));
    opening = { session: grant.sessionToken, vault, trusted: judged.trusted };
    store.setState({ canChangeSetting: judged.trusted });
    if (!judged.trusted) return;
    if (grant.deposit.keys.length === 0) return;
    const engine = await box();
    for (const pair of grant.deposit.keys) await prove(engine, pair, pair.folder as KernelFolder, vault, startedAt);
  };

  const convertedOf = async (engine: KernelDepositBox, row: KernelUnconvertedDeposit): Promise<{ readonly item: KernelConvertedDeposit } | { readonly unreadable: string } | null> => {
    const folder = row.folder as KernelFolder;
    const depositKey = keys.get(folder);
    const folderKey = host.categoryKey(folder);
    if (depositKey === undefined || folderKey === null) return null;
    return withKey(folderKey, async (held) => {
      const dek = await openSealedDek(engine, depositKey, { sealed: row.depositSeal, keyId: row.depositKeyId, clientItemId: row.clientItemId }).catch(() => null);
      if (dek === null) return row.unreadable || keys.get(folder) !== depositKey ? null : { unreadable: row.id };
      return withKey(dek, async (key) => {
        // La passerelle efface le sceau d'origine en échange de l'enveloppe : chacune se ROUVRE avant de partir.
        const wrappedDek = await sealConvertedKey(key, held, row.clientItemId);
        const isSound = await withKey(await openConvertedKey(wrappedDek, held, row.clientItemId), async (reopened) => sameBytes(reopened, key));
        return isSound ? { item: { id: row.id, wrappedDek } } : null;
      }).catch(() => null);
    });
  };

  return {
    store,
    asksCode: () => store.getState().requiresCode || pins.pin(account)?.setting?.requiresCode === true,
    canJudge: (folder) => keys.has(folder) || refused.has(folder),
    opened(grant, opens) {
      if (opens === 'vault') this.forget();
      isOpen = true;
      const startedAt = generation;
      proving += 1;
      proofs = alongside(proofs, () =>
        adopt(grant, startedAt).finally(() => {
          proving -= 1;
          provision();
        }),
      );
    },
    read(status) {
      edit((pin) => reading(pin, status));
      isAvailable = status.deposit?.available === true;
      provision();
    },
    forget() {
      generation += 1;
      isOpen = false;
      opening = null;
      [...keys.keys()].forEach(drop);
      refused.clear();
      offered.clear();
      if (store.getState().canChangeSetting) store.setState({ canChangeSetting: false });
    },
    followFolders() {
      const held = host.readable();
      [...keys.keys()].filter((folder) => !held.includes(folder)).forEach(drop);
    },
    settling() {
      if (underWay === 0 || !isOpen) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((done) => {
        timer = setTimeout(done, deps.patienceMs ?? SETTLING_MS);
      });
      const work = proofs.then(() => offers);
      return Promise.race([work, late]).finally(() => clearTimeout(timer));
    },
    async withdraw(remove) {
      const due = pins.pin(account)?.withdrawals ?? [];
      const isGone = (itemId: string): Promise<boolean> => remove(itemId).then(() => true, (error: unknown) => error instanceof KernelRefused && error.refusal.kind === 'server' && error.refusal.status === 404);
      const answers = await Promise.all(due.map(async (itemId) => ({ itemId, gone: await isGone(itemId) })));
      const gone = answers.filter((answer) => answer.gone).map(({ itemId }) => itemId);
      if (gone.length > 0) edit((pin) => withdrew(pin, gone));
      return gone.length > 0;
    },
    owed: () => pins.pin(account)?.withdrawals ?? [],
    async convert() {
      const startedAt = generation;
      await proofs;
      const current = opening;
      const isHere = (): boolean => generation === startedAt;
      if (current === null || !current.trusted || !isHere() || keys.size === 0) return;
      try {
        const engine = await box();
        let after: string | null = null;
        while (isHere()) {
          const page: readonly KernelUnconvertedDeposit[] = await service.unconverted(after, current.session);
          const last = page.at(-1)?.id;
          if (!isHere() || last === undefined || last === after) return;
          const judged = (await Promise.all(page.map((row) => convertedOf(engine, row).catch(() => null)))).filter((row) => row !== null);
          if (!isHere()) return;
          const items = judged.flatMap((row) => ('item' in row ? [row.item] : []));
          const unreadable = judged.flatMap((row) => ('unreadable' in row ? [row.unreadable] : []));
          if (items.length + unreadable.length > 0) await service.convert(items, unreadable, current.session);
          after = last;
        }
      } catch {
        // Ce qui attend sera remis sous la clé du dossier à la prochaine ouverture.
      }
    },
    async itemKey(row, folderKey) {
      if (!row.isDeposit) return unwrapItemKey(row.wrappedDek, folderKey, row.clientItemId);
      if (row.wrappedDek !== '') return openConvertedKey(row.wrappedDek, folderKey, row.clientItemId);
      await proofs;
      const depositKey = keys.get(row.category);
      if (depositKey === undefined || row.depositSeal === null || row.depositKeyId === null) throw new Error('kernel deposit: no proven key');
      return openSealedDek(await box(), depositKey, { sealed: row.depositSeal, keyId: row.depositKeyId, clientItemId: row.clientItemId });
    },
    async discard(rows, session) {
      for (let at = 0; at < rows.length; at += DEPOSIT_BATCH) {
        const batch = rows.slice(at, at + DEPOSIT_BATCH);
        const unmarked = batch.filter(({ unreadable }) => !unreadable).map(({ id }) => id);
        if (unmarked.length > 0) await service.convert([], unmarked, session);
        await service.discard(batch.map(({ id }) => id), session);
      }
    },
    async requireCode(required, above, origin) {
      const current = opening;
      const masterKey = host.masterKey();
      if (current === null || !current.trusted || masterKey === null) {
        wipe(masterKey);
        throw new KernelLeftDuringOperation();
      }
      const startedAt = generation;
      const version = nextSettingVersion(pins.pin(account)?.setting ?? null, above);
      const settingSeal = await withKey(masterKey, (key) => sealDepositSetting({ ...current.vault, version, mode: required ? 'CODE_REQUIRED' : 'ALLOWED' }, key));
      if (generation !== startedAt) throw new KernelLeftDuringOperation();
      const learn = async (served: KernelDepositSettingReply): Promise<void> => {
        // Coffre refermé entre-temps, plus rien ne se vérifie : seul un durcissement se retient.
        if ((await judgeSetting(served, current.vault, startedAt)) === null) return served.requiresCode ? edit(hardening) : undefined;
        offered.clear();
        provision();
      };
      try {
        await learn(await service.writeSetting({ requiresCode: required, settingSeal, version, origin }, current.session));
      } catch (error) {
        // Un autre appareil a tranché : son choix s'apprend, celui-ci ne repart pas.
        if (!(error instanceof KernelRefused) || error.refusal.kind !== 'deposit-setting-conflict') throw error;
        await learn(error.refusal.held);
        throw error;
      }
    },
  };
}
