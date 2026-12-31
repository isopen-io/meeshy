import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import { loadKernelCatalog, kernelTextOf } from '@/lib/i18n-kernel';
import { itemsOf } from '@/components/kernel/kernel-keep-door';
import { kernelOffer, type KernelSharedRequest } from '@/lib/kernel/kernel-offer';
import { sharedTextName } from '@/lib/kernel/shared-text';
import { readyPayloadOf } from '@/lib/send/arriving-file';
import { sendSheetStore } from '@/lib/send/send-sheet-store';

import { requestOfIncomingShare, type IncomingShare } from './incoming-share';
import { openIncomingShare } from './open-incoming';

/**
 * CE QU'UNE AUTRE APP PARTAGE SE GARDE AUSSI (#26192) — ses fichiers, puis son texte ou son lien en
 * document, comme sur iPhone (`MediaSaveCoordinator.keepInKernel(shared:)`).
 */
const served = { ...kernelOffer };
const serve = (isServed: boolean): KernelSharedRequest[] => {
  const asked: KernelSharedRequest[] = [];
  Object.assign(kernelOffer, { prepare: async () => undefined, isOffered: () => isServed, keep: (request: KernelSharedRequest) => void asked.push(request) });
  return asked;
};
afterEach(() => sendSheetStore.getState().close());
afterAll(() => void Object.assign(kernelOffer, served));

const share = (parts: Partial<IncomingShare>): IncomingShare => ({ files: [], text: '', title: '', url: '', ...parts });
const photo = (name: string): File => new File(['x'], name, { type: 'image/jpeg' });

async function openedFor(parts: Partial<IncomingShare>) {
  const request = requestOfIncomingShare(share(parts));
  if (request === null) throw new Error('rien à ouvrir');
  openIncomingShare(request);
  const { askKeep, payload } = sendSheetStore.getState().request ?? {};
  if (payload === undefined || askKeep === undefined) throw new Error('la feuille ne demande rien');
  return { payload, exit: await askKeep() };
}

describe('« Ajouter au Kernel » sur un partage reçu', () => {
  test('les fichiers encore choisis partent, avec le texte qui les accompagnait', async () => {
    const asked = serve(true);
    const [a, b] = [photo('a.jpg'), photo('b.jpg')];
    const { exit } = await openedFor({ files: [a, b], text: 'Vus hier' });
    expect(exit?.label).toBe('Ajouter au Kernel');
    exit?.run({ kind: 'files', files: [b] });
    expect(asked).toEqual([{ files: [b], text: 'Vus hier' }]);
  });

  test('un lien part avec le texte partagé', async () => {
    const asked = serve(true);
    const { exit, payload } = await openedFor({ text: 'À lire', url: 'https://exemple.org/a' });
    exit?.run(readyPayloadOf(payload)!);
    expect(asked).toEqual([{ files: [], text: 'À lire\nhttps://exemple.org/a' }]);
  });

  test('une passerelle sans Kernel : rien', async () => {
    serve(false);
    expect((await openedFor({ text: 'Bonjour' })).exit).toBe(undefined);
  });
});

describe('ce que le Kernel range d’un partage reçu', () => {
  test('chaque fichier dans son dossier, le texte en dernier, en document', async () => {
    await loadKernelCatalog('fr');
    const items = itemsOf({ files: [photo('plage.jpg'), new File(['%PDF'], 'billet.pdf', { type: 'application/pdf' })], text: 'Rendez-vous à 8 h\nGare' }, kernelTextOf('fr'));
    expect(items.map(({ name, category }) => [name, category])).toEqual([
      ['plage.jpg', 'IMAGE'],
      ['billet.pdf', 'DOCUMENT'],
      ['Rendez-vous à 8 h.txt', 'DOCUMENT'],
    ]);
    expect(new Set(items.map(({ id }) => id)).size).toBe(3);
    const note = await items[2]?.read(new AbortController().signal);
    if (note === undefined || typeof note === 'string') throw new Error('illisible');
    expect([note.name, note.mimeType.split(';')[0]]).toEqual(['Rendez-vous à 8 h.txt', 'text/plain']);
  });

  test('le nom d’un texte est sa première ligne, celui des apps', () => {
    expect(sharedTextName('\n  Liste de courses\nlait')).toBe('Liste de courses.txt');
    expect(sharedTextName('https://www.meeshy.me/blog/un?x=1')).toBe('meeshy.me blog un x=1.txt');
    expect(sharedTextName('a'.repeat(80))).toBe(`${'a'.repeat(48)}.txt`);
    expect(sharedTextName('///')).toBe(null);
    expect(sharedTextName(' \n ')).toBe(null);
  });
});
