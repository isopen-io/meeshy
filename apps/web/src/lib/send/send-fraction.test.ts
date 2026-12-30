import { describe, expect, test } from 'bun:test';

import { sendFractionOf } from './send-fraction';
import type { SendProgressState } from './send-progress';
import { planSend, type SendGrouping, type SendPayload, type SendTarget } from './send-sheet-plan';
import type { SendRunSnapshot } from './send-sheet-run';
import { sharedPieceId } from './shared-piece-id';

/** LA PART ENVOYÉE D'UN ENVOI (#26814), lue par l'anneau du bandeau quand la feuille est fermée. */
const file = (name: string, bytes: number): File => new File([new Uint8Array(bytes)], name, { type: 'image/png' });
const c1: SendTarget = { kind: 'conversation', conversationId: 'c1', label: 'c1' };
const c2: SendTarget = { kind: 'conversation', conversationId: 'c2', label: 'c2' };
const story: SendTarget = { kind: 'publish', as: 'STORY' };

function sendOf(options: { readonly payload: SendPayload; readonly targets?: readonly SendTarget[]; readonly grouping?: SendGrouping; readonly withdrawn?: readonly number[]; readonly uploads?: SendRunSnapshot['uploads'] }) {
  const { payload, targets = [c1], withdrawn = [], uploads = {} } = options;
  const planned = planSend({ payload, targets, caption: '', viewerId: 'me', ...(options.grouping === undefined ? {} : { grouping: options.grouping }) });
  if (!planned.ok) throw new Error('plan refusé');
  return { entries: planned.entries, payload, uploads, media: {}, withdrawn };
}

const underway = (one: File, sent: number): SendProgressState['pieces'] => ({ [sharedPieceId(one)]: { clientMessageId: 'share-1', sent, total: one.size } });
const uploaded = { attachmentIds: ['x'], firstMessageId: null };

describe('sendFractionOf', () => {
  const [a, b] = [file('a', 300), file('b', 100)];
  const files: SendPayload = { kind: 'files', files: [a, b] };

  test('chaque fichier pèse ses octets, et deux destinations ne comptent qu’un envoi', () => {
    expect(sendFractionOf(sendOf({ payload: files }), {})).toBe(0);
    expect(sendFractionOf(sendOf({ payload: files, targets: [c1, c2] }), underway(a, 200))).toBe(0.5);
  });

  test('un fichier annulé ne compte plus', () => {
    expect(sendFractionOf(sendOf({ payload: files, withdrawn: [0] }), underway(b, 50))).toBe(0.5);
  });

  test('séparément : ce qui est arrivé compte plein, même quand son cercle s’est effacé', () => {
    expect(sendFractionOf(sendOf({ payload: files, grouping: 'separate', uploads: { '0': uploaded } }), {})).toBe(0.75);
  });

  test('envoyé puis publié : le second voyage du même fichier compte aussi, sans faire reculer l’anneau', () => {
    const send = sendOf({ payload: files, targets: [c1, story], uploads: { '0,1': uploaded } });
    expect(sendFractionOf(send, underway(a, 150))).toBe(0.6875);
  });

  test('un texte, ou des fichiers vides : rien ne se mesure', () => {
    expect(sendFractionOf(sendOf({ payload: { kind: 'text', text: 'Salut' } }), {})).toBeNull();
    expect(sendFractionOf(sendOf({ payload: { kind: 'files', files: [file('vide', 0)] } }), {})).toBeNull();
  });
});
