import { readFileSync } from 'fs';
import { join, relative } from 'path';
import { walk } from './file-size-sweep';

/**
 * `{ champ: { lt: x } }` sur une colonne qui peut porter `null`.
 *
 * MongoDB range `null` avant toute valeur : `lt` et `lte` apparient donc un
 * `null` EXPLICITE (jamais une clé absente), `gt` et `gte` non. Une passe qui
 * efface « ce qui est échu » efface alors aussi ce qui n'expire plus : un lien
 * de partage rendu permanent partait à la nuit suivante (#26469).
 */
export type UpperBoundSite = { readonly file: string; readonly field: string; readonly model: string };

type Columns = { readonly optional: ReadonlySet<string>; readonly required: ReadonlySet<string> };

const COMPARABLE = /^\s+(\w+)\s+(?:DateTime|Int|Float|String|BigInt)(\?)?(?=\s|$)/;
const DELEGATE = /\.\s*(\w+)\s*\.\s*(?:find\w+|update\w*|delete\w*|count|aggregate|groupBy|upsert)\s*\(/g;
const BOUND = /(\w+)\s*:\s*\{([^{}]*\blte?\s*:[^{}]*)\}/g;

export function columnsByModel(schema: string): ReadonlyMap<string, Columns> {
  const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
  return new Map(models.map(([, name, body]) => {
    const columns = body.split('\n').flatMap((line) => {
      const match = line.match(COMPARABLE);
      return match ? [{ name: match[1], optional: match[2] === '?' }] : [];
    });
    return [name.charAt(0).toLowerCase() + name.slice(1), {
      optional: new Set(columns.filter((column) => column.optional).map((column) => column.name)),
      required: new Set(columns.filter((column) => !column.optional).map((column) => column.name)),
    }];
  }));
}

/** Même longueur que la source : les commentaires citent la forme fautive pour l'expliquer. */
const withoutComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`])\/\/[^\n]*/gm, (line, before: string) => before + ' '.repeat(line.length - before.length));

/** Le délégué Prisma appelé juste au-dessus, ou `''` : un modèle inconnu reste jugé, jamais excusé. */
const delegateAbove = (text: string, index: number): string =>
  [...text.slice(Math.max(0, index - 1200), index).matchAll(DELEGATE)].at(-1)?.[1] ?? '';

/** Le sort de `null` est DIT : exclu à côté (`not: null`, ou une borne basse, que `null` ne passe pas) ou voulu dans le même `OR`. */
const nullIsDecided = (text: string, index: number, field: string, bounds: string): boolean =>
  /\bnot\s*:\s*null\b|\bgte?\s*:/.test(bounds)
  || new RegExp(`\\b${field}\\s*:\\s*\\{\\s*not\\s*:\\s*null|(?<!data\\s*:\\s*)\\{\\s*${field}\\s*:\\s*null\\s*,?\\s*\\}|unset(?:OrNull)?\\(\\s*'${field}'`)
    .test(text.slice(Math.max(0, index - 320), index + 320));

export function nakedUpperBoundsIn(file: string, source: string, models: ReadonlyMap<string, Columns>): UpperBoundSite[] {
  const text = withoutComments(source);
  const nullableSomewhere = new Set([...models.values()].flatMap((columns) => [...columns.optional]));
  return [...text.matchAll(BOUND)].flatMap((match) => {
    const [, field, bounds] = match;
    const index = match.index ?? 0;
    if (!nullableSomewhere.has(field) || nullIsDecided(text, index, field, bounds)) return [];
    const model = delegateAbove(text, index);
    if (models.get(model)?.required.has(field)) return [];
    return [{ file, field, model }];
  });
}

export function sweepNakedUpperBounds(root: string, schemaPath: string): { readonly filesScanned: number; readonly sites: readonly UpperBoundSite[] } {
  const models = columnsByModel(readFileSync(schemaPath, 'utf8'));
  const files = walk(root).filter((file) => file.endsWith('.ts') && !file.includes('__tests__') && !file.endsWith('.test.ts'));
  return {
    filesScanned: files.length,
    sites: files.flatMap((file) => nakedUpperBoundsIn(relative(root, file).split('\\').join('/'), readFileSync(file, 'utf8'), models)),
  };
}

export const SCHEMA_PATH = join(__dirname, '../../../../../packages/shared/prisma/schema.prisma');
