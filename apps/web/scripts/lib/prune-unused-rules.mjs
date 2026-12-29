import { pruneUnusedCustomProperties } from './prune-custom-properties.mjs';

/**
 * UNE RÈGLE QUI NE PEUT RIEN PEINDRE NE VOYAGE PAS DANS UNE PAGE INLINÉE.
 *
 * Les pages institutionnelles inlinent UNE feuille commune : les règles de la
 * FAQ, du contact et des partenaires partaient avec la politique de
 * confidentialité. Une règle dont CHAQUE sélecteur exige une classe absente du
 * document ne s'applique à rien ; une règle vide non plus. Les retirer ne
 * change aucun pixel.
 *
 * Dans le doute, la règle reste : une classe citée dans `:not()`, `:is()` ou
 * `:where()` ne compte pas, une classe qu'un script du document nomme est
 * tenue pour portée, et une couche (`@layer`) reste même vide — c'est elle qui
 * fixe l'ordre des autres.
 */
const STYLE = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const CLASS_ATTRIBUTE = /\sclass="([^"]*)"/g;
const SCRIPT = /<script[^>]*>([\s\S]*?)<\/script>/g;
const CLASS_SELECTOR = /\.((?:\\.|[\w-]|[^\u0000-\u007f])+)/g;
/** `\32 xl` : une classe écrite par son code ne se compare pas, sa règle reste. */
const CODED = /\\[0-9a-f]/i;
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
const decoded = (text) => text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]);
const CONDITIONAL = /^@(?:media|supports|container)\b/;

/** L'index qui suit une chaîne ou un commentaire ouvert en `at`, sinon `at`. */
const skipOpaque = (css, at) => {
  if (css.startsWith('/*', at)) {
    const end = css.indexOf('*/', at + 2);
    return end === -1 ? css.length : end + 2;
  }
  const quote = css[at];
  if (quote !== '"' && quote !== "'") return at;
  let end = at + 1;
  while (end < css.length && css[end] !== quote) end += css[end] === '\\' ? 2 : 1;
  return end + 1;
};

/** Les énoncés d'une feuille : `{ head, body }` pour un bloc, `body` nul pour un énoncé clos par `;`. */
const statementsOf = (css) => {
  const statements = [];
  let start = 0;
  let open = -1;
  let depth = 0;
  let at = 0;
  while (at < css.length) {
    const next = skipOpaque(css, at);
    if (next !== at) {
      at = next;
      continue;
    }
    if (css[at] === '\\') {
      at += 2;
      continue;
    }
    if (css[at] === '{') {
      if (depth === 0) open = at;
      depth += 1;
    } else if (css[at] === '}') {
      depth -= 1;
      if (depth === 0) {
        statements.push({ head: css.slice(start, open), body: css.slice(open + 1, at) });
        start = at + 1;
      }
    } else if (css[at] === ';' && depth === 0) {
      statements.push({ head: css.slice(start, at + 1), body: null });
      start = at + 1;
    }
    at += 1;
  }
  return { statements, rest: css.slice(start) };
};

/** Les sélecteurs d'une liste, vidés de ce qui tient entre parenthèses, crochets ou guillemets. */
const bareSelectorsOf = (head) => {
  const selectors = [''];
  let depth = 0;
  let at = 0;
  while (at < head.length) {
    const next = skipOpaque(head, at);
    if (next !== at) {
      at = next;
      continue;
    }
    const char = head[at];
    const taken = char === '\\' ? head.slice(at, at + 2) : char;
    if (taken === ')' || taken === ']') depth -= 1;
    else if (taken === '(' || taken === '[') depth += 1;
    else if (taken === ',' && depth === 0) selectors.push('');
    else if (depth === 0) selectors[selectors.length - 1] += taken;
    at += taken.length;
  }
  return selectors;
};

const classesOf = (selector) =>
  [...selector.matchAll(CLASS_SELECTOR)]
    .map((match) => match[1])
    .filter((name) => !CODED.test(name))
    .map((name) => name.replace(/\\(.)/g, '$1'));

const pruneSheet = (css, carried) => {
  const { statements, rest } = statementsOf(css);
  const kept = statements.map(({ head, body }) => {
    if (body === null) return head;
    const name = head.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (name.startsWith('@layer')) return `${head}{${pruneSheet(body, carried)}}`;
    if (CONDITIONAL.test(name)) {
      const inner = pruneSheet(body, carried);
      return inner.trim() === '' ? '' : `${head}{${inner}}`;
    }
    if (name.startsWith('@')) return `${head}{${body}}`;
    const applies = body.trim() !== '' && bareSelectorsOf(name).some((selector) => classesOf(selector).every(carried));
    return applies ? `${head}{${body}}` : '';
  });
  return kept.join('') + rest;
};

/** Le document, ses feuilles `<style>` délestées des règles qu'aucun de ses éléments ne peut porter. */
export function pruneUnusedRules(html) {
  const markup = html.replace(STYLE, '');
  const classes = new Set([...markup.matchAll(CLASS_ATTRIBUTE)].flatMap((match) => decoded(match[1]).split(/\s+/)));
  const scripts = [...markup.matchAll(SCRIPT)].map((match) => match[1]).join('\n');
  const carried = (name) => classes.has(name) || scripts.includes(name);
  return html.replace(STYLE, (_, open, css, close) => `${open}${pruneSheet(css, carried)}${close}`);
}

/** Les règles, puis les propriétés que seules ces règles lisaient, puis les coquilles qu'elles laissent. */
export const pruneInlinedSheet = (html) => pruneUnusedRules(pruneUnusedCustomProperties(pruneUnusedRules(html)));
