import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { KERNEL_KEPT_FOLDER } from '@meeshy/shared/types/kernel-kept';

import type { SharedLocationFix } from '../shared-locations/shared-location-sending';

import type { Bytes } from './bytes';
import { askAgain, waitFor } from './kernel-ask-again';
import { createKernelAvailability, type KernelAvailability } from './kernel-availability';
import { createKernelOpenings, type KernelOpenings } from './kernel-openings';
import { isRouteAbsent, KernelRefused, refusalOf, type KernelRefusal } from './kernel-refusal';
import type { KernelRequest, KernelResponse, KernelTransport } from './kernel-transport';
import {
  decodeAttempts,
  decodeGrant,
  decodeHasPassword,
  decodeItems,
  decodeStatus,
  decodeTrial,
  fieldsOf,
  textOf,
  type KernelAttemptRow,
  type KernelCategoryMode,
  type KernelCodeFolder,
  type KernelCodeKind,
  type KernelCodeProof,
  type KernelCodeTrial,
  type KernelFolder,
  type KernelGrant,
  type KernelItemRow,
  type KernelSetupProposal,
  type KernelSeparateFolder,
  type KernelStatus,
  type KernelTarget,
} from './kernel-wire';

/** Un élément qui change de dossier : seule l'enveloppe de sa clé change. */
export type KernelItemMove = { readonly id: string; readonly wrappedDek: string };
export type KernelCodeChange = { readonly target: KernelTarget; readonly mode: KernelCategoryMode; readonly registrationRecord: string | null; readonly wrappedKey: string; /** La même clé sous la clé maîtresse (#26902) ; sans elle, la passerelle efface la copie précédente. */ readonly recoveryKey?: string };

/** Les appels de `/me/kernel`, sans décision d'écran. Tout refus lève `KernelRefused`. */
export type KernelService = {
  status(): Promise<KernelStatus>;
  setupStart(registrationRequest: string): Promise<{ readonly registrationResponse: string; readonly epoch: number | null }>;
  /** L'ouverture d'essai (#26067) : rien n'est posé ni compté. `null` : cette passerelle ne sait pas encore essayer. */
  setupTrial(proposal: KernelSetupProposal, startLoginRequest: string): Promise<KernelCodeTrial | null>;
  setupFinish(proposal: KernelSetupProposal, origin: string, proof: KernelCodeProof | null): Promise<KernelGrant>;
  unlockStart(target: KernelTarget, startLoginRequest: string, session: string | null): Promise<{ readonly loginId: string; readonly loginResponse: string }>;
  /** `position` : celle que l'appareil connaît déjà ; `null`, la passerelle n'en reçoit pas. */
  unlockFinish(loginId: string, finishLoginRequest: string, session: string | null, options?: { readonly position?: SharedLocationFix | null; /** Le dossier dont le code est oublié : l'ouverture du COFFRE rend sa copie. */ readonly recover?: KernelCodeFolder }): Promise<KernelGrant>;
  /** Dépose la copie qui manquait à un dossier que son propre code vient d'ouvrir ; `wrappedKey` nomme la clé qu'elle double. */
  keepRecoveryKey(copy: { readonly folder: KernelCodeFolder; readonly wrappedKey: string; readonly recoveryKey: string }, session: string): Promise<void>;
  /** Le code est faux, vu ici : l'échec est compté tout de suite. Rend toujours un refus. */
  unlockAbort(loginId: string, position?: SharedLocationFix | null): Promise<KernelRefusal>;
  lock(session: string): Promise<void>;
  codeStart(target: KernelTarget, registrationRequest: string, session: string): Promise<string>;
  codeTrial(change: KernelCodeChange, startLoginRequest: string, session: string): Promise<KernelCodeTrial | null>;
  codeFinish(change: KernelCodeChange, options: { readonly session: string; readonly origin: string; readonly proof: KernelCodeProof | null; readonly codeKind: KernelCodeKind | null }): Promise<void>;
  /** Pose la clé du dossier des éléments gardés si elle manque ; rend TOUJOURS celle qui est en place. */
  ensureKeptFolder(wrappedKey: string, session: string): Promise<string>;
  /** Pose la clé d'un dossier à part s'il n'existe pas ; rend celle qui est EN PLACE. `null` : il a déjà son propre code. */
  ensureSeparateFolder(folder: KernelSeparateFolder, wrappedKey: string, session: string): Promise<string | null>;
  /** Rend ceux qui sont dans l'autre dossier : déplacés à l'instant, ou par une demande dont la réponse s'est perdue. Au plus cinquante. */
  moveItems(move: { readonly from: KernelFolder; readonly to: KernelFolder; readonly items: readonly KernelItemMove[] }, session: string): Promise<readonly string[]>;
  createItem(
    item: { readonly clientItemId: string; readonly category: KernelFolder; readonly encryptedManifest: string; readonly wrappedDek: string; readonly cipherSize: number; readonly partCount: number },
    session: string,
  ): Promise<{ readonly id: string; readonly kept: boolean }>;
  uploadPart(itemId: string, index: number, bytes: Bytes, session: string, signal?: AbortSignal): Promise<void>;
  commitItem(itemId: string, session: string): Promise<void>;
  items(category: KernelFolder, cursor: string | null, session: string): Promise<{ readonly rows: readonly KernelItemRow[]; readonly nextCursor: string | null }>;
  downloadPart(itemId: string, index: number, session: string, signal?: AbortSignal): Promise<Uint8Array>;
  deleteItem(itemId: string, session: string): Promise<void>;
  attempts(session: string): Promise<readonly KernelAttemptRow[]>;
  destroy(accountPassword: string): Promise<void>;
  accountHasPassword(): Promise<boolean | null>;
  setAlertPosition(enabled: boolean, session: string): Promise<void>;
};

