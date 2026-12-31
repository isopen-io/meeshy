/**
 * Seul un code faux du KERNEL se compte (#26902) : celui d'un dossier est toujours vérifié par OPAQUE, mais il ne pose
 * ni pause, ni courriel, ni effacement, et ne touche en rien au compteur du coffre, dans un sens comme dans l'autre.
 */
import { FOLDER_CODE, KERNEL_CODE, USER, folderWorld, type Folder } from './kernel-folder-world';
import { KERNEL_PENDING_ATTEMPT_MS } from '../KernelVaultService';

jest.setTimeout(120_000);

const FOLDERS: readonly Folder[] = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY'];
const HOUR = 3600_000;

const withCode = async (folder: Folder, options = {}) => {
  const w = await folderWorld(options);
  if (folder === 'KEPT_MESSAGE' || folder === 'KEPT_POST' || folder === 'KEPT_COMMUNITY') await w.apart(folder);
  await w.pose(w.session, folder);
  return w;
};
const untouched = { consecutiveFailures: 0, pendingLoginId: null };

describe('un code de dossier faux', () => {
  it.each(FOLDERS)('%s : douze essais faux ne posent ni compte, ni pause, ni courriel, ni effacement', async (folder) => {
    const w = await withCode(folder);
    for (let n = 0; n < 12; n += 1) {
      expect(await w.attempt(folder, `faux-${n}`, w.session)).toEqual({
        ok: false,
        // Une réponse que les clients livrés lisent : sans échec compté, ils n'annoncent aucun essai restant.
        failure: { consecutiveFailures: 0, lockedUntil: null, destroyed: false, attemptsBeforeNextConsequence: 3, nextFailureDestroys: false },
      });
    }
    expect(w.ledger()).toMatchObject(untouched);
    expect(w.ledger().lockedUntil ?? null).toBeNull();
    expect(w.ledger().lastFailureAt ?? null).toBeNull();
    expect(w.alerts).toEqual([]);
    expect(w.states).not.toContain('locked');
    expect((await w.service.status(USER)).state).toBe('ACTIVE');
    expect((await w.attempt(folder, FOLDER_CODE, w.session)).ok).toBe(true);
  });

  it('refusé par le serveur sur une preuve forgée, sans être compté non plus', async () => {
    const w = await withCode('IMAGE');
    const { loginId } = await w.start('IMAGE', 'faux', w.session);
    const refused = await w.service.finishUnlock(USER, loginId, Buffer.alloc(64, 7).toString('base64url'), null, w.session);
    expect(refused.ok).toBe(false);
    expect(w.ledger()).toMatchObject(untouched);
    await expect(w.service.abortUnlock(USER, loginId, null)).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
  });

  it('se lit dans le journal, avec son dossier et sans décompte', async () => {
    const w = await withCode('IMAGE');
    await w.attempt('IMAGE', 'faux', w.session);
    const failed = w.events.filter(({ eventType }) => eventType === 'KERNEL_UNLOCK_FAILED');
    expect(failed).toEqual([expect.objectContaining({ severity: 'LOW', metadata: { target: 'IMAGE' } })]);
    expect(failed[0]!.description).not.toMatch(/\/\d/);
  });
});

describe('le compteur du Kernel', () => {
  it('à un échec de l’effacement, un code de dossier faux n’efface rien et ne dit rien de l’effacement', async () => {
    const w = await withCode('IMAGE');
    w.ledger().consecutiveFailures = 9;
    expect(await w.attempt('IMAGE', 'faux', w.session)).toMatchObject({ failure: { consecutiveFailures: 0, nextFailureDestroys: false, destroyed: false } });
    expect(w.ledger().consecutiveFailures).toBe(9);
    expect((await w.service.status(USER)).state).toBe('ACTIVE');
  });

  it('un dossier ouvert ne le remet pas à zéro, ni les ouvertures interrompues', async () => {
    const w = await withCode('IMAGE');
    await w.attempt('VAULT', 'faux-1');
    await w.attempt('VAULT', 'faux-2');
    Object.assign(w.ledger(), { interruptedOpenings: 2, interruptedInWindow: 2 });
    const { lastFailureAt } = w.ledger();
    expect((await w.attempt('IMAGE', FOLDER_CODE, w.session)).ok).toBe(true);
    expect(w.ledger()).toMatchObject({ consecutiveFailures: 2, lastFailureAt, interruptedOpenings: 2, pendingLoginId: null });
    expect(await w.attempt('VAULT', 'faux-3')).toMatchObject({ failure: { consecutiveFailures: 3 } });
    expect(w.alerts.map(({ email }) => email)).toEqual(['first-alert']);
  });

  it('un code du Kernel faux compte toujours, même coffre ouvert', async () => {
    const w = await withCode('IMAGE');
    expect(await w.attempt('VAULT', 'faux', w.session)).toMatchObject({ failure: { consecutiveFailures: 1 } });
  });
});

