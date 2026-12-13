/**
 * LIRE UN `.lottie` VENU D'UN INCONNU (#23143, #22860) : la passerelle ouvre l'archive d'un tiers, et n'en
 * garde que le film. Chaque piège d'une archive hostile a son témoin : bombe, traversée de chemin, lien,
 * chiffrement, doublon, en-têtes qui se contredisent, octets glissés devant ou derrière.
 *
 * @jest-environment node
 */
import { deflateRawSync } from 'node:zlib';
import { DOT_LOTTIE_READ_LIMITS, packDotLottie, readDotLottie } from '../dotLottie';
import { dotLottieOf, publishedFilm, zipOf, type ZipEntrySpec } from './zip-archive.fixtures';

const film = JSON.stringify(publishedFilm());
const manifest = (id = 'essai') => ({ name: 'manifest.json', data: JSON.stringify({ version: '1', animations: [{ id }] }) });
const animation = (over: Partial<ZipEntrySpec> = {}): ZipEntrySpec => ({ name: 'animations/essai.json', data: film, ...over });

const refusalOf = async (archive: Buffer) => {
  const reading = await readDotLottie(archive);
  return reading.ok === true ? null : reading.refusal;
};
const reasonOf = async (archive: Buffer) => (await refusalOf(archive))?.reason ?? 'admis';

