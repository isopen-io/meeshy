import type { Bytes } from './bytes';
import { withKey } from './kernel-code-door';
import { cipherSize, MAX_PLAIN_SIZE, partCount, sealManifest, sealPart } from './kernel-crypto';
import type { KernelDepositBox } from './kernel-deposit-box';
import { decideDeposit, pinnedKeyIds, sealUnder, type KernelDepositDecision } from './kernel-deposit-gate';
import { hardening, reading, type KernelDepositPin, type KernelDepositPins } from './kernel-deposit-pin';
import type { KernelDepositProvenance } from './kernel-deposit-provenance';
import { depositObstacleOf, KernelDepositStopped, sendDeposit } from './kernel-deposit-sender';
import type { KernelDepositSending } from './kernel-deposit-service';
import type { KernelIncoming } from './kernel-incoming';
import { KernelMessageRefused, KernelTooLarge } from './kernel-laws';
import { identified } from './kernel-lookup';
import type { KernelFolder, KernelStatus } from './kernel-wire';

export type KernelDepositor = {
  /** Ce lot peut-il se passer du code ? L'épingle d'abord : sans clé d'ici, la passerelle n'est même pas interrogée. */
  decide(folders: readonly KernelFolder[], started?: readonly KernelDepositProvenance[]): Promise<KernelDepositDecision>;
  /** Range UN élément sans code. Lève ce qui l'arrête ; `depositObstacleOf` dit la suite. */
  deposit(incoming: KernelIncoming, pin: KernelDepositPin, signal: AbortSignal): Promise<void>;
};

const STATUS_PATIENCE_MS = 3_000;

/**
 * L'ajout sans code, Kernel FERMÉ (#25160). Aucune session, aucune clé du coffre : la clé publique que ce navigateur a prouvée
 * à une ouverture, et rien d'autre. Le statut se relit à chaque ajout (D-284).
 */
export function createKernelDepositor(params: {
  readonly service: KernelDepositSending;
  readonly box: () => Promise<KernelDepositBox>;
  readonly pins: KernelDepositPins;
  readonly account: string;
  readonly now?: () => number;
  readonly patienceMs?: number;
}): KernelDepositor {
  const { service, box, pins, account } = params;
  const now = params.now ?? Date.now;

  const readStatus = async (): Promise<KernelStatus | null> => {
    const patience = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => {
        patience.abort();
        done(null);
      }, params.patienceMs ?? STATUS_PATIENCE_MS);
    });
    const status = await Promise.race([service.status(patience.signal).catch(() => null), late]);
    clearTimeout(timer);
    if (status !== null) pins.edit(account, (pin) => reading(pin, status));
    return status;
  };

  const jobOf = async (incoming: KernelIncoming, pin: KernelDepositPin, dek: Bytes, signal: AbortSignal) => {
    const { source, category, clientItemId, provenance, message } = incoming;
    if (source.size > MAX_PLAIN_SIZE) throw new KernelTooLarge();
    // La marque, sans rien chercher : elle ne sort pas du manifeste scellé, et réunira plus tard deux copies (#26487).
    const { manifest, contentDigest } = await identified(incoming, now(), () => {
      if (signal.aborted) throw new KernelDepositStopped();
    });
    const encryptedManifest = await sealManifest(manifest, dek);
    const seal = await sealUnder(await box(), pin, { dek, folder: category, clientItemId, known: provenance.current() });
    if (!provenance.startsWithDeposit(seal, contentDigest)) throw new Error('kernel deposit: started with the code');
    return {
      body: { clientItemId, folder: seal.folder, epoch: seal.epoch, keyId: seal.keyId, depositSeal: seal.value, encryptedManifest, cipherSize: cipherSize(source.size), partCount: partCount(source.size) },
      sealPart: (index: number) => sealPart(source, index, dek),
      validates: () => {
        const refusal = message?.recheck() ?? null;
        if (refusal !== null) throw new KernelMessageRefused(refusal);
        provenance.validates();
      },
    };
  };

  return {
    async decide(folders, started = []) {
      const pin = pins.pin(account);
      const local = decideDeposit({ folders, started, status: null, pin, keyIds: {}, now: now() });
      if (local.kind === 'deposit' || local.reason !== 'status-unknown') return local;
      const status = await readStatus();
      const held = pins.pin(account);
      return decideDeposit({ folders, started, status, pin: held, keyIds: held === null ? {} : await pinnedKeyIds(held), now: now() });
    },
    async deposit(incoming, pin, signal) {
      const dek = incoming.itemKey();
      if (dek === null) throw new Error('kernel deposit: released item');
      try {
        await withKey(dek, async (key) => sendDeposit(service, await jobOf(incoming, pin, key, signal), signal));
      } catch (error) {
        if (depositObstacleOf(error) === 'code-required') pins.edit(account, hardening);
        throw error;
      }
      incoming.release();
    },
  };
}
