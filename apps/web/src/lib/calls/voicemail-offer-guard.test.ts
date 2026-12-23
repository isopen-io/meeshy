import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **UNE SEULE LECTURE DE L'OFFRE DE MESSAGERIE** (#26110) — `voicemailOfferOf`
 * n'a qu'un appelant, le moteur, qui lui donne le régime de la conversation et
 * pose le résultat sur l'appel (`call.voicemail`). L'écran de fin, sa tenue et
 * la vignette d'un appel réduit lisent ce champ : aucun ne peut offrir, ni
 * attendre, une messagerie que le bout en bout interdit.
 */

const SRC = fileURLToPath(new URL('../../', import.meta.url));

const filesUnder = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

const sources = filesUnder(SRC)
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
  .map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }))
  .filter(({ path }) => !path.startsWith('test-support/'));

const matching = (pattern: RegExp): readonly string[] => sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();

describe('la garde de source de l’offre de messagerie (#26110)', () => {
  test('le corpus n’est pas vide', () => {
    expect(sources.length).toBeGreaterThan(500);
  });

  test('`voicemailOfferOf` n’est appelée que par le moteur, avec le régime de la conversation', () => {
    expect(matching(/voicemailOfferOf\(/)).toEqual(['lib/calls/engine.ts', 'lib/calls/voicemail-offer.ts']);
    expect(sources.find(({ path }) => path === 'lib/calls/engine.ts')?.text).toContain('voicemailOfferOf(closed, deps.servesPlaintext)');
  });

  test('le navigateur répond par la règle fail-closed : un régime inconnu ne sert aucun clair', () => {
    expect(sources.find(({ path }) => path === 'lib/calls/engine-defaults.ts')?.text).toContain('servesPlaintext: (conversationId) => quickReplyAllowed(conversationId, appQueryClient)');
  });
});
