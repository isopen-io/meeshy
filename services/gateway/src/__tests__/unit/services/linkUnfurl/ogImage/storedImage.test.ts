/**
 * @jest-environment node
 *
 * L'IMAGE D'APERÇU NE LIT QUE LE STOCKAGE, PAR UNE CLÉ (#21169) — jamais une
 * adresse qu'on irait chercher au dehors, jamais un fichier scellé, jamais un
 * fichier plus lourd que ce qu'un aperçu décode.
 */

import { describe, it, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { MediaObjectStore } from '../../../../../services/storage/objects/MediaObjectStore';
import { storageKeyOfMediaUrl, storedMediaImageLoader, storedMediaStreamReader } from '../../../../../services/linkUnfurl/ogImage/storedImage';

const KEY = '2026/11/66f0c0ffee0000000000aaaa/plage_1080w.webp';

describe('La clé qu’une colonne de média désigne', () => {
  it('une clé datée, ou l’adresse de flux de la passerelle (relative ou absolue), décodée', () => {
    expect(storageKeyOfMediaUrl(KEY)).toBe(KEY);
    expect(storageKeyOfMediaUrl(`/api/v1/attachments/file/${encodeURIComponent(KEY)}`)).toBe(KEY);
    expect(storageKeyOfMediaUrl(`https://gate.meeshy.me/api/v1/attachments/file/${encodeURIComponent(KEY)}`)).toBe(KEY);
  });

  it('une adresse tierce, une remontée de dossier ou rien du tout n’ont pas de clé', () => {
    expect(storageKeyOfMediaUrl('https://cdn.exemple.org/plage.jpg')).toBeNull();
    expect(storageKeyOfMediaUrl(`/api/v1/attachments/file/${encodeURIComponent('../../etc/passwd')}`)).toBeNull();
    expect(storageKeyOfMediaUrl('/api/v1/attachments/file/%E0%A4%A')).toBeNull();
    expect(storageKeyOfMediaUrl(null)).toBeNull();
    expect(storageKeyOfMediaUrl('')).toBeNull();
  });
});

describe('Une clé sous une racine NON datée que le stockage sert (#21367)', () => {
  const VIGNETTE = 'snapshots/snapshot_822481cb-944c-4e05-b138-b4ded698a853.jpg';

  it('la vignette d’un média recopié à la publication (`snapshots/…`), nue ou par l’adresse de flux', () => {
    expect(storageKeyOfMediaUrl(VIGNETTE)).toBe(VIGNETTE);
    expect(storageKeyOfMediaUrl(`/api/v1/attachments/file/${VIGNETTE}`)).toBe(VIGNETTE);
    expect(storageKeyOfMediaUrl(`https://gate.meeshy.me/api/v1/attachments/file/${encodeURIComponent(VIGNETTE)}`)).toBe(VIGNETTE);
  });

  it('une remontée, une adresse tierce, un fichier caché ou une racine que le stockage ne nomme pas restent sans clé', () => {
    expect(storageKeyOfMediaUrl('snapshots/../../etc/passwd')).toBeNull();
    expect(storageKeyOfMediaUrl('snapshots/.tus-resumable/envoi')).toBeNull();
    expect(storageKeyOfMediaUrl('snapshots/')).toBeNull();
    expect(storageKeyOfMediaUrl('snapshots')).toBeNull();
    expect(storageKeyOfMediaUrl('/snapshots/x.jpg')).toBeNull();
    expect(storageKeyOfMediaUrl('https://ailleurs.example/snapshots/x.jpg')).toBeNull();
    expect(storageKeyOfMediaUrl('ailleurs.example/x.jpg')).toBeNull();
    expect(storageKeyOfMediaUrl('etc/passwd')).toBeNull();
  });

  it('le chargeur lit la vignette sous `snapshots/`', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'og-snap-'));
    mkdirSync(path.join(root, 'snapshots'), { recursive: true });
    writeFileSync(path.join(root, VIGNETTE), Buffer.from('vignette du réel'));
    const load = storedMediaImageLoader({ uploadRoot: root, mirror: null, atRest: null });
    expect((await load({ key: storageKeyOfMediaUrl(VIGNETTE) as string, width: null, height: null }))?.toString()).toBe('vignette du réel');
  });
});

