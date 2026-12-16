import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { meeStickersOfPack } from '@/lib/mee/catalog';
import { MEE_INTENTS } from '@/lib/mee/types';
import type { MeeBuiltinPack } from '@/lib/mee/types';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MeeStickerPanel } from './composer-mee-stickers';
import type { MeePicked } from './composer-mee-stickers';

/**
 * MEE, MEO, MEE & MEO ET LES INSTANTS (#9034, #9068, #9069, #9141) — un
 * onglet par pack intégré ; un choix REMET à l'hôte
 * l'image fixe et le descripteur que le web redessine ; un sticker dynamique
 * écrit ce qu'on a saisi, et seulement ce qu'il déclare.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const rasterized: string[] = [];
const fakeRasterize = async (svg: string) => {
  rasterized.push(svg);
  return new Blob([new Uint8Array(4)], { type: 'image/png' });
};
const now = () => new Date('2026-10-01T08:05:00');

const mount = (mode: MeeBuiltinPack, onPick: (picked: MeePicked) => void) =>
  mounter.mount(<MeeStickerPanel mode={mode} language="fr" onPick={onPick} rasterize={fakeRasterize} now={now} />);

describe('MeeStickerPanel', () => {
  test('chaque pack montre SES stickers par intention, puis ses Instants — rien d’un autre pack', async () => {
    const mee = await mount('mee', () => {});
    const intents = Array.from(mee.querySelectorAll('[data-mee-section]'))
      .map((s) => s.getAttribute('data-mee-section'))
      .filter((section) => (MEE_INTENTS as readonly (string | null)[]).includes(section));
    expect(intents).toEqual(MEE_INTENTS.filter((intent) => intents.includes(intent)));
    expect(mee.querySelectorAll('[data-mee-sticker]').length).toBe(meeStickersOfPack('mee').length);
    expect(mee.querySelector('[data-mee-sticker^="meo-"]')).toBe(null);
    expect(mee.querySelector('[data-mee-instants] [data-mee-sticker="instant-plage"]')).not.toBe(null);

    const hello = mee.querySelector('[data-mee-section="bonjour"]');
    expect(hello?.querySelector('h3')?.textContent).toBe('Bonjour, merci');
    expect(hello?.querySelector('[data-mee-hint]')).toBe(null);
    const question = hello?.querySelector('button[aria-label="Que contient cette famille ?"]');
    expect(question).not.toBe(null);
    const note = hello?.querySelector(`#${question?.getAttribute('aria-controls')}`);
    expect(note?.textContent).toContain('Pour saluer');
    expect(note?.className).toContain('sr-only');
    await mounter.click((question as HTMLElement | null) ?? null);
    expect(note?.className).not.toContain('sr-only');
    expect(hello?.querySelector('[data-mee-sticker="mee-coucou"] svg')?.innerHTML).toContain('<style>');

    const duo = await mount('mee-et-meo', () => {});
    const ids = Array.from(duo.querySelectorAll('[data-mee-sticker]')).map((b) => b.getAttribute('data-mee-sticker'));
    expect(ids.length).toBe(meeStickersOfPack('mee-et-meo').length);
    expect(ids.every((id) => id?.startsWith('duo-'))).toBe(true);
    expect(duo.querySelector('[data-mee-instants]')).toBe(null);
  });

  test('choisir un sticker remet son image fixe et son gabarit `mee.<id>`', async () => {
    const picked: MeePicked[] = [];
    const host = await mount('mee', (p) => picked.push(p));

    await mounter.click(host.querySelector('[data-mee-sticker="mee-bisou-vole"]'));
    await act(settle);

    expect(picked.map((p) => p.sticker)).toEqual([{ templateId: 'mee.mee-bisou-vole', emoji: '😘' }]);
    expect(picked[0]?.file.type).toBe('image/png');
    expect(rasterized.at(-1)).not.toContain('<style>');
  });

  test('un instant écrit ce qu’on saisit — et l’heure de l’instant par défaut', async () => {
    const picked: MeePicked[] = [];
    const host = await mount('mee', (p) => picked.push(p));
    const place = host.querySelector<HTMLInputElement>('[data-mee-field="place"]');
    expect(host.querySelector<HTMLInputElement>('[data-mee-field="time"]')?.value).toBe('08:05');

    await act(async () => {
      if (place === null) return;
      place.value = 'Biarritz';
      place.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-mee-sticker="instant-plage"]')?.innerHTML).toContain('Biarritz');

    await mounter.click(host.querySelector('[data-mee-sticker="instant-plage"]'));
    await act(settle);
    expect(picked[0]?.sticker).toEqual({ templateId: 'mee.instant-plage', emoji: '🏝️', slots: { place: 'Biarritz' } });

    await mounter.click(host.querySelector('[data-mee-sticker="instant-bonjour"]'));
    await act(settle);
    expect(picked[1]?.sticker.slots).toEqual({ time: '08:05' });
  });

  test('la section des scènes de Mee s’appelle « Moments » dans les sept langues, sans titre de rubrique qui la répète (#24042)', async () => {
    const moments = { fr: 'Moments', en: 'Moments', es: 'Momentos', pt: 'Momentos', it: 'Momenti', de: 'Momente', ar: 'لحظات' } as const;
    const read = async (language: keyof typeof moments) => {
      await loadInterfaceCatalog(language);
      const host = await mounter.mount(<MeeStickerPanel mode="mee" language={language} onPick={() => {}} rasterize={fakeRasterize} now={now} />);
      const scenes = host.querySelector('[data-mee-instants]');
      return {
        title: scenes?.querySelector(':scope > header h3')?.textContent ?? '',
        rubrics: Array.from(scenes?.querySelectorAll('[data-mee-section] h3') ?? []).map((h) => h.textContent ?? ''),
      };
    };
    const seen = await Object.keys(moments).reduce<Promise<Record<string, Awaited<ReturnType<typeof read>>>>>(
      async (acc, language) => ({ ...(await acc), [language]: await read(language as keyof typeof moments) }),
      Promise.resolve({}),
    );
    expect(Object.fromEntries(Object.entries(seen).map(([language, { title }]) => [language, title]))).toEqual(moments);
    expect(Object.entries(seen).filter(([, { title, rubrics }]) => rubrics.length === 0 || rubrics.includes(title))).toEqual([]);
  });

  test('une image qui ne se rend pas est DITE, et rien ne part', async () => {
    const picked: MeePicked[] = [];
    const host = mounter.mount(<MeeStickerPanel mode="mee" language="fr" onPick={(p) => picked.push(p)} rasterize={() => Promise.reject(new Error('x'))} />);
    await mounter.click((await host).querySelector('[data-mee-sticker="mee-coucou"]'));
    await act(settle);
    expect(picked).toEqual([]);
    expect((await host).textContent).toContain('n’a pas pu être relu');
  });
});
