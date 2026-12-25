/**
 * Un nouveau code ne remplace l'ancien qu'après avoir ouvert une fois (#26067) : une enveloppe altérée ne coûte plus
 * un Kernel, l'essai ne se compte pas, et un client d'avant pose son code comme toujours.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import * as opaque from '@serenity-kit/opaque';
import { KERNEL_CATEGORIES, KernelVaultService, type KernelSideEffects } from '../KernelVaultService';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { KERNEL_CODE_TRIAL_MS } from '../kernel-code-trial';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const keyStretching = 'memory-constrained' as const;
const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OLD = '483920';
const NEW = '111222';
type Door = 'VAULT' | 'IMAGE';

let setup: string;
beforeAll(async () => {
  await opaque.ready;
  setup = opaque.server.createSetup();
});

const kek = (exportKey: string) => createHash('sha256').update(exportKey).digest();
function wrap(exportKey: string, masterKey: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', kek(exportKey), iv);
  return Buffer.concat([iv, cipher.update(masterKey), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
function unwrap(exportKey: string, wrapped: string): Buffer | null {
  const bytes = Buffer.from(wrapped, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', kek(exportKey), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  try { return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]); } catch { return null; }
}
const oneBitOff = (wrapped: string) => {
  const bytes = Buffer.from(wrapped, 'base64url');
  bytes[20]! ^= 1;
  return bytes.toString('base64url');
};

async function world() {
  const prisma = fakeKernelPrisma();
  let clock = Date.parse('2026-12-25T10:00:00Z');
  const effects: KernelSideEffects = { async sendAlert() {}, async recordSecurityEvent() {}, emitState() {}, async removeBlobs() {} };
  const service = new KernelVaultService({ prisma: prisma as never, opaque: serenityKernelOpaqueServer(setup), effects, now: () => new Date(clock) });
  const masterKey = randomBytes(32);
  const register = async (code: string, respond: (request: string) => Promise<{ registrationResponse: string }>) => {
    const start = opaque.client.startRegistration({ password: code });
    const { registrationResponse } = await respond(start.registrationRequest);
    return opaque.client.finishRegistration({ password: code, registrationResponse, clientRegistrationState: start.clientRegistrationState, identifiers, keyStretching });
  };
  const newVault = async (code: string) => {
    const { registrationRecord, exportKey } = await register(code, (request) => service.startSetup(USER, request));
    return { registrationRecord, wrappedMasterKey: wrap(exportKey, masterKey), categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(category) })) };
  };
  const newCode = async (session: string, code: string, target: Door = 'VAULT') => {
    const { registrationRecord, exportKey } = await register(code, (request) => service.startCodeChange(USER, session, target, request));
    return { target, mode: 'OWN_CODE' as const, registrationRecord, wrappedKey: wrap(exportKey, masterKey) };
  };
  /** Ce que fait l'appareil : ouvrir ce que la passerelle a reçu, et n'en rendre la preuve que si sa clé en sort. */
  const tryOpening = async (code: string, ask: (request: string) => ReturnType<typeof service.trySetup>) => {
    const start = opaque.client.startLogin({ password: code });
    const trial = await ask(start.startLoginRequest);
    const done = opaque.client.finishLogin({ password: code, loginResponse: trial.loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching });
    const opened = done && unwrap(done.exportKey, trial.wrappedKey)?.equals(masterKey);
    return { opened: Boolean(opened), proof: done ? { trialToken: trial.trialToken, finishLoginRequest: done.finishLoginRequest } : undefined };
  };
  const opens = async (code: string) => {
    const start = opaque.client.startLogin({ password: code });
    const { loginId, loginResponse } = await service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    const done = opaque.client.finishLogin({ password: code, loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching });
    if (!done) { await service.abortUnlock(USER, loginId, null); return false; }
    const result = await service.finishUnlock(USER, loginId, done.finishLoginRequest, null, null);
    return result.ok && Boolean(unwrap(done.exportKey, result.grant.wrappedMasterKey!)?.equals(masterKey));
  };
  const open = async () => (await service.finishSetup(USER, await newVault(OLD))).sessionToken;
  return { service, prisma, newVault, newCode, tryOpening, opens, open, advance: (ms: number) => { clock += ms; }, ledger: () => prisma.kernelAttemptLedger.rows[0] };
}

