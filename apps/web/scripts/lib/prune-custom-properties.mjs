/**
 * UN JETON QUE RIEN NE LIT NE VOYAGE PAS DANS UNE PAGE INLINÉE (#21170).
 *
 * La landing de meeshy.me inline sa feuille : la table entière des jetons iOS
 * (`@meeshy/design-tokens/ios.css`, plus d'une centaine de propriétés
 * personnalisées) arrive dans chaque document pour une vingtaine de lectures.
 * Une propriété personnalisée qu'aucun `var()` du DOCUMENT ne lit — feuille,
 * style en ligne ou script — ne peint rien : la retirer ne change aucun
 * pixel. La passe tourne jusqu'au point fixe, parce qu'un alias retiré peut
 * laisser orphelin le jeton qu'il lisait.
 *
 * Ce n'est pas un minifieur : seules les déclarations `--nom: valeur` sont
 * touchées, découpées au `;` ou à la `}` de PREMIER NIVEAU — jamais dans une
 * parenthèse ni entre guillemets.
 */
const STYLE = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const DECLARATION = /^\s*(--[\w-]+)\s*:/;

const readNames = (text) => new Set([...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]));

const pruneSheet = (css, read) => {
  let out = '';
  let segment = '';
  let depth = 0;
  let quote = null;
  for (const char of css) {
    if (quote !== null) {
      segment += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      segment += char;
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    const boundary = depth === 0 && (char === ';' || char === '}' || char === '{');
    if (!boundary) {
      segment += char;
      continue;
    }
    const name = char === '{' ? undefined : DECLARATION.exec(segment)?.[1];
    if (name !== undefined && !read.has(name)) {
      if (char === '}') out = `${out.endsWith(';') ? out.slice(0, -1) : out}}`;
    } else {
      out += segment + char;
    }
    segment = '';
  }
  return out + segment;
};

/** Le document, ses feuilles `<style>` délestées des propriétés personnalisées que rien ne lit. */
export function pruneUnusedCustomProperties(html) {
  let current = html;
  for (;;) {
    const read = readNames(current);
    const next = current.replace(STYLE, (_, open, css, close) => `${open}${pruneSheet(css, read)}${close}`);
    if (next === current) return current;
    current = next;
  }
}
