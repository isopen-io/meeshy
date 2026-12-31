import { kernelContentDigest, kernelPartDigest } from '@meeshy/shared/types/kernel-object';

import type { Bytes } from './bytes';
import { withKey } from './kernel-code-door';
import { cipherSize, MAX_PLAIN_SIZE, partCount, sealManifest, sealPart } from './kernel-crypto';
import type { KernelDepositBox } from './kernel-deposit-box';
import { decideDeposit, pinnedKeyIds, sealUnder, type KernelDepositDecision } from './kernel-deposit-gate';
import { hardening, owingWithdrawal, reading, type KernelDepositPin, type KernelDepositPins } from './kernel-deposit-pin';
import type { KernelDepositProvenance } from './kernel-deposit-provenance';
import { depositObstacleOf, KernelDepositOutdated, KernelDepositStopped, sendDeposit } from './kernel-deposit-sender';
import type { KernelDepositSending, KernelDepositTicket } from './kernel-deposit-service';
import type { KernelIncoming } from './kernel-incoming';
import { KernelFileChanged, KernelMessageRefused, KernelTooLarge } from './kernel-laws';
import { identified } from './kernel-lookup';
import { mayHaveBeenApplied } from './kernel-refusal';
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
    const parts = partCount(source.size);
    const digests: Uint8Array[] = [];
    // Celle des octets SCELLÉS : le fichier a pu changer, ou ne pas se lire, avant de partir.
    let sealed: string | null = null;
    return {
      contentDigest,
      body: { clientItemId, folder: seal.folder, epoch: seal.epoch, keyId: seal.keyId, depositSeal: seal.value, encryptedManifest, cipherSize: cipherSize(source.size), partCount: parts },
      sealPart: (index: number) =>
        sealPart(source, index, dek, async (plain) => {
          digests[index] = await kernelPartDigest(plain);
          if (index === parts - 1) sealed = await kernelContentDigest(digests);
        }),
      validates: (itemId: string) => {
        const refusal = message?.recheck() ?? null;
        if (refusal !== null) throw new KernelMessageRefused(refusal);
        if (sealed !== null && !provenance.keepsPromise(sealed)) throw new KernelDepositOutdated();
        provenance.validates({ itemId, ...(sealed === null ? {} : { sealed }) });
      },
    };
  };

  /**
   * Un message gardé, ou peut-être gardé, qui ne se garde plus (#26565) : il est refusé, et sa copie se retient. La retirer
   * demande le code, donc la prochaine ouverture du Kernel. Le lot arrêté, le compte a pu changer : rien ne se conclut.
   */
  const refuseIfGone = ({ message, provenance }: KernelIncoming, signal: AbortSignal): void => {
    const itemId = provenance.unconfirmedItemId();
    const refusal = itemId === null || signal.aborted ? null : (message?.recheck() ?? null);
    if (itemId === null || refusal === null) return;
    pins.edit(account, (pin) => owingWithdrawal(pin, itemId));
    provenance.settles();
    throw new KernelMessageRefused(refusal);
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
      const { provenance } = incoming;
      const dek = incoming.itemKey();
      if (dek === null) throw new Error('kernel deposit: released item');
      let wasAnswered = false;
      /** La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé. */
      const started = ({ id, isKept }: KernelDepositTicket): void => {
        wasAnswered = true;
        if (isKept) provenance.validates({ itemId: id });
        else provenance.settles();
      };
      try {
        const wasKept = await withKey(dek, async (key) => {
          for (let mayRestart = true; ; mayRestart = false) {
            const { contentDigest, ...job } = await jobOf(incoming, pin, key, signal);
            let isGone = false;
            const abandoned = (): void => {
              isGone = true;
              provenance.restarts();
            };
            try {
              const isKept = await sendDeposit(service, { ...job, started, abandoned }, signal);
              // Déjà gardée par un essai dont la réponse s'est perdue : elle ne tient que ce qu'il a scellé.
              if (isKept && !provenance.holds(contentDigest)) throw new KernelFileChanged();
              return isKept;
            } catch (error) {
              // Validée, sa ligne aurait porté la marque d'un autre contenu : elle s'en est allée, et l'ajout repart à neuf, une fois.
              if (!(error instanceof KernelDepositOutdated)) throw error;
              if (!mayRestart || !isGone) throw new KernelFileChanged();
            }
          }
        });
        if (wasKept) refuseIfGone(incoming, signal);
      } catch (error) {
        if (depositObstacleOf(error) === 'code-required') pins.edit(account, hardening);
        if (wasAnswered && !mayHaveBeenApplied(error)) provenance.settles();
        refuseIfGone(incoming, signal);
        throw error;
      }
      provenance.settles();
      incoming.release();
    },
  };
}
