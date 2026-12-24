/** @jest-environment node */
/**
 * Le coffre des messages gardés, contre un MongoDB et un disque RÉELS (#26336) :
 * une copie est scellée, unique, liée à ce qu'elle dit d'elle, et sa destruction
 * emporte ses fichiers avant sa ligne.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { DAY, HOUR, fromNow, type World } from '../message-lifetime/mongo-world';
import {
  copiesOfReport,
  destroyDueCopies,
  destroyLapsedCopiesOf,
  destroyReportCopies,
  openCopy,
  openCopyFile,
  reportsWithCopies,
  sealCopy,
  setReportCopiesDeadline,
  tidyVault,
  VaultUnavailableError,
  type CopyToSeal,
  type FileToKeep,
} from '../../../services/evidence/messageVault';
import { prismaName } from '../../../migrations/named/declared-indexes';
import { SEALED_MESSAGE_COPY_INDEXES } from '../../../migrations/named/sealed-message-copy-indexes';

jest.setTimeout(120_000);

const hex = () => randomBytes(12).toString('hex');
const SECRET = 'je sais où tu habites';
const PICTURE = 'une image '.repeat(30_000);

const bytes = (text: string) => ({ size: Buffer.byteLength(text), open: async () => Readable.from([Buffer.from(text)]) });
const aFile = (over: Partial<FileToKeep> = {}): FileToKeep => ({ name: 'a', caption: null, mimeType: 'text/plain', size: 1, bytes: bytes('a'), ...over });
const TEXT_BODY: CopyToSeal['body'] = {
  content: SECRET, language: 'fr', messageType: 'text', messageSource: 'user', senderName: 'Awa', place: null, sticker: null, poll: null,
};

const aCopy = (over: Partial<CopyToSeal> = {}): CopyToSeal => ({
  messageId: hex(), conversationId: hex(), senderParticipantId: hex(), senderUserId: hex(),
  sentAt: fromNow(-3 * DAY), origin: 'lifetime', reportId: null, proven: true, destroyAfter: fromNow(DAY),
  body: TEXT_BODY,
  files: [],
  ...over,
});

const read = async (stream: Readable) => {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};

describeWithMongod('le coffre des messages gardés (#26336)', () => {
  let server: ReplicaSet;
  let prisma: World;
  let uploadRoot: string;
  const before = process.env.SECRETS_AT_REST_KEY;

  const vault = () => ({ prisma, uploadRoot });
  const rows = () => prisma.sealedMessageCopy.findMany({ orderBy: { createdAt: 'asc' } });
  const onDisk = async () => {
    const names = await readdir(path.join(uploadRoot, '.evidence'), { recursive: true, withFileTypes: true }).catch(() => []);
    return names.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  };

  beforeAll(async () => {
    server = await startReplicaSet();
    prisma = realPrisma(server.url('vault'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await server?.stop();
    if (before === undefined) delete process.env.SECRETS_AT_REST_KEY;
    else process.env.SECRETS_AT_REST_KEY = before;
  });
  beforeEach(async () => {
    process.env.SECRETS_AT_REST_KEY = randomBytes(32).toString('base64');
    uploadRoot = await mkdtemp(path.join(tmpdir(), 'meeshy-vault-'));
    await prisma.$runCommandRaw({ dropDatabase: 1 });
    await prisma.$runCommandRaw({
      createIndexes: 'SealedMessageCopy',
      indexes: SEALED_MESSAGE_COPY_INDEXES.filter(({ collection }) => collection === 'SealedMessageCopy')
        .map((spec) => ({ name: prismaName(spec), key: spec.key, unique: spec.unique })),
    });
  });
  afterEach(async () => {
    await rm(uploadRoot, { recursive: true, force: true });
  });

  it('rien de ce qu’elle garde ne se lit en base ni sur le disque ; ouverte, elle rend tout', async () => {
    const copy = aCopy({
      body: { ...TEXT_BODY, messageSource: 'agent', poll: { question: 'On y va ?', options: ['oui', 'non'] } },
      files: [aFile({ name: 'photo.jpg', caption: 'regarde', mimeType: 'image/jpeg', size: 12, bytes: bytes(PICTURE) }), aFile({ name: 'film.mp4', mimeType: 'video/mp4', size: 9e8, bytes: null })],
    });
    expect(await sealCopy(vault(), copy)).toBe('sealed');

    const [row] = await rows();
    expect(JSON.stringify(row)).not.toContain(SECRET);
    for (const told of ['photo.jpg', 'regarde', 'On y va', 'Awa', 'agent']) expect(JSON.stringify(row)).not.toContain(told);
    const files = await onDisk();
    expect(files).toHaveLength(1);
    expect(await readFile(files[0], 'latin1')).not.toContain('une image');

    const opened = openCopy(row);
    expect(opened).toEqual({
      content: SECRET, language: 'fr', messageType: 'text', messageSource: 'agent', senderName: 'Awa', place: null, sticker: null,
      poll: { question: 'On y va ?', options: ['oui', 'non'] },
      files: [
        { name: 'photo.jpg', caption: 'regarde', mimeType: 'image/jpeg', size: Buffer.byteLength(PICTURE), kept: true },
        { name: 'film.mp4', caption: null, mimeType: 'video/mp4', size: 9e8, kept: false },
      ],
    });
    expect(await read((await openCopyFile(vault(), row, 0))!.stream)).toBe(PICTURE);
    expect(await openCopyFile(vault(), row, 1)).toBeNull();
    expect(await openCopyFile(vault(), row, 7)).toBeNull();
  });

  it('un message n’a qu’une copie par origine et par signalement', async () => {
    const copy = aCopy({ files: [aFile()] });
    expect(await sealCopy(vault(), copy)).toBe('sealed');
    expect(await sealCopy(vault(), copy)).toBe('already-kept');
    expect(await sealCopy(vault(), { ...copy, origin: 'report', reportId: hex(), destroyAfter: null })).toBe('sealed');
    expect(await rows()).toHaveLength(2);
    expect(await onDisk()).toHaveLength(2);
  });

  it('deux écritures au même instant laissent une copie et un seul dossier', async () => {
    const copy = aCopy({ files: [aFile({ bytes: bytes(PICTURE) })] });
    const outcomes = await Promise.all([sealCopy(vault(), copy), sealCopy(vault(), copy), sealCopy(vault(), copy)]);

    expect([...outcomes].sort()).toEqual(['already-kept', 'already-kept', 'sealed']);
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect(await onDisk()).toHaveLength(1);
    expect(await read((await openCopyFile(vault(), row, 0))!.stream)).toBe(PICTURE);
  });

  it('sans clé de scellement, elle refuse et n’écrit rien', async () => {
    delete process.env.SECRETS_AT_REST_KEY;
    await expect(sealCopy(vault(), aCopy())).rejects.toBeInstanceOf(VaultUnavailableError);
    expect(await rows()).toEqual([]);
    expect(await onDisk()).toEqual([]);
  });

  it('un fichier qui manque en route n’écrit ni ligne ni reste', async () => {
    const vanished = { size: 4, open: async () => null };
    const copy = aCopy({ files: [aFile({ bytes: bytes('bien') }), aFile({ name: 'b', size: 4, bytes: vanished })] });
    await expect(sealCopy(vault(), copy)).rejects.toThrow();
    expect(await rows()).toEqual([]);
    expect(await onDisk()).toEqual([]);
  });

  it.each([
    ['son auteur', { senderUserId: 'c'.repeat(24) }],
    ['son message', { messageId: 'c'.repeat(24) }],
    ['sa date', { sentAt: new Date('2026-01-01T00:00:00.000Z') }],
    ['ce qui la prouve', { proven: false }],
  ])('changer %s dans la base la rend illisible', async (_, data) => {
    await sealCopy(vault(), aCopy());
    const [row] = await rows();
    const altered = await prisma.sealedMessageCopy.update({ where: { id: row.id }, data });
    expect(() => openCopy(altered)).toThrow();
  });

  it('un texte posé en clair dans la base n’est pas une copie', async () => {
    await sealCopy(vault(), aCopy());
    const [row] = await rows();
    const forged = JSON.stringify({ v: 1, ...TEXT_BODY, content: 'fabriqué', files: [] });
    expect(() => openCopy({ ...row, payload: forged })).toThrow();
  });

  it('se détruit à sa date, fichiers compris, jamais avant et jamais sans date', async () => {
    const files = [aFile()];
    await sealCopy(vault(), aCopy({ destroyAfter: fromNow(-HOUR), files }));
    await sealCopy(vault(), aCopy({ destroyAfter: fromNow(HOUR), files }));
    await sealCopy(vault(), aCopy({ origin: 'report', reportId: hex(), destroyAfter: null, files }));

    expect(await destroyDueCopies(vault(), new Date())).toEqual({ destroyed: 1, resisted: 0 });
    expect((await rows()).map(({ destroyAfter }) => destroyAfter === null || destroyAfter > new Date())).toEqual([true, true]);
    expect(await onDisk()).toHaveLength(2);
  });

  it('un dossier qui résiste garde sa ligne, et la passe suivante la reprend', async () => {
    await sealCopy(vault(), aCopy({ destroyAfter: fromNow(-HOUR), files: [aFile()] }));
    const erase = jest.fn(async () => { throw new Error('EBUSY'); });
    expect(await destroyDueCopies({ ...vault(), erase }, new Date())).toEqual({ destroyed: 0, resisted: 1 });
    expect(await rows()).toHaveLength(1);

    expect(await destroyDueCopies(vault(), new Date())).toEqual({ destroyed: 1, resisted: 0 });
    expect(await rows()).toEqual([]);
    expect(await onDisk()).toEqual([]);
  });

  it('la suppression d’un compte emporte les copies de ses messages échus, pas les pièces d’un signalement', async () => {
    const senderUserId = hex();
    const reportId = hex();
    await sealCopy(vault(), aCopy({ senderUserId }));
    await sealCopy(vault(), aCopy({ senderUserId }));
    await sealCopy(vault(), aCopy({ senderUserId, origin: 'report', reportId, destroyAfter: null }));
    await sealCopy(vault(), aCopy());

    expect(await destroyLapsedCopiesOf(vault(), senderUserId)).toEqual({ destroyed: 2, resisted: 0 });
    expect(await copiesOfReport(vault(), reportId)).toHaveLength(1);
    expect(await rows()).toHaveLength(2);
  });

  it('une destruction voulue qui résiste revient seule, à la passe suivante', async () => {
    const [senderUserId, reportId] = [hex(), hex()];
    const erase = async () => { throw new Error('EBUSY'); };
    await sealCopy(vault(), aCopy({ senderUserId, destroyAfter: fromNow(300 * DAY), files: [aFile()] }));
    await sealCopy(vault(), aCopy({ origin: 'report', reportId, destroyAfter: null, files: [aFile()] }));

    expect(await destroyLapsedCopiesOf({ ...vault(), erase }, senderUserId)).toEqual({ destroyed: 0, resisted: 1 });
    expect(await destroyReportCopies({ ...vault(), erase }, reportId)).toEqual({ destroyed: 0, resisted: 1 });
    expect(await destroyDueCopies(vault(), new Date())).toEqual({ destroyed: 2, resisted: 0 });
    expect(await rows()).toEqual([]);
    expect(await onDisk()).toEqual([]);
  });

  it('les pièces d’un signalement prennent sa date, la perdent, et partent avec lui', async () => {
    const reportId = hex();
    await sealCopy(vault(), aCopy({ origin: 'report', reportId, destroyAfter: null }));
    await sealCopy(vault(), aCopy({ origin: 'report', reportId, destroyAfter: null }));
    const deadline = fromNow(180 * DAY);

    await setReportCopiesDeadline(vault(), reportId, deadline);
    expect((await rows()).map(({ destroyAfter }) => destroyAfter?.getTime())).toEqual([deadline.getTime(), deadline.getTime()]);
    await setReportCopiesDeadline(vault(), reportId, null);
    expect((await rows()).map(({ destroyAfter }) => destroyAfter)).toEqual([null, null]);
    expect(await destroyReportCopies(vault(), reportId)).toEqual({ destroyed: 2, resisted: 0 });
    expect(await rows()).toEqual([]);
  });

  it('les signalements qui ont des copies se lisent par page, avec la date que toutes portent', async () => {
    const [first, second, third] = [hex(), hex(), hex()].sort();
    const at = fromNow(DAY);
    const pieceOf = (reportId: string, destroyAfter: Date | null) => sealCopy(vault(), aCopy({ origin: 'report', reportId, destroyAfter }));
    await pieceOf(first, at);
    await pieceOf(first, at);
    await pieceOf(second, at);
    await pieceOf(second, null);
    await pieceOf(third, null);
    await sealCopy(vault(), aCopy());

    const page = await reportsWithCopies(vault(), { after: null, take: 2 });
    expect(page).toEqual([
      { reportId: first, agreed: true, destroyAfter: at, lastSealedAt: expect.any(Date) },
      expect.objectContaining({ reportId: second, agreed: false }),
    ]);
    expect(await reportsWithCopies(vault(), { after: second, take: 2 })).toEqual([
      { reportId: third, agreed: true, destroyAfter: null, lastSealedAt: expect.any(Date) },
    ]);
  });

  it('un arrêt entre les fichiers et la ligne se répare : placé si la ligne existe, effacé sinon', async () => {
    await sealCopy(vault(), aCopy({ files: [aFile({ bytes: bytes(PICTURE) })] }));
    const [row] = await rows();
    const evidence = path.join(uploadRoot, '.evidence');
    const pending = path.join(evidence, '.pending');
    await rename(path.join(evidence, row.id), path.join(pending, row.id));
    const [orphan, recent] = [hex(), hex()];
    for (const name of [orphan, recent]) {
      await mkdir(path.join(pending, name), { recursive: true });
      await writeFile(path.join(pending, name, '0'), 'reste');
    }
    await utimes(path.join(pending, orphan), fromNow(-2 * HOUR), fromNow(-2 * HOUR));

    await tidyVault(vault(), new Date());
    expect((await readdir(evidence)).sort()).toEqual(['.pending', row.id].sort());
    expect(await readdir(pending)).toEqual([recent]);
    expect(await read((await openCopyFile(vault(), row, 0))!.stream)).toBe(PICTURE);
  });

  it('un disque qui refuse d’écrire ne laisse aucune copie', async () => {
    await writeFile(path.join(uploadRoot, '.evidence'), 'un fichier à la place du dossier');
    await expect(sealCopy(vault(), aCopy({ files: [aFile()] }))).rejects.toThrow();
    expect(await rows()).toEqual([]);
  });
});