const trialRefused = (reason = 'trial') => ({ code: 'INVALID_INPUT', details: { reason } });

describe('changer le code (#26067)', () => {
  it('le nouveau code ouvre une fois, puis il est posé', async () => {
    const h = await world();
    const session = await h.open();
    const proposal = await h.newCode(session, NEW);
    const { opened, proof } = await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, proposal, request));
    expect(opened).toBe(true);
    await h.service.finishCodeChange(USER, session, { ...proposal, proof });
    expect(await h.opens(NEW)).toBe(true);
    expect(await h.opens(OLD)).toBe(false);
  });

  it('enveloppe altérée d’un bit : l’essai ne l’ouvre pas, l’ancien code ouvre toujours', async () => {
    const h = await world();
    const session = await h.open();
    const proposal = await h.newCode(session, NEW);
    const altered = { ...proposal, wrappedKey: oneBitOff(proposal.wrappedKey) };
    expect((await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, altered, request))).opened).toBe(false);
    expect(await h.opens(OLD)).toBe(true);
  });

  it('altérée APRÈS l’essai, elle est refusée, et l’ancien code ouvre toujours', async () => {
    const h = await world();
    const session = await h.open();
    const proposal = await h.newCode(session, NEW);
    const { proof } = await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, proposal, request));
    await expect(h.service.finishCodeChange(USER, session, { ...proposal, wrappedKey: oneBitOff(proposal.wrappedKey), proof })).rejects.toMatchObject(trialRefused());
    expect(await h.opens(OLD)).toBe(true);
  });

  it('l’essai laisse le compteur tel qu’il est, et n’ouvre rien', async () => {
    const h = await world();
    const session = await h.open();
    await h.opens('000000');
    const before = { ...h.ledger() };
    const sessions = h.prisma.kernelSession.rows.length;
    const proposal = await h.newCode(session, NEW);
    await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, proposal, request));
    expect(await h.tryOpening('999999', (request) => h.service.tryCodeChange(USER, session, proposal, request))).toEqual({ opened: false, proof: undefined });
    expect(h.ledger()).toEqual(before);
    expect(h.prisma.kernelSession.rows).toHaveLength(sessions);
  });

  it('sans Kernel ouvert, aucun essai : rien ne se devine par cette porte', async () => {
    const h = await world();
    const session = await h.open();
    const proposal = await h.newCode(session, NEW);
    await h.service.lock(USER, session);
    await expect(h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, proposal, request))).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('un jeton falsifié, échu, ou rendu pour une autre porte se refuse', async () => {
    const h = await world();
    const session = await h.open();
    const vault = await h.newCode(session, NEW);
    const { proof } = await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, vault, request));
    const forged = Buffer.from(proof!.trialToken, 'base64url');
    forged[forged.length - 1]! ^= 1;
    const pose = (trialToken: string, input = vault as Awaited<ReturnType<typeof h.newCode>>) =>
      h.service.finishCodeChange(USER, session, { ...input, proof: { ...proof!, trialToken } });
    await expect(pose(forged.toString('base64url'))).rejects.toMatchObject(trialRefused());
    await expect(pose('court')).rejects.toMatchObject(trialRefused());
    await expect(pose(proof!.trialToken, { ...vault, target: 'IMAGE' })).rejects.toMatchObject(trialRefused());
    h.advance(KERNEL_CODE_TRIAL_MS);
    await expect(pose(proof!.trialToken)).rejects.toMatchObject(trialRefused('trial-expired'));
    expect(await h.opens(OLD)).toBe(true);
  });

  it('le code propre d’un dossier s’essaie aussi', async () => {
    const h = await world();
    const session = await h.open();
    const image = await h.newCode(session, NEW, 'IMAGE');
    const { opened, proof } = await h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, image, request));
    expect(opened).toBe(true);
    await h.service.finishCodeChange(USER, session, { ...image, proof });
    expect(h.prisma.kernelCategoryKey.rows.find(({ category }) => category === 'IMAGE')!.mode).toBe('OWN_CODE');
    // L'appareil qui vient de poser le code reste dans le dossier.
    await expect(h.service.requireCategoryAccess(USER, session, 'IMAGE')).resolves.toBeDefined();
  });

  // Commencer ou essayer évalue un code au choix sous l'identifiant du code en vigueur : fermé, le dossier n'en offre aucun.
  it('un dossier à code propre jamais ouvert ne laisse ni commencer, ni essayer, ni poser un nouveau code', async () => {
    const h = await world();
    const owner = await h.open();
    await h.service.finishCodeChange(USER, owner, await h.newCode(owner, NEW, 'IMAGE'));
    const start = opaque.client.startLogin({ password: OLD });
    const { loginId, loginResponse } = await h.service.startUnlock(USER, 'VAULT', start.startLoginRequest, null);
    const done = opaque.client.finishLogin({ password: OLD, loginResponse, clientLoginState: start.clientLoginState, identifiers, keyStretching })!;
    const result = await h.service.finishUnlock(USER, loginId, done.finishLoginRequest, null, null);
    if (!result.ok) throw new Error('le Kernel devait s’ouvrir');
    const session = result.grant.sessionToken;
    const closed = { code: 'SESSION_REQUIRED', details: { category: 'IMAGE' } };
    const proposal = { ...(await h.newCode(session, '555555')), target: 'IMAGE' as const };
    await expect(h.service.startCodeChange(USER, session, 'IMAGE', opaque.client.startRegistration({ password: NEW }).registrationRequest)).rejects.toMatchObject(closed);
    await expect(h.tryOpening(NEW, (request) => h.service.tryCodeChange(USER, session, proposal, request))).rejects.toMatchObject(closed);
    await expect(h.service.finishCodeChange(USER, session, proposal)).rejects.toMatchObject(closed);
  });

  it('un client d’avant ne donne pas de preuve : son code se pose comme toujours', async () => {
    const h = await world();
    const session = await h.open();
    await h.service.finishCodeChange(USER, session, await h.newCode(session, NEW));
    expect(await h.opens(NEW)).toBe(true);
  });
});

