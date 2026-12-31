/**
 * Le code d'un dossier oublié se remplace avec celui du Kernel (#26902). Prouvé ici : la copie de sa clé ne sort que de
 * l'ouverture du Kernel qui la demande, jamais d'un état ni d'une session déjà ouverte ; un code du Kernel faux y compte ;
 * elle ne survit ni à un changement de code qui ne la redonne pas, ni au retrait du code, ni à l'époque.
 */
import { FOLDER_CODE, KERNEL_CODE, USER, folderWorld, type Folder } from './kernel-folder-world';
import { sealedKey } from './kernel-sealed-fixtures';

jest.setTimeout(120_000);

const COPY = sealedKey('copie');
const NEXT_COPY = sealedKey('copie-suivante');
const OWN = sealedKey('own');

const recoverable = async (folder: Folder = 'IMAGE') => {
  const w = await folderWorld();
  if (folder.startsWith('KEPT')) await w.apart(folder as 'KEPT_MESSAGE');
  await w.pose(w.session, folder, FOLDER_CODE, { wrappedKey: OWN, recoveryKey: COPY });
  return w;
};
/** Un autre appareil, qui n'a pas ouvert le dossier. */
const elsewhere = async (w: Awaited<ReturnType<typeof folderWorld>>) => {
  const opened = await w.attempt('VAULT', KERNEL_CODE);
  if (!opened.ok) throw new Error('ouverture refusée');
  return { session: opened.grant.sessionToken, grant: opened.grant };
};
const stateOf = async (w: Awaited<ReturnType<typeof folderWorld>>, folder: string) => {
  const status = await w.service.status(USER);
  if (status.state !== 'ACTIVE') throw new Error('coffre effacé');
  return [...status.categories.map((c) => ({ name: c.category as string, ...c })), ...status.folders.map((f) => ({ name: f.folder as string, ...f }))].find(({ name }) => name === folder)!;
};

