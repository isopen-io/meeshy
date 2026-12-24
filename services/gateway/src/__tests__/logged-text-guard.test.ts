/**
 * #12849 — aucun appel de journal ne découpe un texte de message ou une
 * transcription. Un extrait reste un texte : le journal dit une longueur.
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..');
const EXCERPT = /\b(?:text|transcription|content|translatedText|entry|raw)[?!]?\.(?:substring|slice|substr)\(|\bfirstText\b/;

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  const path = join(dir, item.name);
  if (item.isDirectory()) return item.name === '__tests__' ? [] : sources(path);
  return item.name.endsWith('.ts') && !item.name.endsWith('.test.ts') ? [path] : [];
});

const loggerCalls = (source: string): string[] =>
  [...source.matchAll(/\b\w*[lL]og(?:ger)?\.(?:trace|debug|info|warn|error|fatal)\(/g)].map((match) => {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let end = start;
    while (depth > 0 && end < source.length) {
      if (source[end] === '(') depth++;
      if (source[end] === ')') depth--;
      end++;
    }
    return source.slice(start, end);
  });

describe('aucun journal de la passerelle ne porte un extrait de texte', () => {
  const calls = sources(SRC).flatMap((path) => loggerCalls(readFileSync(path, 'utf8')).map((call) => ({ path: relative(SRC, path), call })));

  it('voit bien les appels de journal du dépôt', () => {
    expect(calls.length).toBeGreaterThan(2000);
  });

  it('reconnaît un extrait, même sur plusieurs lignes', () => {
    const [call] = loggerCalls('logger.info(\n  `a (b)` +\n  (d.transcription?.text ? `${d.transcription.text.substring(0, 50)}` : "")\n);');
    expect(call).toMatch(EXCERPT);
  });

  it('n\'en trouve aucun', () => {
    expect(calls.filter(({ call }) => EXCERPT.test(call)).map(({ path, call }) => `${path} : ${call.trim().slice(0, 70)}`)).toEqual([]);
  });
});