describe('créer un Kernel (#26067)', () => {
  it('rien n’est posé tant que le code n’a pas ouvert une fois', async () => {
    const h = await world();
    const proposal = await h.newVault(OLD);
    const { opened, proof } = await h.tryOpening(OLD, (request) => h.service.trySetup(USER, proposal, request));
    expect(opened).toBe(true);
    expect(await h.service.status(USER)).toMatchObject({ ready: false });
    await h.service.finishSetup(USER, { ...proposal, proof });
    expect(await h.opens(OLD)).toBe(true);
  });

  it('une clé de dossier changée après l’essai se refuse : le Kernel reste à créer', async () => {
    const h = await world();
    const proposal = await h.newVault(OLD);
    const { proof } = await h.tryOpening(OLD, (request) => h.service.trySetup(USER, proposal, request));
    const categories = proposal.categories.map((row, n) => (n === 2 ? { ...row, wrappedKey: sealedKey('autre') } : row));
    await expect(h.service.finishSetup(USER, { ...proposal, categories, proof })).rejects.toMatchObject(trialRefused());
    expect(await h.service.status(USER)).toMatchObject({ ready: false });
  });

  it('un Kernel déjà créé ne s’essaie pas par la porte de la création', async () => {
    const h = await world();
    const proposal = await h.newVault(OLD);
    await h.service.finishSetup(USER, proposal);
    await expect(h.tryOpening(OLD, (request) => h.service.trySetup(USER, proposal, request))).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
  });
});

