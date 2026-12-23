import { describe, expect, test } from 'bun:test';

import type { Credential } from '@/lib/api/http';
import type { GallerySaver, GallerySaveInput } from '@/lib/gallery/gallery-saver';

import type { DeliverFileOutcome } from './deliver-file';
import { savePiece, type SavePieceDoors } from './save-piece';
import type { SaveAgainAnswer, SaveAgainPlace } from './save-again-copy';

/**
 * ENREGISTRER UNE SECONDE FOIS DEMANDE D'ABORD (#25951) — la question porte sur
 * ce que Meeshy a déjà enregistré, jamais sur ce qui reste sur le disque.
 */
const photo = { id: 'att-1', fileUrl: 'https://cdn/a.jpg', mimeType: 'image/jpeg', originalName: 'a.jpg' };

function world(params: { readonly answer?: SaveAgainAnswer; readonly saver?: GallerySaver; readonly outcomes?: readonly DeliverFileOutcome[]; readonly bytes?: (url: string) => string } = {}) {
  const asked: SaveAgainPlace[] = [];
  const downloads: string[] = [];
  const delivered: string[] = [];
  const remembered = new Set<string>();
  const outcomes = [...(params.outcomes ?? [])];
  const doors: SavePieceDoors = {
    saver: params.saver ?? null,
    delivered: {
      knows: async (key) => remembered.has(key),
      remember: async (keys) => keys.forEach((key) => remembered.add(key)),
    },
    ask: async (place) => {
      asked.push(place);
      return params.answer ?? 'keep';
    },
    portal: async () => ({
      deliver: async (_blob, fileName) => {
        const outcome = outcomes.shift() ?? 'delivered';
        if (outcome === 'delivered') delivered.push(fileName);
        return outcome;
      },
    }),
    fetch: {
      deps: {
        credential: (): Credential => ({ kind: 'registered', token: 't' }) as Credential,
        fetchImpl: (async (input: unknown) => {
          downloads.push(String(input));
          return new Response(params.bytes?.(String(input)) ?? 'pixels', { status: 200, headers: { 'content-type': 'image/jpeg' } });
        }) as unknown as typeof fetch,
      },
    },
  };
  return { doors, asked, downloads, delivered };
}

describe('dans un navigateur', () => {
  test('la première fois : aucune question, le fichier part', async () => {
    const { doors, asked, delivered } = world();
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(asked).toEqual([]);
    expect(delivered).toEqual(['a.jpg']);
  });

  test('la seconde fois : la question vient AVANT tout téléchargement ; « Annuler » n’ajoute rien', async () => {
    const { doors, asked, downloads, delivered } = world({ answer: 'keep' });
    await savePiece(photo, doors);
    expect(await savePiece(photo, doors)).toBe('media.viewer.already_saved');
    expect(asked).toEqual(['app']);
    expect(downloads).toHaveLength(1);
    expect(delivered).toHaveLength(1);
  });

  test('« Enregistrer une copie » : une seule question, un second fichier', async () => {
    const { doors, asked, delivered } = world({ answer: 'copy' });
    await savePiece(photo, doors);
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(asked).toEqual(['app']);
    expect(delivered).toHaveLength(2);
  });

  test('la même image TRANSFÉRÉE (autre identifiant, mêmes octets) est reconnue', async () => {
    const { doors, asked, delivered } = world({ answer: 'keep' });
    await savePiece(photo, doors);
    expect(await savePiece({ ...photo, id: 'att-2', fileUrl: 'https://cdn/b.jpg' }, doors)).toBe('media.viewer.already_saved');
    expect(asked).toEqual(['app']);
    expect(delivered).toHaveLength(1);
  });

  test('un autre média ne demande rien', async () => {
    const { doors, asked } = world({ bytes: (url) => url });
    await savePiece(photo, doors);
    await savePiece({ ...photo, id: 'att-2', fileUrl: 'https://cdn/b.jpg' }, doors);
    expect(asked).toEqual([]);
  });

  test('un enregistrement qui n’a pas abouti ne compte pas', async () => {
    const { doors, asked } = world({ outcomes: ['cancelled', 'unavailable'] });
    await savePiece(photo, doors);
    await savePiece(photo, doors);
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(asked).toEqual([]);
  });

  test('la question n’a pas pu s’afficher : le geste demandé se fait, comme avant', async () => {
    const { doors, delivered } = world({ answer: 'unasked' });
    await savePiece(photo, doors);
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(delivered).toHaveLength(2);
  });
});

describe('dans la coque Android, la galerie fait foi', () => {
  const gallery = (already: () => boolean) => {
    const inputs: GallerySaveInput[] = [];
    const saver: GallerySaver = {
      available: true,
      save: async (input) => {
        inputs.push(input);
        return already() && input.copy !== true ? 'already-saved' : 'saved';
      },
    };
    return { saver, inputs };
  };

  test('déjà dans la galerie : « Enregistrer une copie » écrit, sans second téléchargement', async () => {
    const { saver, inputs } = gallery(() => true);
    const { doors, asked, downloads, delivered } = world({ saver, answer: 'copy' });
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(asked).toEqual(['gallery']);
    expect(inputs.map((input) => input.copy === true)).toEqual([false, true]);
    expect(downloads).toHaveLength(1);
    expect(delivered).toEqual([]);
  });

  test('« Annuler », ou une question qui n’a pas pu s’afficher : rien n’est écrit', async () => {
    for (const answer of ['keep', 'unasked'] as const) {
      const { saver, inputs } = gallery(() => true);
      expect(await savePiece(photo, world({ saver, answer }).doors)).toBe('media.viewer.already_saved');
      expect(inputs).toHaveLength(1);
    }
  });

  test('supprimé de la galerie : il se réenregistre sans question', async () => {
    const { saver } = gallery(() => false);
    const { doors, asked } = world({ saver });
    await savePiece(photo, doors);
    expect(await savePiece(photo, doors)).toBe('media.viewer.saved');
    expect(asked).toEqual([]);
  });
});
