/**
 * UN ACTIF DE MEESHY A LA FORME QU'UN TIERS OBTIENT (#23144) : le portail des actifs et la conversion des
 * films de Meeshy écrivent le `.lottie` publié par le même écrivain (`packPublishedStickerFilm`,
 * `@meeshy/shared/utils/sticker-film-package`). Ici : un film admis par le portail a les octets de cet
 * écrivain, et un actif `.lottie` rangé au magasin des packs, repassé par le portail, redonne ses
 * octets, donc son adresse.
 *
 * Le portail coûte 13 ms par film : le magasin entier (5 794 actifs, repassés le 2026-12-11 en 74 s, tous
 * à l'identique) ne se rejoue pas à chaque poussée. Le témoin en repasse un actif sur seize, dans l'ordre
 * des noms, et les seize plus lourds, ceux qui frôlent les bornes du portail. La conversion, elle, rejoue
 * le magasin entier, depuis `apps/web` : `bun scripts/sticker-rescale/run.ts --check`, qui est aussi le
 * remède d'un actif qui dérive (sans `--check`).
 *
 * @jest-environment node
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { packPublishedStickerFilm } from '@meeshy/shared/utils/sticker-film-package';
import { admitStickerAsset, type StickerAssetOutcome } from '../stickerAssetGate';
import { dotLottieOf, publishedFilm, publishedLayer } from './zip-archive.fixtures';

const STORE = join(__dirname, '..', '..', '..', '..', 'assets', 'packs');

const admittedBytes = (outcome: StickerAssetOutcome): Buffer => {
  if (outcome.ok === false) throw new Error(`refusé : ${JSON.stringify(outcome.refusals)}`);
  return outcome.asset.bytes;
};

const fixed = (k: number | readonly number[]) => ({ a: 0, k });
/** L'ombre de la découpe, ses six réglages nommés par un tiers autrement qu'After Effects. */
const shadow = {
  ty: 25,
  nm: 'Ombre portée',
  np: 8,
  ix: 1,
  en: 1,
  ef: [
    { ty: 2, nm: 'Couleur', ix: 1, v: fixed([0.11, 0.098, 0.255, 1]) },
    { ty: 0, nm: 'Opacité', ix: 2, v: fixed(63.75) },
    { ty: 0, nm: 'Direction', ix: 3, v: fixed(180) },
    { ty: 0, nm: 'Distance', ix: 4, v: fixed(5.59) },
    { ty: 0, nm: 'Flou', ix: 5, v: fixed(22.34) },
    { ty: 7, nm: 'Ombre seule', ix: 6, v: fixed(0) },
  ],
};

describe('le portail écrit le .lottie publié par l’écrivain partagé (#23144)', () => {
  it('un film admis a, octet pour octet, l’actif que la conversion des films de Meeshy range pour le même film', async () => {
    const film = publishedFilm({ nm: 'chats.dodo', layers: [publishedLayer(), { ...publishedLayer(), ind: 2, nm: 'cut', ef: [shadow] }] });
    const admitted = admittedBytes(await admitStickerAsset(dotLottieOf(film, { id: 'chats.dodo' })));
    expect(admitted.equals(Buffer.from(packPublishedStickerFilm(film)))).toBe(true);
  });
});

describe('le magasin des packs est un point fixe du portail (#23144)', () => {
  const SAMPLE_STRIDE = 16;
  const HEAVIEST = 16;
  const stored = readdirSync(STORE)
    .filter((name) => name.endsWith('.lottie'))
    .sort();
  const heaviest = stored
    .map((name) => ({ name, bytes: statSync(join(STORE, name)).size }))
    .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
    .slice(0, HEAVIEST)
    .map(({ name }) => name);
  const sample = [...new Set([...stored.filter((_, index) => index % SAMPLE_STRIDE === 0), ...heaviest])];

  it('porte les films de Meeshy, et le témoin en repasse plus de trois cents (il ne passe pas à vide)', () => {
    expect(stored.length).toBeGreaterThan(5000);
    expect(sample.length).toBeGreaterThan(300);
  });

  it('un actif .lottie sur seize, et les seize plus lourds, repassés par admitStickerAsset, redonnent leurs octets', async () => {
    const drifted = await sample.reduce<Promise<readonly string[]>>(async (previous, name) => {
      const done = await previous;
      const bytes = readFileSync(join(STORE, name));
      const outcome = await admitStickerAsset(bytes, { format: 'lottie' });
      return outcome.ok === true && outcome.asset.bytes.equals(bytes) ? done : [...done, name];
    }, Promise.resolve([]));
    expect(drifted).toEqual([]);
  }, 120_000);
});
