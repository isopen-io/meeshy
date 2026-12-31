/** Un Kernel ouvert avec le VRAI OPAQUE et un Prisma en mémoire, pour les dossiers à code propre (#26902). */
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES, KernelVaultService, type KernelAlertRequest, type KernelInterruptedNotice, type KernelSideEffects, type KernelTarget } from '../KernelVaultService';
import type { KernelFolderKey } from '../kernel-kept-store';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const keyStretching = 'memory-constrained' as const;

export const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
export const KERNEL_CODE = '483920';
export const FOLDER_CODE = 'photos-42';
export type Folder = Exclude<KernelTarget, 'VAULT'>;
type Written = Parameters<KernelSideEffects['recordSecurityEvent']>[0];

let serverSetup: Promise<string> | undefined;
const setupOnce = () => (serverSetup ??= opaque.ready.then(() => opaque.server.createSetup()));

export async function folderWorld({ destroyAt }: { readonly destroyAt?: number } = {}) {
  const prisma = fakeKernelPrisma();
  let clock = new Date('2026-12-30T10:00:00Z');
  const alerts: KernelAlertRequest[] = [];
  const notices: KernelInterruptedNotice[] = [];
  const events: Written[] = [];
  const states: string[] = [];
  const effects: KernelSideEffects = {
    async sendAlert(alert) { alerts.push(alert); },
    async sendInterruptedNotice(notice) { notices.push(notice); },
    async recordSecurityEvent(event) { events.push(event); },
    emitState(_user, reason) { states.push(reason); },
    async removeBlobs() {},
  };
  const server = serenityKernelOpaqueServer(await setupOnce());
  const now = () => clock;
  const service = new KernelVaultService({ prisma: prisma as never, opaque: server, effects, now, destroyAt });

  const registered = async (code: string, respond: (request: string) => Promise<{ registrationResponse: string }>) => {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await respond(start.registrationRequest);
    return opaque.client.finishRegistration({ password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching }).registrationRecord;
  };

  /** Pose le code propre d'un dossier ; `recoveryKey` absente : un client d'avant #26902. */
  const pose = async (session: string, target: Folder, code = FOLDER_CODE, { wrappedKey = sealedKey(`own-${target}-${code}`), recoveryKey }: { readonly wrappedKey?: string; readonly recoveryKey?: string } = {}) => {
    const registrationRecord = await registered(code, (request) => service.startCodeChange(USER, session, target, request));
    await service.finishCodeChange(USER, session, { target, mode: 'OWN_CODE', registrationRecord, wrappedKey, ...(recoveryKey ? { recoveryKey } : {}) });
  };

  const start = (target: KernelTarget, code: string, session: string | null = null) => {
    const login = opaque.client.startLogin({ password: code });
    return service.startUnlock(USER, target, login.startLoginRequest, session).then((started) => ({ ...started, login }));
  };
  const attempt = async (target: KernelTarget, code: string, session: string | null = null, recover?: Folder) => {
    const { loginId, loginResponse, login } = await start(target, code, session);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching });
    if (!done) return { ok: false as const, failure: await service.abortUnlock(USER, loginId, null) };
    return service.finishUnlock(USER, loginId, done.finishLoginRequest, null, session, null, recover);
  };

  const record = await registered(KERNEL_CODE, (request) => service.startSetup(USER, request));
  const { sessionToken } = await service.finishSetup(USER, {
    registrationRecord: record, wrappedMasterKey: sealedKey('mk'),
    categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(category) })),
  });
  const apart = (folder: KernelFolderKey['folder']) => service.createFolder(USER, sessionToken, { folder, wrappedKey: sealedKey(folder) });

  return {
    prisma, service, server, now, alerts, notices, events, states, session: sessionToken, pose, start, attempt, apart,
    advance: (ms: number) => { clock = new Date(clock.getTime() + ms); },
    ledger: () => prisma.kernelAttemptLedger.rows[0]!,
    key: (folder: string) => prisma.kernelCategoryKey.rows.find(({ category }) => category === folder)!,
  };
}