const PAGE_SIZE = 60;
export const KEPT_STATES: ReadonlySet<unknown> = new Set(['COMMITTED', 'DEPOSITED']);

export const jsonOf = (body: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    return null;
  }
};

export const dataOf = (response: KernelResponse): unknown => fieldsOf(jsonOf(response.body)).data;
export const isOk = ({ status }: KernelResponse): boolean => status >= 200 && status < 300;

/** Finir ou déclarer faux un essai, révoquer, finir une création : cela part même la page fermée, même le compte changé. */
const CONCLUDES = { keepalive: true, concludes: true } as const;

export function createKernelService(params: { readonly transport: KernelTransport; readonly availability?: KernelAvailability; readonly openings?: KernelOpenings; /** Le compte au nom de qui ces appels parlent. */ readonly account?: string | null; readonly wait?: (ms: number) => Promise<void> }): KernelService {
  const { transport } = params;
  const availability = params.availability ?? createKernelAvailability();
  const openings = params.openings ?? createKernelOpenings();
  const account = params.account ?? null;
  const wait = params.wait ?? waitFor;

  const refuse = (response: KernelResponse, request: KernelRequest): never => {
    throw new KernelRefused(refusalOf(response.status, jsonOf(response.body), { erasing: request.path === meEndpoints.kernelDestroy, ...(response.retryAfter === undefined ? {} : { retryAfter: response.retryAfter }) }));
  };

  const send = async (request: KernelRequest): Promise<KernelResponse> => {
    const response = await transport(request);
    if (isRouteAbsent(response.status, response.status === 404 ? jsonOf(response.body) : null)) throw new KernelRefused({ kind: 'unavailable' });
    return isOk(response) ? response : refuse(response, request);
  };

  const post = async (path: string, json: Readonly<Record<string, unknown>>, session?: string | null, survives: Pick<KernelRequest, 'keepalive' | 'concludes' | 'answersLate'> = {}): Promise<unknown> =>
    dataOf(await send({ method: 'POST', path, json, ...(session === undefined ? {} : { session }), ...survives }));

  /**
   * Seule une route ABSENTE dispense de l'essai : une panne passagère, elle, arrête tout. Et une passerelle qui a déjà
   * répondu à un essai ne peut plus prétendre l'ignorer : ce serait faire poser un code que rien n'a essayé.
   */
  const trial = async (path: string, json: Readonly<Record<string, unknown>>, session?: string): Promise<KernelCodeTrial | null> => {
    const request: KernelRequest = { method: 'POST', path, json, ...(session === undefined ? {} : { session }) };
    const response = await transport(request);
    if (isRouteAbsent(response.status, response.status === 404 ? jsonOf(response.body) : null)) {
      if (availability.knowsTrial()) throw new KernelRefused({ kind: 'server', status: 404 });
      return null;
    }
    availability.learnTrial();
    return isOk(response) ? decodeTrial(dataOf(response)) : refuse(response, request);
  };

  const withPosition = (position: SharedLocationFix | null) => (position === null ? {} : { position });
  const withFirst = (first: boolean) => (first ? { firstSinceLaunch: true } : {});
  const wireProposal = ({ epoch, ...proposal }: KernelSetupProposal) => ({ ...proposal, ...(epoch === null ? {} : { epoch }) });

  return {
    async status() {
      if (availability.isAbsent()) throw new KernelRefused({ kind: 'unavailable' });
      const response = await transport({ method: 'GET', path: meEndpoints.kernel });
      if (isRouteAbsent(response.status, response.status === 404 ? jsonOf(response.body) : null)) {
        availability.learnAbsent();
        throw new KernelRefused({ kind: 'unavailable' });
      }
      if (!isOk(response)) return refuse(response, { method: 'GET', path: meEndpoints.kernel });
      availability.learnServed();
      return decodeStatus(dataOf(response));
    },
    async setupStart(registrationRequest) {
      const data = fieldsOf(await post(meEndpoints.kernelSetupStart, { registrationRequest }));
      return { registrationResponse: textOf(data.registrationResponse), epoch: typeof data.epoch === 'number' ? data.epoch : null };
    },
    setupTrial: (proposal, startLoginRequest) => trial(meEndpoints.kernelSetupTrial, { ...wireProposal(proposal), startLoginRequest }),
    setupFinish: (proposal, origin, proof) =>
      openings.opening(account, async (first) => decodeGrant(await post(meEndpoints.kernelSetupFinish, { ...wireProposal(proposal), origin, ...(proof === null ? {} : { proof }), ...withFirst(first) }, undefined, CONCLUDES))),
    async unlockStart(target, startLoginRequest, session) {
      const data = fieldsOf(await post(meEndpoints.kernelUnlockStart, { target, startLoginRequest }, session, { answersLate: true }));
      return { loginId: textOf(data.loginId), loginResponse: textOf(data.loginResponse) };
    },
    unlockFinish: (loginId, finishLoginRequest, session, { position = null, recover } = {}) => {
      const finish = async (first: boolean): Promise<KernelGrant> => {
        const proof = { loginId, finishLoginRequest, ...withFirst(first), ...withPosition(position), ...(recover === undefined ? {} : { recover }) };
        return decodeGrant(await askAgain(() => post(meEndpoints.kernelUnlockFinish, proof, session, CONCLUDES), wait));
      };
      // Un dossier s'ouvre, ou se rouvre avec le code du Kernel, sous une session déjà tenue : seule l'ouverture du coffre en pose une.
      return session === null ? openings.opening(account, finish) : finish(false);
    },
    async keepRecoveryKey(copy, session) {
      await post(meEndpoints.kernelFoldersRecovery, copy, session);
    },
    async unlockAbort(loginId, position = null) {
      try {
        await askAgain(() => post(meEndpoints.kernelUnlockAbort, { loginId, ...withPosition(position) }, undefined, CONCLUDES), wait);
        return { kind: 'server', status: 200 };
      } catch (error) {
        return error instanceof KernelRefused ? error.refusal : { kind: 'server', status: 0 };
      }
    },
    async lock(session) {
      await transport({ method: 'POST', path: meEndpoints.kernelLock, json: {}, session, ...CONCLUDES });
    },
    codeStart: async (target, registrationRequest, session) =>
      textOf(fieldsOf(await post(meEndpoints.kernelCodeStart, { target, registrationRequest }, session)).registrationResponse),
    codeTrial: (change, startLoginRequest, session) =>
      trial(meEndpoints.kernelCodeTrial, { ...change, registrationRecord: change.registrationRecord ?? '', startLoginRequest }, session),
    async codeFinish(change, { session, origin, proof, codeKind }) {
      await post(meEndpoints.kernelCodeFinish, { ...change, origin, ...(proof === null ? {} : { proof }), ...(codeKind === null ? {} : { codeKind }) }, session);
    },
    ensureKeptFolder: async (wrappedKey, session) => textOf(fieldsOf(await post(meEndpoints.kernelFolders, { folder: KERNEL_KEPT_FOLDER, wrappedKey }, session)).wrappedKey),
    async ensureSeparateFolder(folder, wrappedKey, session) {
      const held = fieldsOf(await post(meEndpoints.kernelFolders, { folder, wrappedKey }, session));
      return typeof held.wrappedKey === 'string' && held.wrappedKey !== '' ? held.wrappedKey : null;
    },
    async moveItems(move, session) {
      const { moved, already } = fieldsOf(await post(meEndpoints.kernelItemsMove, move, session));
      return [moved, already].flatMap((ids) => (Array.isArray(ids) ? ids : [])).filter((id): id is string => typeof id === 'string');
    },
    async createItem(item, session) {
      const data = fieldsOf(await post(meEndpoints.kernelItems, item, session));
      return { id: textOf(data.id), kept: KEPT_STATES.has(data.state) };
    },
    async uploadPart(itemId, index, bytes, session, signal) {
      await send({ method: 'PUT', path: meEndpoints.kernelItemsByIdPartsByN(itemId, String(index)), bytes, session, ...(signal === undefined ? {} : { signal }) });
    },
    async commitItem(itemId, session) {
      await post(meEndpoints.kernelItemsByIdCommit(itemId), {}, session);
    },
    async items(category, cursor, session) {
      const query = new URLSearchParams({ category, limit: String(PAGE_SIZE), ...(cursor === null ? {} : { cursor }) });
      const response = await send({ method: 'GET', path: `${meEndpoints.kernelItems}?${query}`, session });
      const page = fieldsOf(jsonOf(response.body));
      const pagination = typeof page.pagination === 'object' && page.pagination !== null ? fieldsOf(page.pagination) : {};
      return { rows: decodeItems(page.data), nextCursor: typeof pagination.nextCursor === 'string' ? pagination.nextCursor : null };
    },
    async downloadPart(itemId, index, session, signal) {
      const path = meEndpoints.kernelItemsByIdPartsByN(itemId, String(index));
      return (await send({ method: 'GET', path, session, ...(signal === undefined ? {} : { signal }) })).body;
    },
    async deleteItem(itemId, session) {
      await send({ method: 'DELETE', path: meEndpoints.kernelItemsById(itemId), session });
    },
    async attempts(session) {
      // `interrupted` : une passerelle plus ancienne ne connaît pas `all`.
      return decodeAttempts(dataOf(await send({ method: 'GET', path: `${meEndpoints.kernelAttempts}?all=1&interrupted=1`, session })));
    },
    async destroy(accountPassword) {
      await post(meEndpoints.kernelDestroy, { password: accountPassword });
    },
    async accountHasPassword() {
      return decodeHasPassword(dataOf(await send({ method: 'GET', path: `${meEndpoints.root}?fields=id&expand=security` })));
    },
    async setAlertPosition(enabled, session) {
      await send({ method: 'PUT', path: meEndpoints.kernelAlertPosition, json: { enabled }, session });
    },
  };
}

