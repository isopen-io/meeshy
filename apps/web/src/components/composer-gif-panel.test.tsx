import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { GifItem, GifPage } from '@/lib/api/gifs';
import type { ApiResult } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { watchRecoils } from '@/test-support/recoil-watch';

import { GifPanel, type PickedGif } from './composer-gif-panel';

/**
 * LES GIF, PUCE DE LA FEUILLE DES STICKERS (#22997, #23058) : tendances à
 * l'ouverture, recherche au fil de la frappe, un GIF choisi rendu à l'hôte comme
 * un fichier, et des états dessinés quand la recherche n'est pas configurée ou
 * ne répond pas.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const until = async (probe: () => boolean) => {
  for (let i = 0; i < 300 && !probe(); i += 1) await act(settle);
};
const $ = (selector: string) => document.querySelector(selector);
const $$ = (selector: string) => [...document.querySelectorAll(selector)];
const click = async (selector: string) => {
  await act(async () => ($(selector) as HTMLButtonElement).click());
};

const gif = (id: string): GifItem => ({
  id,
  title: `GIF ${id}`,
  preview: { url: `https://static.klipy.com/${id}-sm.webp`, width: 200, height: 150 },
  full: { url: `https://static.klipy.com/${id}-md.gif`, width: 480, height: 360 },
});

const page = (ids: readonly string[], hasNext = false): ApiResult<GifPage> => ({ ok: true, data: { items: ids.map(gif), page: 1, hasNext } });

type SheetProps = Parameters<typeof GifPanel>[0];

const mountSheet = (props: Partial<SheetProps> & { readonly load: NonNullable<SheetProps['load']> }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return mounter.mount(
    <QueryClientProvider client={client}>
      <GifPanel onPick={() => {}} debounceMs={0} {...props} />
    </QueryClientProvider>,
  );
};

describe('les GIF du (+)', () => {
  test('les tendances s’affichent à l’ouverture, en grille, avec l’attribution KLIPY', async () => {
    const queries: string[] = [];
    await mountSheet({
      load: async ({ query }) => {
        queries.push(query);
        return page(['chat', 'chien', 'lapin']);
      },
    });
    await until(() => $$('[data-gif-item]').length === 3);

    expect(queries[0]).toBe('');
    expect($$('[data-gif-item]').map((el) => el.getAttribute('data-gif-item'))).toEqual(['chat', 'chien', 'lapin']);
    expect($('[data-gif-item="chat"] img')?.getAttribute('src')).toBe('https://static.klipy.com/chat-sm.webp');
    expect($('[data-gif-attribution]')?.textContent).toContain('KLIPY');
  });

  test('la frappe lance la recherche, et une recherche sans résultat le dit', async () => {
    const queries: string[] = [];
    await mountSheet({
      load: async ({ query }) => {
        queries.push(query);
        return query === 'bravo' ? page([]) : page(['chat']);
      },
    });
    await until(() => $$('[data-gif-item]').length === 1);
    mounter.type(document, '[data-gif-search]', 'bravo');
    await until(() => $('[data-gif-empty]') !== null);

    expect(queries).toContain('bravo');
    expect($('[data-gif-empty]')?.textContent).toContain('bravo');
  });

  test('un GIF choisi est rendu à l’hôte comme un fichier', async () => {
    const picked: PickedGif[] = [];
    const file = new File([new Uint8Array([0x47, 0x49, 0x46])], 'gif-chat.gif', { type: 'image/gif' });
    await mountSheet({ load: async () => page(['chat']), fileOf: async () => file, onPick: (f) => picked.push(f) });
    await until(() => $('[data-gif-item="chat"]') !== null);
    await click('[data-gif-item="chat"]');
    await until(() => picked.length === 1);

    expect(picked[0]).toEqual({ kind: 'file', file });
  });

  test('servi par KLIPY, un GIF choisi part par sa référence, sans téléchargement, et l’envoi se signale (#26642)', async () => {
    const picked: PickedGif[] = [];
    const shares: string[][] = [];
    let downloads = 0;
    await mountSheet({
      load: async () => ({ ok: true, data: { items: [gif('chat')], page: 1, hasNext: false, direct: true } }),
      fileOf: async () => {
        downloads += 1;
        return null;
      },
      onPick: (f) => picked.push(f),
      reportShare: (slug, query) => shares.push([slug, query]),
    });
    await until(() => $('[data-gif-item="chat"]') !== null);
    await click('[data-gif-item="chat"]');

    expect(picked).toEqual([
      { kind: 'reference', reference: { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'chat', title: 'GIF chat', width: 480, height: 360 } },
    ]);
    expect(shares).toEqual([['chat', '']]);
    expect(downloads).toBe(0);
  });

  test('le champ porte l’invite que KLIPY impose, dans toutes les langues', async () => {
    await mountSheet({ load: async () => page(['chat']) });
    expect($('[data-gif-search]')?.getAttribute('placeholder')).toBe('Search KLIPY');
  });

  test('un GIF qui ne se télécharge pas le dit, et rien ne part', async () => {
    const picked: PickedGif[] = [];
    await mountSheet({ load: async () => page(['chat']), fileOf: async () => null, onPick: (f) => picked.push(f) });
    await until(() => $('[data-gif-item="chat"]') !== null);
    await click('[data-gif-item="chat"]');
    await until(() => $('[data-gif-notice]') !== null);

    expect(picked).toHaveLength(0);
    expect($('[data-gif-notice]')?.textContent?.length ?? 0).toBeGreaterThan(0);
  });

  test('une passerelle sans clé dessine « pas encore disponible », jamais une erreur', async () => {
    await mountSheet({ load: async () => ({ ok: false, status: 503, error: 'GIF search is not configured', code: 'GIFS_UNAVAILABLE' }) });
    await until(() => $('[data-gif-unavailable]') !== null);

    expect($('[data-gif-unavailable]')).not.toBeNull();
    expect($('[data-gif-failed]')).toBeNull();
  });

  test('un fournisseur en panne propose de réessayer après une relance silencieuse, et réessayer recharge', async () => {
    let calls = 0;
    await mountSheet({
      load: async () => {
        calls += 1;
        return calls <= 2 ? { ok: false, status: 502, error: 'down', code: 'GIFS_UPSTREAM' } : page(['chat']);
      },
    });
    await until(() => $('[data-gif-failed]') !== null);
    await click('[data-gif-failed] button');
    await until(() => $('[data-gif-item="chat"]') !== null);

    expect(calls).toBe(3);
  });

  /** Les attentes entre deux essais, en secondes, face à une passerelle qui rend toujours ce refus. */
  const recoilsFacing = async (refusal: ApiResult<GifPage>): Promise<readonly number[]> => {
    const { recoils, restore } = watchRecoils();
    try {
      await mountSheet({ load: async () => refusal });
      await until(() => $('[data-gif-failed]') !== null);
      expect($('[data-gif-failed]')).not.toBeNull();
      return recoils.map((ms) => ms / 1000);
    } finally {
      restore();
    }
  };

  test('la passerelle se vide : la recherche l’attend 5, 10 puis 20 secondes avant de dire l’échec (#26657)', async () => {
    const recoils = await recoilsFacing({ ok: false, status: 503, error: 'Service momentanément indisponible', code: 'SERVICE_SHUTTING_DOWN', retryAfter: 5 });
    expect(recoils).toHaveLength(3);
    [5, 10, 20].forEach((seconds, index) => expect(recoils[index]).toBeGreaterThanOrEqual(seconds));
  });

  test('un 429 : l’attente demandée se respecte, jamais raccourcie (#26657)', async () => {
    const recoils = await recoilsFacing({ ok: false, status: 429, error: 'Trop de requêtes. Veuillez patienter.', retryAfter: 40 });
    expect(recoils).toHaveLength(3);
    recoils.forEach((seconds) => expect(seconds).toBeGreaterThanOrEqual(40));
  });

  test('un fournisseur en panne n’est pas une passerelle absente : une seule relance, à une seconde', async () => {
    expect(await recoilsFacing({ ok: false, status: 502, error: 'GIF provider unavailable', code: 'GIFS_UPSTREAM' })).toEqual([1]);
  });

  test('« Voir plus » charge la page suivante', async () => {
    await mountSheet({ load: async ({ page: n }) => ({ ok: true, data: { items: [gif(`p${n}`)], page: n, hasNext: n < 2 } }) });
    await until(() => $('[data-gif-more]') !== null);
    await click('[data-gif-more]');
    await until(() => $$('[data-gif-item]').length === 2);

    expect($('[data-gif-more]')).toBeNull();
  });
});
