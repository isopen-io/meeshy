import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { sendProgressStore } from '@/lib/send/send-progress';
import { sharedPieceId } from '@/lib/send/shared-piece-id';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PreviewCard, StatusLine } from './send-sheet-parts';
import { PieceStrip } from './send-sheet-zones';

/**
 * LES PIÈCES D'UN PARTAGE ET CE QU'ELLES PRÉPARENT (#26812) — chaque tuile garde sa vignette
 * tant que son fichier reste, montre la première image d'une vidéo, et porte SON cercle.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  act(() => sendProgressStore.getState().clear('share-1'));
});

const photo = (name: string): File => new File([name], name, { type: 'image/jpeg' });
const film = (name: string): File => new File([name], name, { type: 'video/mp4' });

const strip = (files: readonly File[]) => (
  <PieceStrip
    files={files}
    sizeLabel={String}
    overflowFrom={files.length}
    labels={{ name: (index) => `Pièce ${index}`, remove: (name) => `Retirer ${name}`, earlier: 'Avancer', later: 'Reculer' }}
    disabled={false}
    onRemove={() => {}}
    onMove={() => {}}
  />
);

const sources = (host: ParentNode): readonly string[] => [...host.querySelectorAll<HTMLElement>('[data-send-piece] img, [data-send-piece] video')].map((node) => node.getAttribute('src') ?? '');

describe('PieceStrip — les vignettes', () => {
  test('retirer une pièce ne recrée pas les autres : leurs adresses restent, la sienne se rend', async () => {
    const revoked: string[] = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => void revoked.push(url);
    const [a, b, c] = [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')];
    const host = await mounter.mount(strip([a, b, c]));
    const before = sources(host);
    expect(before).toHaveLength(3);
    await mounter.rerender(host, strip([a, c]));
    expect(sources(host)).toEqual([before[0]!, before[2]!]);
    expect(revoked).toEqual([before[1]!]);
    mounter.unmountAll();
    URL.revokeObjectURL = revoke;
    expect([...revoked].sort()).toEqual([...before].sort());
  });

  test('une vidéo montre sa première image, pas un carré noir', async () => {
    const host = await mounter.mount(strip([film('a.mp4')]));
    expect(sources(host)[0]).toMatch(/^blob:.*#t=0\.001$/);
  });

  test('l’aperçu d’une vidéo locale aussi ; une adresse servie reste telle quelle', async () => {
    const payload = { kind: 'text', text: '' } as const;
    const local = await mounter.mount(<PreviewCard payload={payload} view={{ kind: 'video', thumbUrl: 'blob:x' }} label={undefined} />);
    expect(local.querySelector('video')?.getAttribute('src')).toBe('blob:x#t=0.001');
    const served = await mounter.mount(<PreviewCard payload={payload} view={{ kind: 'video', thumbUrl: 'https://cdn.test/a.mp4' }} label={undefined} />);
    expect(served.querySelector('video')?.getAttribute('src')).toBe('https://cdn.test/a.mp4');
  });
});

describe('PieceStrip — ce qui se prépare et ce qui part', () => {
  test('chaque tuile porte le cercle de SON fichier : sans valeur en compression, puis son pourcentage', async () => {
    const [a, b] = [photo('a.jpg'), photo('b.jpg')];
    const host = await mounter.mount(strip([a, b]));
    const rings = () => [...host.querySelectorAll('[data-send-piece]')].map((tile) => tile.querySelector('[role="progressbar"]'));
    expect(rings()).toEqual([null, null]);
    act(() => {
      sendProgressStore.getState().preparePiece('share-1', sharedPieceId(a), 100);
      sendProgressStore.getState().reportPiece('share-1', sharedPieceId(b), 40, 100);
    });
    expect(rings().map((ring) => ring?.getAttribute('aria-valuenow') ?? null)).toEqual([null, '40']);
    expect(rings()[0]).not.toBeNull();
    expect(host.querySelector('[data-transfer-cancel]')).toBeNull();
  });
});

describe('StatusLine — « Envoi… » tourne', () => {
  const entry = { key: 'publish:STORY', label: 'Ma story', row: undefined, format: 'STORY' } as const;
  const line = (tone: 'sending' | 'sent') => (
    <ul>
      <StatusLine entry={entry} view={{ tone, label: `sendSheet.state.${tone}`, retry: false }} statusLabel="Envoi…" retryLabel="Réessayer" onRetry={() => {}} />
    </ul>
  );

  test('un cercle tant que la cible part, plus rien ensuite', async () => {
    const sending = await mounter.mount(line('sending'));
    expect(sending.querySelector('[data-kit-progress-ring]')).not.toBeNull();
    const sent = await mounter.mount(line('sent'));
    expect(sent.querySelector('[data-kit-progress-ring]')).toBeNull();
  });
});