describe('une pause du Kernel', () => {
  it('ferme aussi les dossiers : aucun code de dossier ne la contourne ni ne la lève', async () => {
    const w = await withCode('IMAGE');
    const early = await w.start('IMAGE', FOLDER_CODE, w.session);
    w.advance(KERNEL_PENDING_ATTEMPT_MS + 1);
    for (let n = 0; n < 3; n += 1) await w.attempt('VAULT', `faux-${n}`);
    const { lockedUntil } = w.ledger();
    expect(lockedUntil).toBeInstanceOf(Date);
    await expect(w.attempt('IMAGE', FOLDER_CODE, w.session)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(w.service.abortUnlock(USER, early.loginId, null)).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    await expect(w.attempt('VAULT', KERNEL_CODE)).rejects.toMatchObject({ code: 'LOCKED' });
    expect(w.ledger()).toMatchObject({ lockedUntil, consecutiveFailures: 3 });
  });

  it('posée pendant l’essai d’un dossier : le bon code du dossier n’ouvre rien et ne la lève pas', async () => {
    const w = await withCode('IMAGE');
    const lockedUntil = new Date('2026-12-30T11:00:00Z');
    const start = w.service.startUnlock.bind(w.service);
    w.service.startUnlock = async (...args) => { const started = await start(...args); Object.assign(w.ledger(), { lockedUntil, consecutiveFailures: 3 }); return started; };
    await expect(w.attempt('IMAGE', FOLDER_CODE, w.session)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(w.ledger()).toMatchObject({ lockedUntil, consecutiveFailures: 3, pendingLoginId: null });
  });

  it('un essai de dossier n’ouvre jamais le coffre', async () => {
    const w = await withCode('IMAGE');
    const opened = await w.attempt('IMAGE', FOLDER_CODE, w.session);
    expect(opened).toMatchObject({ ok: true, grant: { target: 'IMAGE', wrappedMasterKey: null, sessionToken: w.session } });
    expect(w.prisma.kernelSession.rows).toHaveLength(1);
  });
});

describe('un essai de dossier resté sans réponse', () => {
  it('ne compte pour rien : ni interruption, ni pause, ni journal, ni courriel', async () => {
    const w = await withCode('IMAGE');
    for (let n = 0; n < 12; n += 1) {
      await w.start('IMAGE', FOLDER_CODE, w.session);
      w.advance(KERNEL_PENDING_ATTEMPT_MS + 1);
      await w.service.status(USER);
    }
    expect(w.ledger()).toMatchObject(untouched);
    expect(w.ledger().interruptedOpenings ?? 0).toBe(0);
    expect(w.notices).toEqual([]);
    expect(w.events.map(({ eventType }) => eventType)).not.toContain('KERNEL_UNLOCK_INTERRUPTED');
    expect((await w.attempt('VAULT', KERNEL_CODE)).ok).toBe(true);
  });

  it('une réponse arrivée trop tard se refuse, sans compter', async () => {
    const w = await withCode('IMAGE');
    const { loginId } = await w.start('IMAGE', FOLDER_CODE, w.session);
    w.advance(KERNEL_PENDING_ATTEMPT_MS + 1);
    await expect(w.service.finishUnlock(USER, loginId, Buffer.alloc(64, 7).toString('base64url'), null, w.session)).rejects.toMatchObject({ code: 'NO_ATTEMPT' });
    expect(w.ledger().interruptedOpenings ?? 0).toBe(0);
  });

  it('la pause des ouvertures interrompues du Kernel ne ferme pas un dossier', async () => {
    const w = await withCode('IMAGE');
    Object.assign(w.ledger(), { interruptedOpenings: 5, interruptedInWindow: 5, interruptedAt: new Date('2026-12-30T10:00:00Z'), interruptedWindowAt: new Date('2026-12-30T10:00:00Z') });
    await expect(w.attempt('VAULT', KERNEL_CODE)).rejects.toMatchObject({ code: 'ATTEMPT_IN_PROGRESS' });
    expect((await w.attempt('IMAGE', FOLDER_CODE, w.session)).ok).toBe(true);
    expect(w.ledger().interruptedOpenings).toBe(5);
    await expect(w.attempt('VAULT', KERNEL_CODE)).rejects.toMatchObject({ code: 'ATTEMPT_IN_PROGRESS' });
  });

  it('celui du Kernel compte toujours à part (#26124)', async () => {
    const w = await folderWorld();
    await w.start('VAULT', KERNEL_CODE);
    w.advance(HOUR);
    await w.service.status(USER);
    expect(w.ledger().interruptedOpenings).toBe(1);
  });
});
