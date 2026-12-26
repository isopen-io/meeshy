import { describe, expect, test } from 'bun:test';
import { readKernelKept } from '@meeshy/shared/types/kernel-kept';

import kotlinLinks from '../../../../../packages/shared/fixtures/kernel-kept-sealed/kotlin-links.json';
import swiftLinks from '../../../../../packages/shared/fixtures/kernel-kept-sealed/swift-links.json';

import { bytesOf, decodeBase64Url } from './bytes';
import { openManifestText, openPart, unwrapCategoryKey, unwrapItemKey } from './kernel-crypto';
import { isHeld, kernelLink, manifestOf } from './kernel-incoming';
import { isSameLink, linkOf, keptShelfOf, type KernelLinkTarget } from './kernel-kept';
import { decodeManifest, encodeManifest } from './kernel-manifest';

const hex = (text: string) => bytesOf((text.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)));
const POST: KernelLinkTarget = { kind: 'post', id: '64f0c0ffee0000000000b001', type: 'STORY' };
const COMMUNITY: KernelLinkTarget = { kind: 'community', id: '64f0c0ffee0000000000c001' };
const jsonOf = (target: KernelLinkTarget, title: string): string => encodeManifest(manifestOf(kernelLink(target, title), Date.parse('2026-12-23T10:00:00Z')));

describe('un lien gardé par une app se lit ici, et l’inverse (#26059)', () => {
  for (const [app, fixture] of [['iOS', swiftLinks], ['Android', kotlinLinks]] as const) {
    test(`les liens scellés par ${app}`, async () => {
      const folderKey = await unwrapCategoryKey(fixture.wrappedFolderKey, hex(fixture.masterKeyHex), 'KEPT');
      for (const link of fixture.links) {
        const dek = await unwrapItemKey(link.wrappedDek, folderKey, link.clientItemId);
        const reading = readKernelKept(await openManifestText(link.encryptedManifest, dek), link.partCount);
        expect(reading.state === 'ok' && reading.body.keptAt).toBe(link.keptAt);
        expect(linkOf(reading)).toEqual(link.kind === 'post' ? { kind: 'post', id: link.id, type: link.type ?? '' } : { kind: 'community', id: link.id });
        const content = await openPart(decodeBase64Url(link.part)!, 0, 4096, dek);
        expect(content.every((byte) => byte === 0)).toBe(true);
      }
    });
  }

  test('écrit ici, le même contrat le relit : le lien et la date de garde, rien d’autre', () => {
    expect(readKernelKept(jsonOf(POST, 'Léa au marché'), 1)).toEqual({ state: 'ok', kind: 'post', plainSize: 4096, body: { keptAt: '2026-12-23T10:00:00.000Z', ref: { postId: POST.id, type: 'STORY' } } });
    expect(readKernelKept(jsonOf(COMMUNITY, 'Les randonneurs'), 1)).toEqual({ state: 'ok', kind: 'community', plainSize: 4096, body: { keptAt: '2026-12-23T10:00:00.000Z', ref: { communityId: COMMUNITY.id } } });
  });

  test('sa taille ne trahit ni son genre ni son titre, et le titre n’est jamais scellé', () => {
    const sizes = [jsonOf(POST, 'a'), jsonOf(POST, 'Un titre bien plus long que le premier'), jsonOf(COMMUNITY, 'x')].map((json) => new TextEncoder().encode(json).length);
    expect(sizes).toEqual([8192, 8192, 8192]);
    expect(jsonOf(POST, 'Léa au marché')).not.toContain('Léa');
    expect(kernelLink(POST, 'x').source.size).toBe(4096);
  });

  test('il se range dans le dossier des éléments gardés, et sa clé s’efface comme les autres', () => {
    const link = kernelLink(POST, 'Léa');
    expect([link.category, link.name, isHeld(link)]).toEqual(['KEPT', 'Léa', true]);
    link.release();
    expect(isHeld(link)).toBe(false);
  });

  test('un fichier ordinaire garde son manifeste d’avant : ni « kept », ni bourrage', () => {
    const json = encodeManifest({ name: 'photo.jpg', mimeType: 'image/jpeg', plainSize: 3, addedAtMs: 978_307_200_000 });
    expect(JSON.parse(json)).toEqual({ name: 'photo.jpg', mimeType: 'image/jpeg', plainSize: 3, addedAt: 0 });
    expect(decodeManifest(json)?.name).toBe('photo.jpg');
  });
});

describe('où se range un élément gardé', () => {
  const read = (kept: unknown) => readKernelKept(JSON.stringify({ name: 'kept', mimeType: 'application/vnd.meeshy.kept', plainSize: 4096, addedAt: 1, kept }), 1);

  test('une publication, une communauté ; tout le reste avec les conversations', () => {
    const shelves = [
      readKernelKept(jsonOf(POST, 'x'), 1),
      readKernelKept(jsonOf(COMMUNITY, 'x'), 1),
      read({ v: 2, kind: 'post', body: {} }),
      read({ v: 1, kind: 'message', body: {} }),
    ].map(keptShelfOf);
    expect(shelves).toEqual(['PUBLICATIONS', 'COMMUNITIES', 'CONVERSATIONS', 'CONVERSATIONS']);
  });

  test('deux liens sont le même par leur genre et leur identifiant, quel que soit le type écrit', () => {
    expect(isSameLink(POST, { ...POST, type: 'POST' })).toBe(true);
    expect(isSameLink(POST, { kind: 'community', id: POST.id })).toBe(false);
    expect(isSameLink(POST, null)).toBe(false);
  });
});
