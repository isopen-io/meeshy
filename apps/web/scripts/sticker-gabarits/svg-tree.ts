/**
 * L'ARBRE D'UN SVG ÉCRIT PAR CAIRO (#23144, lot C3) — `pdftocairo -svg` écrit
 * un document machine : une balise par ligne, aucun texte hors des espaces,
 * aucune valeur d'attribut qui contienne `<` ou `>`. Ce lecteur ne connaît que
 * cette forme, et le dit : un texte, un commentaire ou une section CDATA le
 * font échouer, jamais deviner.
 */
export type SvgNode = {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly SvgNode[];
};

type Draft = { readonly name: string; readonly attrs: Record<string, string>; readonly children: SvgNode[] };

const TAG = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/y;
const ATTR = /([\w:.-]+)="([^"]*)"/g;

const decode = (value: string): string => value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const encode = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const attrsOf = (source: string): Record<string, string> => Object.fromEntries([...source.matchAll(ATTR)].map((m) => [m[1] ?? '', decode(m[2] ?? '')]));

/** La racine `<svg>` du document, prologue XML ignoré. */
export function parseSvg(source: string): SvgNode {
  const body = source.replace(/^\s*<\?xml[^>]*\?>/, '');
  const stack: Draft[] = [{ name: '#root', attrs: {}, children: [] }];
  let at = 0;
  while (at < body.length) {
    const next = body.indexOf('<', at);
    const gap = body.slice(at, next < 0 ? body.length : next);
    if (gap.trim() !== '') throw new Error(`texte inattendu dans le SVG de cairo : « ${gap.trim().slice(0, 40)} »`);
    if (next < 0) break;
    TAG.lastIndex = next;
    const match = TAG.exec(body);
    if (match === null) throw new Error(`balise illisible à l'octet ${next} : « ${body.slice(next, next + 40)} »`);
    const [whole, closing = '', name = '', attrs = '', selfClosing = ''] = match;
    at = next + whole.length;
    const parent = stack[stack.length - 1] as Draft;
    if (closing === '/') {
      if (parent.name !== name || stack.length === 1) throw new Error(`fermeture </${name}> sans ouverture`);
      stack.pop();
      (stack[stack.length - 1] as Draft).children.push(parent);
      continue;
    }
    const node: Draft = { name, attrs: attrsOf(attrs), children: [] };
    if (selfClosing === '/') parent.children.push(node);
    else stack.push(node);
  }
  const [root] = (stack[0] as Draft).children;
  if (stack.length !== 1 || root === undefined || root.name !== 'svg') throw new Error('le document ne se referme pas sur une racine <svg>');
  return root;
}

export function serializeSvg(node: SvgNode): string {
  const attrs = Object.entries(node.attrs)
    .map(([key, value]) => ` ${key}="${encode(value)}"`)
    .join('');
  if (node.children.length === 0) return `<${node.name}${attrs}/>`;
  return `<${node.name}${attrs}>\n${node.children.map(serializeSvg).join('\n')}\n</${node.name}>`;
}

/** Tous les nœuds du sous-arbre, en profondeur, le nœud compris. */
export const descendants = (node: SvgNode): readonly SvgNode[] => [node, ...node.children.flatMap(descendants)];