describe('aucune clé remplacée sans avoir été rouverte (#26438)', () => {
  const withOwnCode = async () => {
    const h = await world();
    const session = await h.open();
    await h.service.finishCodeChange(USER, session, await h.newCode(session, NEW, 'IMAGE'));
    const removal = { target: 'IMAGE' as const, mode: 'INHERITED' as const, wrappedKey: sealedKey('rendue') };
    const folder = () => h.prisma.kernelCategoryKey.rows.find((row: { category: string }) => row.category === 'IMAGE');
    return { ...h, session, removal, folder };
  };

  it('la création rend les quatre clés de dossier reçues, à ouvrir avant de finir', async () => {
    const h = await world();
    const proposal = await h.newVault(OLD);
    const start = opaque.client.startLogin({ password: OLD });
    const trial = await h.service.trySetup(USER, proposal, start.startLoginRequest);
    expect(trial.categories).toEqual(proposal.categories);
  });

  it('retirer un code propre rend d’abord la clé reçue, sans rien changer', async () => {
    const h = await withOwnCode();
    const trial = await h.service.tryCodeChange(USER, h.session, h.removal, '');
    expect(trial.wrappedKey).toBe(h.removal.wrappedKey);
    expect(h.folder()).toMatchObject({ mode: 'OWN_CODE' });
    await h.service.finishCodeChange(USER, h.session, { ...h.removal, proof: { trialToken: trial.trialToken, finishLoginRequest: '' } });
    expect(h.folder()).toMatchObject({ mode: 'INHERITED', wrappedKey: h.removal.wrappedKey, opaqueRecord: null });
  });

  it('une autre clé que celle de l’essai se refuse, et le code propre reste', async () => {
    const h = await withOwnCode();
    const { trialToken } = await h.service.tryCodeChange(USER, h.session, h.removal, '');
    const proof = { trialToken, finishLoginRequest: '' };
    await expect(h.service.finishCodeChange(USER, h.session, { ...h.removal, wrappedKey: sealedKey('autre'), proof })).rejects.toMatchObject(trialRefused());
    expect(h.folder()).toMatchObject({ mode: 'OWN_CODE' });
  });

  it('l’essai d’un retrait ne vaut jamais pour poser un code', async () => {
    const h = await withOwnCode();
    const proposal = await h.newCode(h.session, OLD, 'IMAGE');
    const { trialToken } = await h.service.tryCodeChange(USER, h.session, { ...h.removal, wrappedKey: proposal.wrappedKey }, '');
    await expect(h.service.finishCodeChange(USER, h.session, { ...proposal, proof: { trialToken, finishLoginRequest: '' } })).rejects.toMatchObject(trialRefused());
    await expect(h.service.tryCodeChange(USER, h.session, { ...proposal, registrationRecord: '' }, '')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('un client d’avant retire son code propre sans essai', async () => {
    const h = await withOwnCode();
    await h.service.finishCodeChange(USER, h.session, h.removal);
    expect(h.folder()).toMatchObject({ mode: 'INHERITED' });
  });
});

describe('la forme du code ouvre le bon pavé (#22929)', () => {
  const kindOf = async (h: Awaited<ReturnType<typeof world>>) => (await h.service.status(USER)) as { codeKind?: string };

  it('déclarée à la création puis au changement, elle est servie ; un appareil qui ne la dit pas l’efface', async () => {
    const h = await world();
    const { sessionToken } = await h.service.finishSetup(USER, { ...(await h.newVault(OLD)), codeKind: 'digits' });
    expect(await kindOf(h)).toMatchObject({ codeKind: 'digits' });
    await h.service.finishCodeChange(USER, sessionToken, { ...(await h.newCode(sessionToken, NEW)), codeKind: 'alphanumeric' });
    expect(await kindOf(h)).toMatchObject({ codeKind: 'alphanumeric' });
    await h.service.finishCodeChange(USER, sessionToken, await h.newCode(sessionToken, OLD));
    expect(await kindOf(h)).not.toHaveProperty('codeKind');
  });

  it('le code d’un dossier ne change pas celle du coffre, et une valeur inconnue vaut une absence', async () => {
    const h = await world();
    const { sessionToken } = await h.service.finishSetup(USER, { ...(await h.newVault(OLD)), codeKind: 'digits' });
    await h.service.finishCodeChange(USER, sessionToken, { ...(await h.newCode(sessionToken, NEW, 'IMAGE')), codeKind: 'alphanumeric' });
    expect(await kindOf(h)).toMatchObject({ codeKind: 'digits' });
    await h.service.finishCodeChange(USER, sessionToken, { ...(await h.newCode(sessionToken, NEW)), codeKind: 'emoji' });
    expect(await kindOf(h)).not.toHaveProperty('codeKind');
  });

  it('elle part avec le coffre : le suivant ne l’hérite pas', async () => {
    const h = await world();
    await h.service.finishSetup(USER, { ...(await h.newVault(OLD)), codeKind: 'alphanumeric' });
    await h.service.destroy(USER, 'USER_REQUEST', null);
    expect(h.prisma.kernelVault.rows[0]).toMatchObject({ codeKind: null });
    await h.service.finishSetup(USER, await h.newVault(NEW));
    expect(await kindOf(h)).not.toHaveProperty('codeKind');
  });
});
