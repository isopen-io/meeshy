/**
 * Aucun fichier de production ne s'importe lui-même par un détour (#26482).
 *
 * Deux modules qui s'importent en boucle se chargent dans un ordre qui dépend du premier appelant : une constante lue
 * au chargement y vaut `undefined`, un double de test doit remplacer toute la boucle, et rien ne se découpe. La liste
 * ne peut que rétrécir : un groupe défait s'en retire, un nouveau groupe rougit.
 */
import { describe, it, expect } from '@jest/globals';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');

/** Un représentant par boucle encore ouverte, et ce qui la ferme. */
const OPEN_LOOPS: Readonly<Record<string, string>> = {
  'services/ConversationMessageStatsService.ts': 'relire les compteurs répare un expéditeur disparu, et la réparation relit les compteurs',
  'routes/users/profile-bio.ts': 'servir une bio demande sa traduction, dont l’arrivée sert de nouveau la bio',
};

const productionFiles = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionFiles(file);
    return /\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name) ? [file] : [];
  });

const RUNTIME_IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)'/gm;

const resolved = (from: string, specifier: string): string | undefined => {
  const bare = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ''));
  return [`${bare}.ts`, path.join(bare, 'index.ts')].find(existsSync);
};

export const loopsOf = (graph: ReadonlyMap<string, readonly string[]>): readonly (readonly string[])[] => {
  const order = new Map<string, number>();
  const lowest = new Map<string, number>();
  const stack: string[] = [];
  const loops: string[][] = [];
  const visit = (node: string): void => {
    order.set(node, order.size);
    lowest.set(node, order.get(node)!);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!order.has(next)) visit(next);
      if (stack.includes(next)) lowest.set(node, Math.min(lowest.get(node)!, lowest.get(next)!));
    }
    if (lowest.get(node) !== order.get(node)) return;
    const group = stack.splice(stack.indexOf(node));
    if (group.length > 1) loops.push(group.sort());
  };
  for (const node of graph.keys()) if (!order.has(node)) visit(node);
  return loops;
};

describe('les imports de la passerelle ne forment pas de boucle', () => {
  const files = productionFiles(SRC);
  const graph = new Map(
    files.map((file) => [
      path.relative(SRC, file),
      [...readFileSync(file, 'utf8').matchAll(RUNTIME_IMPORT)].flatMap(([, specifier]) => {
        const target = resolved(file, specifier!);
        return target === undefined ? [] : [path.relative(SRC, target)];
      }),
    ]),
  );

  it('le relevé voit la passerelle entière, et une boucle posée à la main', () => {
    expect(files.length).toBeGreaterThan(2_000);
    expect([...graph.values()].flat().length).toBeGreaterThan(8_000);
    expect(loopsOf(new Map([['a', ['b']], ['b', ['c']], ['c', ['a']], ['d', ['a']]]))).toEqual([['a', 'b', 'c']]);
  });

  it('les seules boucles sont celles déclarées', () => {
    const undeclared = loopsOf(graph).filter((loop) => !loop.some((file) => file in OPEN_LOOPS));
    expect(undeclared).toEqual([]);
  });

  it('une boucle défaite se retire de la liste', () => {
    const looping = new Set(loopsOf(graph).flat());
    expect(Object.keys(OPEN_LOOPS).filter((file) => !looping.has(file))).toEqual([]);
  });
});