describe('readDotLottie — le film d’un .lottie, et rien d’autre', () => {
  it('rend le film d’un paquet écrit par la passerelle', async () => {
    const reading = await readDotLottie(await packDotLottie({ id: 'chats.dodo', json: film }));
    expect(reading.ok && reading.film.toString('utf8')).toBe(film);
  });

  it.each([
    ['un dotLottie 2 (`a/`)', dotLottieOf(publishedFilm(), { folder: 'a' })],
    ['des entrées rangées sans compression', dotLottieOf(publishedFilm(), { method: 0 })],
    ['des dossiers déclarés, comme les écrit JSZip', zipOf([{ name: 'animations/', data: '' }, manifest(), animation()])],
    ['aucun manifeste', zipOf([animation()])],
    ['un descripteur de données après chaque entrée', zipOf([{ ...manifest(), descriptor: true }, animation({ descriptor: true })])],
    ['un commentaire d’archive', zipOf([manifest(), animation()], { comment: 'exporté par un outil' })],
  ])('lit %s', async (_label, archive) => {
    const reading = await readDotLottie(archive);
    expect(reading.ok && reading.film.toString('utf8')).toBe(film);
  });

  it('refuse ce qui n’est pas une archive lisible', async () => {
    expect(await reasonOf(Buffer.from('PK\u0003\u0004 tronqué', 'latin1'))).toBe('archive-malformed');
    expect(await reasonOf(Buffer.alloc(0))).toBe('archive-malformed');
    const archive = dotLottieOf(publishedFilm());
    expect(await reasonOf(archive.subarray(0, archive.length - 5))).toBe('archive-malformed');
  });

  describe('une bombe de compression ne se déplie pas', () => {
    it('refuse sans rien déplier un film qui DÉCLARE plus que le plafond', async () => {
      const limit = DOT_LOTTIE_READ_LIMITS.maxFilmBytes;
      expect(await refusalOf(zipOf([animation({ declaredSize: limit + 1 })]))).toEqual({
        reason: 'archive-too-large',
        path: 'animations/essai.json',
        found: limit + 1,
        limit,
      });
    });

    it('arrête au poids déclaré un film qui MENT sur son poids, sans allouer ce qu’il cache', async () => {
      const bomb = deflateRawSync(Buffer.alloc(64 * 1024 * 1024, 0x20), { level: 9 });
      const archive = zipOf([animation({ packed: bomb, declaredSize: 1_000, declaredCrc: 0 })]);
      const before = process.memoryUsage().arrayBuffers;
      const started = performance.now();
      const refusal = await refusalOf(archive);
      expect({
        reason: refusal?.reason,
        fast: performance.now() - started < 500,
        bounded: process.memoryUsage().arrayBuffers - before < 16 * 1024 * 1024,
      }).toEqual({ reason: 'archive-malformed', fast: true, bounded: true });
    });

    it('refuse un manifeste qui déclare plus que son propre plafond', async () => {
      const big = 'x'.repeat(DOT_LOTTIE_READ_LIMITS.maxManifestBytes);
      expect(await refusalOf(zipOf([{ name: 'manifest.json', data: `${big} ` }, animation()]))).toEqual({
        reason: 'archive-too-large',
        path: 'manifest.json',
        found: DOT_LOTTIE_READ_LIMITS.maxManifestBytes + 1,
        limit: DOT_LOTTIE_READ_LIMITS.maxManifestBytes,
      });
    });

    it('refuse une archive plus lourde que son plafond, sans la parcourir', async () => {
      const heavy = Buffer.concat([dotLottieOf(publishedFilm()), Buffer.alloc(DOT_LOTTIE_READ_LIMITS.maxArchiveBytes)]);
      expect(await refusalOf(heavy)).toEqual({
        reason: 'too-heavy',
        path: '',
        found: heavy.length,
        limit: DOT_LOTTIE_READ_LIMITS.maxArchiveBytes,
      });
    });

    it('refuse plus d’entrées que le plafond, avant de les lire', async () => {
      const many = Array.from({ length: DOT_LOTTIE_READ_LIMITS.maxEntries + 1 }, (_, index) => ({ name: `x${index}`, data: '' }));
      expect(await reasonOf(zipOf(many))).toBe('archive-too-many-entries');
    });
  });

  it.each([
    '../essai.json',
    '/animations/essai.json',
    'animations/../../essai.json',
    'animations/./essai.json',
    'animations//essai.json',
    'animations\\essai.json',
    'C:animations/essai.json',
    'animations/es\u0000sai.json',
    '',
  ])('refuse le chemin « %s », qui sort de l’archive ou s’y cache', async (name) => {
    expect(await reasonOf(zipOf([manifest(), animation({ name })]))).toBe('archive-unsafe-path');
  });

  it.each([
    ['un lien symbolique', 0o120777],
    ['un tube nommé', 0o010644],
    ['un périphérique', 0o060644],
  ])('refuse une entrée qui est %s', async (_label, mode) => {
    expect(await reasonOf(zipOf([manifest(), animation({ externalAttributes: mode * 0x10000 })]))).toBe('archive-link');
  });

  it('refuse une entrée chiffrée', async () => {
    expect(await reasonOf(zipOf([manifest(), animation({ flags: 0x01 })]))).toBe('archive-encrypted');
  });

  it.each([9, 12, 14, 93, 99])('refuse la méthode de compression %i', async (method) => {
    expect(await refusalOf(zipOf([manifest(), animation({ method, packed: Buffer.from(film) })]))).toMatchObject({
      reason: 'archive-malformed',
      path: 'animations/essai.json',
    });
  });

  it('refuse deux entrées du même nom : deux lecteurs n’y liraient pas le même film', async () => {
    expect(await reasonOf(zipOf([manifest(), animation(), animation({ data: JSON.stringify(publishedFilm({ op: 30 })) })]))).toBe(
      'archive-duplicate-entry'
    );
  });

  it('refuse une archive sans film, ou qui en porte plusieurs', async () => {
    expect(await refusalOf(zipOf([manifest()]))).toMatchObject({ reason: 'archive-film-count', found: 0, limit: 1 });
    expect(await refusalOf(zipOf([animation(), animation({ name: 'animations/autre.json' })]))).toMatchObject({
      reason: 'archive-film-count',
      found: 2,
      limit: 1,
    });
  });

  it.each(['images/img_0.png', 'i/img_0.png', 'images/'])('refuse l’image embarquée « %s »', async (name) => {
    expect(await refusalOf(zipOf([manifest(), animation(), { name, data: name.endsWith('/') ? '' : 'PNG' }]))).toEqual({
      reason: 'archive-embedded-image',
      path: name,
    });
  });

  it.each(['notes.txt', '__MACOSX/._essai.json', 's/machine.json', 't/theme.json', 'animations/essai.lottie'])(
    'refuse l’entrée inconnue « %s »',
    async (name) => {
      expect(await refusalOf(zipOf([manifest(), animation(), { name, data: '{}' }]))).toEqual({ reason: 'archive-unknown-entry', path: name });
    }
  );

  it('refuse un manifeste illisible, ou qui ne nomme pas le film de l’archive', async () => {
    expect(await reasonOf(zipOf([{ name: 'manifest.json', data: 'pas du json' }, animation()]))).toBe('archive-manifest');
    expect(await reasonOf(zipOf([manifest('autre'), animation()]))).toBe('archive-manifest');
    const two = JSON.stringify({ animations: [{ id: 'essai' }, { id: 'autre' }] });
    expect(await reasonOf(zipOf([{ name: 'manifest.json', data: two }, animation()]))).toBe('archive-manifest');
  });

  describe('des en-têtes qui se contredisent sont une archive malformée', () => {
    it.each([
      ['une somme de contrôle fausse', zipOf([manifest(), animation({ declaredCrc: 0x12345678 })])],
      ['un nom local qui n’est pas le nom du répertoire', zipOf([manifest(), animation({ localName: 'animations/autre.json' })])],
      ['des drapeaux locaux qui ne sont pas ceux du répertoire', zipOf([manifest(), animation({ localFlags: 0x0800 })])],
      ['un poids rangé qui ne se déplie pas au poids déclaré', zipOf([manifest(), animation({ declaredSize: film.length - 1 })])],
      ['une entrée rangée telle quelle plus courte que son poids', zipOf([manifest(), animation({ method: 0, declaredSize: film.length + 3 })])],
      ['des octets glissés devant la première entrée', zipOf([manifest(), animation()], { prefix: Buffer.from('%PDF-1.7\n') })],
      ['des octets après la fin du répertoire', zipOf([manifest(), animation()], { trailing: Buffer.from('reste') })],
      ['un compte d’entrées qui ment', zipOf([manifest(), animation()], { declaredEntries: 1 })],
      ['une archive ZIP64', zipOf([manifest(), animation()], { zip64: true })],
    ])('%s', async (_label, archive) => {
      expect(await reasonOf(archive)).toBe('archive-malformed');
    });
  });

  it('nomme une entrée hostile par ses seuls caractères imprimables, et jamais plus de 80', async () => {
    const name = `notes-${'é'.repeat(120)}.txt`;
    const refusal = await refusalOf(zipOf([manifest(), animation(), { name, data: '' }]));
    expect(refusal?.reason).toBe('archive-unknown-entry');
    expect(refusal?.path).toMatch(/^notes-\?+$/);
    expect(refusal?.path.length).toBe(80);
  });
});