describe('rendre un dossier avec le code du Kernel', () => {
  it.each(['IMAGE', 'KEPT_MESSAGE'] as const)('%s : la copie sort, le dossier s’ouvre dans CETTE session, et son code se remplace', async (folder) => {
    const w = await recoverable(folder);
    const { session } = await elsewhere(w);
    await expect(w.service.requireCategoryAccess(USER, session, folder)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });

    const opened = await w.attempt('VAULT', KERNEL_CODE, session, folder);
    expect(opened).toMatchObject({ ok: true, grant: { target: 'VAULT', sessionToken: session, wrappedMasterKey: sealedKey('mk'), recovery: { folder, recoveryKey: COPY } } });
    expect(w.prisma.kernelSession.rows).toHaveLength(2);

    await w.pose(session, folder, 'nouveau', { recoveryKey: NEXT_COPY });
    expect(w.key(folder)).toMatchObject({ mode: 'OWN_CODE', recoveryKey: NEXT_COPY });
    expect((await w.attempt(folder, FOLDER_CODE, session)).ok).toBe(false);
    expect((await w.attempt(folder, 'nouveau', session)).ok).toBe(true);
  });

  it('ou se retire : le dossier suit de nouveau le Kernel, et sa copie disparaît', async () => {
    const w = await recoverable();
    const { session } = await elsewhere(w);
    await w.attempt('VAULT', KERNEL_CODE, session, 'IMAGE');
    await w.service.finishCodeChange(USER, session, { target: 'IMAGE', mode: 'INHERITED', wrappedKey: sealedKey('hérité') });
    expect(w.key('IMAGE')).toMatchObject({ mode: 'INHERITED', recoveryKey: null, opaqueRecord: null, wrappedKey: sealedKey('hérité') });
  });

  it('referme le dossier sur les autres appareils une fois son code remplacé', async () => {
    const w = await recoverable();
    const { session } = await elsewhere(w);
    await w.attempt('VAULT', KERNEL_CODE, session, 'IMAGE');
    await w.pose(session, 'IMAGE', 'nouveau', { recoveryKey: NEXT_COPY });
    await expect(w.service.requireCategoryAccess(USER, w.session, 'IMAGE')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('un code du Kernel faux compte, ne rend rien et n’ouvre rien', async () => {
    const w = await recoverable();
    const { session } = await elsewhere(w);
    const refused = await w.attempt('VAULT', 'faux', session, 'IMAGE');
    expect(refused).toEqual({ ok: false, failure: expect.objectContaining({ consecutiveFailures: 1 }) });
    await expect(w.service.requireCategoryAccess(USER, session, 'IMAGE')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    for (const code of ['faux-2', 'faux-3']) await w.attempt('VAULT', code, session, 'IMAGE');
    expect(w.alerts.map(({ email }) => email)).toEqual(['first-alert']);
  });

  it('le code du DOSSIER ne rend pas la copie, et la demander avec lui n’a aucun effet', async () => {
    const w = await recoverable();
    const { session } = await elsewhere(w);
    const opened = await w.attempt('IMAGE', FOLDER_CODE, session, 'VIDEO');
    expect(opened.ok && 'recovery' in opened.grant).toBe(false);
  });

  it('exige un Kernel déjà ouvert : sans session, rien ne sort, et le compteur ne repart pas de zéro', async () => {
    const w = await recoverable();
    await w.attempt('VAULT', 'faux');
    await expect(w.attempt('VAULT', KERNEL_CODE, null, 'IMAGE')).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(w.ledger()).toMatchObject({ consecutiveFailures: 1, pendingLoginId: null });
  });

  it('sans copie, ou sur un dossier hérité : le Kernel s’ouvre, le dossier non', async () => {
    const w = await folderWorld();
    await w.pose(w.session, 'IMAGE');
    const { session } = await elsewhere(w);
    for (const folder of ['IMAGE', 'VIDEO'] as const) {
      const opened = await w.attempt('VAULT', KERNEL_CODE, session, folder);
      expect(opened.ok && 'recovery' in opened.grant).toBe(false);
    }
    expect(w.prisma.kernelSession.rows.at(-1)!.openedCategories).toEqual([]);
  });

  it('un dossier inconnu se refuse', async () => {
    const w = await recoverable();
    const { loginId } = await w.start('VAULT', KERNEL_CODE);
    await expect(w.service.finishUnlock(USER, loginId, Buffer.alloc(64, 7).toString('base64url'), null, w.session, null, 'AUTRE')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('la copie', () => {
  it('ne se lit nulle part ailleurs : ni l’état, ni une ouverture ordinaire, ni celle du dossier', async () => {
    const w = await recoverable();
    const { session, grant } = await elsewhere(w);
    const folder = await w.attempt('IMAGE', FOLDER_CODE, session);
    expect(JSON.stringify([await w.service.status(USER), grant, folder, w.events])).not.toContain(COPY);
    expect(folder).toMatchObject({ grant: { categories: [{ category: 'IMAGE', recoverable: true }] } });
  });

  it('l’état dit d’un dossier à code propre s’il en a une, et rien d’un dossier hérité', async () => {
    const w = await recoverable();
    await w.pose(w.session, 'VIDEO');
    expect(await stateOf(w, 'IMAGE')).toMatchObject({ mode: 'OWN_CODE', recoverable: true });
    expect(await stateOf(w, 'VIDEO')).toMatchObject({ mode: 'OWN_CODE', recoverable: false });
    expect(await stateOf(w, 'AUDIO')).not.toHaveProperty('recoverable');
    await w.apart('KEPT_POST');
    expect(await stateOf(w, 'KEPT_POST')).not.toHaveProperty('recoverable');
    await w.pose(w.session, 'KEPT_POST', FOLDER_CODE, { recoveryKey: COPY });
    expect(await stateOf(w, 'KEPT_POST')).toMatchObject({ recoverable: true });
  });

  it('un client d’avant change le code sans elle : elle s’efface', async () => {
    const w = await recoverable();
    await w.pose(w.session, 'IMAGE', 'autre');
    expect(w.key('IMAGE').recoveryKey).toBeNull();
    expect(await stateOf(w, 'IMAGE')).toMatchObject({ recoverable: false });
  });

  it('changer le code du Kernel ne la touche pas : la clé maîtresse reste la même', async () => {
    const w = await recoverable();
    const before = { ...w.key('IMAGE') };
    await w.pose(w.session, 'VAULT' as never, 'autre-kernel');
    expect(w.key('IMAGE')).toEqual(before);
  });

  it('mal formée, elle se refuse, et le code ne change pas', async () => {
    const w = await folderWorld();
    await expect(w.pose(w.session, 'IMAGE', FOLDER_CODE, { recoveryKey: 'courte' })).rejects.toMatchObject({ code: 'INVALID_INPUT', details: { reason: 'recoveryKey' } });
    expect(w.key('IMAGE').mode).toBe('INHERITED');
  });

  it('s’efface avec le Kernel', async () => {
    const w = await recoverable();
    await w.service.destroy(USER, 'USER_REQUEST', null);
    expect(w.prisma.kernelCategoryKey.rows).toEqual([]);
  });
});

describe('la copie posée après coup, à l’ouverture du dossier', () => {
  const older = async () => {
    const w = await folderWorld();
    await w.pose(w.session, 'IMAGE', FOLDER_CODE, { wrappedKey: OWN });
    return w;
  };
  const keep = (w: Awaited<ReturnType<typeof folderWorld>>, session: string | null, change = {}) =>
    w.service.keepRecoveryKey(USER, session, { folder: 'IMAGE', wrappedKey: OWN, recoveryKey: COPY, ...change });

  it('se pose une fois, et ne se remplace pas', async () => {
    const w = await older();
    expect(await keep(w, w.session)).toEqual({ folder: 'IMAGE', recoverable: true });
    expect(await keep(w, w.session, { recoveryKey: NEXT_COPY })).toEqual({ folder: 'IMAGE', recoverable: true });
    expect(w.key('IMAGE').recoveryKey).toBe(COPY);
  });

  it('exige que CETTE session ait ouvert le dossier', async () => {
    const w = await older();
    const { session } = await elsewhere(w);
    await expect(keep(w, session)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await expect(keep(w, null)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect((await w.attempt('IMAGE', FOLDER_CODE, session)).ok).toBe(true);
    expect(await keep(w, session)).toMatchObject({ recoverable: true });
  });

  it('un code changé entre-temps : rien ne s’écrit', async () => {
    const w = await older();
    await w.pose(w.session, 'IMAGE', 'autre', { wrappedKey: sealedKey('autre') });
    expect(await keep(w, w.session)).toEqual({ folder: 'IMAGE', recoverable: false });
    expect(w.key('IMAGE').recoveryKey ?? null).toBeNull();
  });

  it.each([
    [{ folder: 'VIDEO' }, 'CATEGORY_NOT_OWN_CODE'], [{ folder: 'KEPT' }, 'CATEGORY_NOT_OWN_CODE'], [{ folder: 'VAULT' }, 'INVALID_INPUT'],
    [{ recoveryKey: undefined }, 'INVALID_INPUT'], [{ recoveryKey: 'x' }, 'INVALID_INPUT'], [{ wrappedKey: 'x' }, 'INVALID_INPUT'],
  ])('%j se refuse', async (change, code) => {
    const w = await older();
    await expect(keep(w, w.session, change)).rejects.toMatchObject({ code });
  });
});
