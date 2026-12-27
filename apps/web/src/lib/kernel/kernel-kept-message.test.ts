import { expect, test } from 'bun:test';

import type { KernelKeptReading } from '@meeshy/shared/types/kernel-kept';

import { CODE, kernelBench } from '@/test-support/kernel-bench';
import { keepMessage, keptMessage } from '@/test-support/kernel-kept-bench';

import { blobOfPiece, groupKept, messageOf, servedKept, trackOf, translatedInto } from './kernel-kept-message';
import type { KernelEntry } from './kernel-library';

const entry = (id: string, kept: KernelKeptReading): KernelEntry => ({ id, category: 'KEPT', createdAt: 0, row: {} as KernelEntry['row'], manifest: { name: 'kept', mimeType: '', plainSize: 4096, addedAtMs: 0 }, kept });
const inConversation = (id: string, conversationId: string, conversationTitle?: string): KernelEntry =>
  entry(id, { state: 'ok', kind: 'message', plainSize: 4096, body: keptMessage({ ref: { conversationId, messageId: id, wasE2EE: false, ...(conversationTitle === undefined ? {} : { conversationTitle }) } }) });

test('un message gardé par une app se relit ici, ses pièces à leur place', async () => {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  await keepMessage(bench, { messageType: 'image' }, [{ mimeType: 'image/jpeg', bytes: 'photo' }, { mimeType: 'text/html', bytes: '<script>' }]);
  await bench.vault.library.loadEntries('KEPT');
  const [kept] = bench.vault.store.getState().library.entries.KEPT ?? [];
  const message = messageOf(kept!);
  expect(message?.author.displayName).toBe('Awa');
  const read = await bench.vault.library.content(kept!);
  if (!('blob' in read) || message === null) throw new Error('illisible');
  const blobs = message.pieces.map((piece) => blobOfPiece(read.blob, piece));
  expect(await Promise.all(blobs.map((blob) => blob.text()))).toEqual(['photo', '<script>']);
  expect(blobs.map(({ type }) => type)).toEqual(['image/jpeg', 'application/octet-stream']);
});

test('rangés par conversation d’origine, la plus récemment gardée d’abord ; ce qui ne se lit pas, à la fin', () => {
  const entries = [entry('x', { state: 'unreadable' }), inConversation('1', 'c-a'), inConversation('2', 'c-b', 'Famille'), inConversation('3', 'c-a', 'Équipe'), entry('y', { state: 'newer' })];
  expect(groupKept(entries).map(({ id, title, entries: inGroup }) => [id, title, inGroup.map((one) => one.id)])).toEqual([
    ['c-a', 'Équipe', ['1', '3']],
    ['c-b', 'Famille', ['2']],
    [null, null, ['x', 'y']],
  ]);
});

test('le texte se sert dans la langue que l’écran montre, sinon tel qu’il a été écrit', () => {
  const written = { text: 'Hello', language: 'en', translations: [{ language: 'fr', text: 'Bonjour' }] };
  expect(servedKept(written, ['fr']).text).toBe('Bonjour');
  expect(servedKept(written, []).text).toBe('Hello');
  expect(servedKept(written, ['en', 'fr']).text).toBe('Hello');
  expect(servedKept({ text: 'Hier' }, ['fr']).text).toBe('Hier');
});

test('un vocal se joue dans la langue du texte qu’on lit, sinon dans la sienne', () => {
  const transcript = { text: 'The meeting moved', language: 'en', translations: [{ language: 'fr', text: 'La réunion est déplacée' }, { language: 'es', text: 'La reunión se mueve' }] };
  const voice = { role: 'original', offset: 0, size: 5, mimeType: 'audio/mp4', transcript };
  const track = { role: 'translatedAudio', of: 0, offset: 5, size: 5, mimeType: 'audio/mpeg', language: 'fr' };
  const message = keptMessage({ messageType: 'audio', pieces: [voice, track] });
  expect(trackOf(message, voice, servedKept(transcript, ['fr']))).toBe(track);
  expect(trackOf(message, voice, servedKept(transcript, ['es']))).toBe(voice);
  expect(trackOf(message, voice, servedKept(transcript, []))).toBe(voice);
});

test('ce qui se traduit se dit une fois pour tout le message : son texte, ou une de ses pièces', () => {
  const text = { content: 'Hello', language: 'en', translations: [{ language: 'fr', text: 'Bonjour' }] };
  const caption = { text: 'Yesterday', language: 'en', translations: [{ language: 'fr', text: 'Hier' }] };
  const photo = { role: 'original', offset: 0, size: 5, mimeType: 'image/jpeg', caption };
  expect(translatedInto(keptMessage({ text }), ['fr'])).toBe('fr');
  expect(translatedInto(keptMessage({ pieces: [photo] }), ['fr'])).toBe('fr');
  expect(translatedInto(keptMessage({ text }), ['en', 'fr'])).toBeNull();
  expect(translatedInto(keptMessage(), ['fr'])).toBeNull();
});