describe('Le chargeur', () => {
  const racine = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'og-stored-'));
    mkdirSync(path.join(root, path.dirname(KEY)), { recursive: true });
    writeFileSync(path.join(root, KEY), Buffer.from('octets de l’image'));
    return root;
  };

  it('rend les octets du fichier que la clé désigne', async () => {
    const load = storedMediaImageLoader({ uploadRoot: racine(), mirror: null, atRest: null });
    expect((await load({ key: KEY, width: null, height: null }))?.toString()).toBe('octets de l’image');
  });

  it('un fichier absent, une clé dangereuse ou un fichier trop lourd : rien', async () => {
    const root = racine();
    const load = storedMediaImageLoader({ uploadRoot: root, mirror: null, atRest: null });
    expect(await load({ key: '2026/11/66f0c0ffee0000000000aaaa/absent.webp', width: null, height: null })).toBeNull();
    expect(await load({ key: '../secret', width: null, height: null })).toBeNull();
    const petit = storedMediaImageLoader({ uploadRoot: root, mirror: null, atRest: null }, 4);
    expect(await petit({ key: KEY, width: null, height: null })).toBeNull();
  });
});

describe('Le son d’un aperçu se sert EN FLUX, jamais chargé en mémoire (#24427)', () => {
  const SON = '2026/11/66f0c0ffee0000000000aaaa/voix.m4a';
  const racine = (octets: Buffer) => {
    const root = mkdtempSync(path.join(tmpdir(), 'og-audio-'));
    mkdirSync(path.join(root, path.dirname(SON)), { recursive: true });
    writeFileSync(path.join(root, SON), octets);
    return root;
  };
  const lireFlux = async (flux: NodeJS.ReadableStream): Promise<Buffer> => {
    const morceaux: Buffer[] = [];
    for await (const morceau of flux) morceaux.push(Buffer.from(morceau as Uint8Array));
    return Buffer.concat(morceaux);
  };

  it('rend un flux et sa taille, pas un tampon', async () => {
    const ouvrir = storedMediaStreamReader({ uploadRoot: racine(Buffer.from('octets du son')), mirror: null, atRest: null });
    const servi = await ouvrir(SON);
    expect(servi).not.toBeNull();
    expect(Buffer.isBuffer(servi)).toBe(false);
    expect(servi?.size).toBe(13);
    expect((await lireFlux(servi!.stream)).toString()).toBe('octets du son');
  });

  it('un fichier plus lourd que la borne, absent ou à clé dangereuse : rien', async () => {
    const root = racine(Buffer.from('octets du son'));
    expect(await storedMediaStreamReader({ uploadRoot: root, mirror: null, atRest: null }, 4)(SON)).toBeNull();
    expect(await storedMediaStreamReader({ uploadRoot: root, mirror: null, atRest: null })('2026/11/66f0c0ffee0000000000aaaa/absent.m4a')).toBeNull();
    expect(await storedMediaStreamReader({ uploadRoot: root, mirror: null, atRest: null })('../secret')).toBeNull();
  });

  describe('la lecture s’arrête des deux côtés', () => {
    const ouvert = async (taille: number, source: Readable) => {
      const seau = { head: async () => ({ size: taille, etag: 'e' }), read: async () => source } as unknown as MediaObjectStore;
      const servi = await storedMediaStreamReader({ uploadRoot: '/absent', mirror: seau, atRest: null })(SON);
      servi!.stream.on('error', () => undefined);
      return servi!.stream;
    };
    const sansFin = () => new Readable({ read() { this.push(Buffer.alloc(1024)); } });
    const unTour = () => new Promise((suite) => setTimeout(suite, 20));

    it('un lecteur qui s’en va ferme le fichier', async () => {
      const source = sansFin();
      const flux = await ouvert(1_000_000, source);
      await new Promise((lu) => flux.once('data', lu));
      flux.destroy();
      await unTour();
      expect(source.destroyed).toBe(true);
    });

    it('un fichier plus long qu’annoncé est coupé, et fermé', async () => {
      const source = sansFin();
      const flux = await ouvert(1_500, source);
      const erreur = await new Promise<Error>((suite) => flux.once('error', suite).resume());
      await unTour();
      expect(erreur.message).toBe('stored media larger than announced');
      expect(source.destroyed).toBe(true);
    });

    it('un fichier illisible en cours de route rend son erreur au lecteur', async () => {
      const source = new Readable({ read: () => undefined });
      source.push(Buffer.alloc(1024));
      const flux = await ouvert(1_000_000, source);
      const erreur = new Promise<Error>((suite) => flux.once('error', suite));
      await new Promise((lu) => flux.once('data', lu));
      source.destroy(new Error('EIO'));
      expect((await erreur).message).toBe('EIO');
    });
  });
});
