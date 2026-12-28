/**
 * Un texte cherché se compare tel quel, il n'est jamais un motif.
 *
 * Sur MongoDB, Prisma compile `contains`, `startsWith`, `endsWith` et l'égalité
 * insensible à la casse en `$regexMatch`, SANS échapper le texte : « c++ » fait
 * échouer la requête, et le `+` de `paul+meeshy@x.fr` ne se retrouve pas. Le
 * texte est donc échappé ici, une fois pour toutes les requêtes du client.
 */
const SPECIAL = /[.*+?^${}()|[\]\\\0]/;
const ALWAYS_COMPILED: ReadonlySet<string> = new Set(['contains', 'startsWith', 'endsWith']);
const COMPILED_WHEN_INSENSITIVE: ReadonlySet<string> = new Set(['equals', 'not', 'in', 'notIn']);

type Tree = Readonly<Record<string, unknown>>;
type Args = Tree | undefined;

const isTree = (value: unknown): value is Tree => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Le motif qui ne trouve que ce texte. Pour une requête BRUTE seulement : un filtre du client Prisma est échappé ci-dessous. */
export const literal = (text: string): string => text.replace(new RegExp(SPECIAL, 'g'), (found) => (found === '\0' ? '\\x00' : `\\${found}`));

const isCompiled = (key: string, insensitive: boolean): boolean =>
  ALWAYS_COMPILED.has(key) || (insensitive && COMPILED_WHEN_INSENSITIVE.has(key));

const literalOperand = (value: unknown): unknown =>
  typeof value === 'string' && SPECIAL.test(value) ? literal(value) : value;

/** Rend la MÊME référence quand rien ne change : presque toutes les requêtes. */
function mapTree(tree: Tree, change: (key: string, value: unknown) => unknown): Tree {
  let copy: Record<string, unknown> | null = null;
  for (const key in tree) {
    const next = change(key, tree[key]);
    if (next === tree[key]) continue;
    copy ??= { ...tree };
    copy[key] = next;
  }
  return copy ?? tree;
}

function mapList(list: readonly unknown[], change: (value: unknown) => unknown): readonly unknown[] {
  const next = list.map(change);
  return next.some((entry, index) => entry !== list[index]) ? next : list;
}

function literalFilter(filter: unknown, inheritedInsensitive = false): unknown {
  if (Array.isArray(filter)) return mapList(filter, (entry) => literalFilter(entry));
  if (!isTree(filter)) return filter;
  const insensitive = inheritedInsensitive || filter.mode === 'insensitive';
  return mapTree(filter, (key, value) => {
    if (typeof value === 'string') return isCompiled(key, insensitive) ? literalOperand(value) : value;
    if (Array.isArray(value) && isCompiled(key, insensitive)) return mapList(value, literalOperand);
    if (key === 'equals') return value;
    return literalFilter(value, insensitive && key === 'not');
  });
}

/** Ne touche que ce qui FILTRE (`where`, `having`, à toute profondeur de `select` et `include`), jamais ce qui s'écrit. */
export function withLiteralText<T extends Args>(args: T): T {
  if (!isTree(args)) return args;
  return mapTree(args, (key, value) => {
    if (key === 'where' || key === 'having') return literalFilter(value);
    if ((key === 'select' || key === 'include') && isTree(value)) {
      return mapTree(value, (_relation, nested) => (isTree(nested) ? withLiteralText(nested) : nested));
    }
    return value;
  }) as T;
}
