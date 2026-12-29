/**
 * UNE PAGE SANS SCRIPT NE PORTE PAS LES RÈGLES D'UNE AUTRE (#21170).
 *
 * Les pages institutionnelles partagent UNE feuille, inlinée dans chacune : `/privacy` transportait les cartes de `/contact`
 * et les questions de `/faq`. Une règle dont une classe n'est nulle part dans le document ne peint rien, une règle vide non
 * plus : les retirer ne change aucun pixel.
 *
 * Seules les classes écrites HORS parenthèse décident (`:not(.x)` vaut sans `.x`), et une classe nommée par un script du
 * document compte comme présente. `@layer` garde ses blocs vides : ils fixent l'ordre des couches.
 */
import { pruneUnusedCustomProperties } from './prune-custom-properties.mjs';

const STYLE = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const SCRIPT = /<script[^>]*>[\s\S]*?<\/script>/g;
const CLASS = /\.((?:\\.|[\w-])+)/g;
const CONDITION = /^@(media|supports|container)\b/;
const NESTED = /^@(media|supports|container|layer)\b/;

/** La fin de ce qui commence en `start` : chaîne, commentaire ou échappement se lisent d'un bloc. */
const nextIndex = (css, start) => {
  const char = css[start];
  if (char === '\\') return start + 2;
  if (char === '/' && css[start + 1] === '*') {
    const end = css.indexOf('*/', start + 2);
    return end === -1 ? css.length : end + 2;
  }
  if (char !== '"' && char !== "'") return start + 1;
  let at = start + 1;
  while (at < css.length && css[at] !== char) at += css[at] === '\\' ? 2 : 1;
  return at + 1;
};

/** Le premier de `stops` au premier niveau, depuis `start` ; `css.length` s'il manque. */
const find = (css, start, stops) => {
  let depth = 0;
  for (let at = start; at < css.length; at = nextIndex(css, at)) {
    const char = css[at];
    if (depth === 0 && stops.includes(char)) return at;
    if (char === '(' || char === '[' || char === '{') depth += 1;
    if (char === ')' || char === ']' || char === '}') depth -= 1;
  }
  return css.length;
};

/** Ce qu'un sélecteur EXIGE : ni ses parenthèses, ni ses chaînes, ni ses commentaires. */
const outsideParentheses = (selector) => {
  let out = '';
  for (let at = 0; at < selector.length; ) {
    const end = selector[at] === '(' ? find(selector, at + 1, ')') + 1 : nextIndex(selector, at);
    if (end === at + 1 || selector[at] === '\\') out += selector.slice(at, end);
    at = end;
  }
  return out;
};

const splitSelectors = (prelude) => {
  const selectors = [];
  for (let at = 0; at <= prelude.length; ) {
    const end = find(prelude, at, ',');
    selectors.push(prelude.slice(at, end));
    at = end + 1;
  }
  return selectors;
};

const pruneSheet = (css, isPresent) => {
  let out = '';
  for (let at = 0; at < css.length; ) {
    const stop = find(css, at, '{;');
    if (css[stop] !== '{') {
      out += css.slice(at, stop + 1);
      at = stop + 1;
      continue;
    }
    const end = find(css, stop + 1, '}');
    const prelude = css.slice(at, stop);
    const body = css.slice(stop + 1, end);
    at = end + 1;
    const name = prelude.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (NESTED.test(name)) {
      const kept = pruneSheet(body, isPresent);
      if (kept.trim() !== '' || !CONDITION.test(name)) out += `${prelude}{${kept}}`;
      continue;
    }
    if (name.startsWith('@')) {
      out += `${prelude}{${body}}`;
      continue;
    }
    const alive = splitSelectors(prelude).filter((selector) =>
      [...outsideParentheses(selector).matchAll(CLASS)].every((match) => isPresent(match[1])),
    );
    if (alive.length > 0 && body.trim() !== '') out += `${alive.join(',')}{${body}}`;
  }
  return out;
};

/** Le document, ses feuilles `<style>` délestées des règles qui n'y peignent rien. */
export function pruneDeadRules(html) {
  const content = html.replace(STYLE, '');
  const scripts = (content.match(SCRIPT) ?? []).join('\n');
  const written = new Set([...content.matchAll(/\sclass="([^"]*)"/g)].flatMap((match) => match[1].replace(/&amp;/g, '&').replace(/&gt;/g, '>').split(/\s+/)));
  /* Un échappement numérique (`\31 `) ne se déplie pas ici : la classe est tenue pour présente. */
  const isPresent = (escaped) => {
    if (/\\[0-9a-f]/i.test(escaped)) return true;
    const name = escaped.replace(/\\/g, '');
    return written.has(name) || scripts.includes(name);
  };
  return html.replace(STYLE, (_, open, css, close) => `${open}${pruneSheet(css, isPresent)}${close}`);
}

/** Règles mortes, puis jetons qu'elles seules lisaient, puis règles que ce retrait vide. Pour une page SANS script d'interface. */
export const leanScriptlessDocument = (html) => pruneDeadRules(pruneUnusedCustomProperties(pruneDeadRules(html)));
