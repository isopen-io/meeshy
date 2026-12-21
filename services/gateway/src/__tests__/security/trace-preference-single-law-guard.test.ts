/**
 * Mode fantôme (#25120) — une préférence de TRACE ne se lit que par la loi.
 *
 * `showReadReceipts` se lisait EN DIRECT sur une demi-douzaine de portes
 * (`prefs.showReadReceipts !== false`). Avec le mode fantôme, une trace a un
 * HÉRITAGE (la réception hérite de la lecture, la lecture exige la réception,
 * la consommation d'un média hérite de la lecture effective) : une porte qui lit
 * la clé nue ignore l'héritage, et sert ce que la personne a tu par une autre
 * clé. La loi est `sharesTrace` (`@meeshy/shared/utils/trace-visibility`), et
 * la passerelle la sert par `services/traces/traceSharing.ts`.
 *
 * Ce cliquet rougit sur toute lecture d'une clé de trace par accès de propriété
 * (`x.showReadReceipts`, `x?.showStoryViews`, `x['showMediaConsumption']`) dans
 * une source de production. Les DÉCLARATIONS (types, défauts, clés de catalogue)
 * ne sont pas des lectures et n'y tombent pas.
 *
 * `showTypingIndicator` (trace « activité ») n'y est pas encore : sa porte
 * (`StatusHandler`) passe sous la loi au lot présence/activité (#25122).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..', '..');
const KEYS = ['showReadReceipts', 'showDeliveryReceipts', 'showStoryViews', 'showConversationPresence', 'showMediaConsumption'];
const KEY_GROUP = KEYS.join('|');
const DIRECT_READ = new RegExp(`(?:\\?\\.|\\.)\\s*(?:${KEY_GROUP})\\b|\\[\\s*['"\`](?:${KEY_GROUP})['"\`]\\s*\\]`);

const isTestPath = (path: string) => /__tests__|\.test\.ts$|\.spec\.ts$/.test(path);

function productionSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return isTestPath(path) || name === 'node_modules' ? [] : productionSources(path);
    return path.endsWith('.ts') && !path.endsWith('.d.ts') && !isTestPath(path) ? [path] : [];
  });
}

/** Retire commentaires de bloc et de ligne ; les chaînes restent (une clé citée en chaîne n'est pas une lecture). */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

export function directTraceReads(source: string): number[] {
  return withoutComments(source)
    .split('\n')
    .flatMap((line, index) => (DIRECT_READ.test(line) ? [index + 1] : []));
}

describe('une préférence de trace ne se lit que par la loi (#25120)', () => {
  const files = productionSources(SRC);

  it('le balayage voit bien un corpus substantiel (non-vacuité)', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('le détecteur reconnaît les trois formes de lecture, et ignore commentaires et déclarations', () => {
    expect(directTraceReads('const a = prefs.showReadReceipts !== false;')).toEqual([1]);
    expect(directTraceReads('const a = prefs?.showStoryViews;')).toEqual([1]);
    expect(directTraceReads("const a = prefs['showMediaConsumption'];")).toEqual([1]);
    expect(directTraceReads('// prefs.showReadReceipts\n/* x.showDeliveryReceipts */')).toEqual([]);
    expect(directTraceReads('  showReadReceipts: true,\n  readonly showStoryViews?: boolean;')).toEqual([]);
  });

  it('aucune source de production ne lit une clé de trace en direct', () => {
    const offenders = files.flatMap((path) =>
      directTraceReads(readFileSync(path, 'utf8')).map((line) => `${relative(SRC, path)}:${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
