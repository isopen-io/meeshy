/**
 * UNE RÈGLE DONT LA CLASSE EST ABSENTE DU DOCUMENT NE VOYAGE PAS DANS UNE PAGE INLINÉE.
 *
 * Les pages institutionnelles partagent UNE feuille et l'inlinent entière : chacune paie les styles
 * des autres (cartes de contact, questions de la FAQ…). Ces documents n'ont ni module ni hydratation :
 * une classe absente du corps et du script d'amorçage ne peut rien peindre.
 *
 * Le doute garde la règle : une classe compte comme présente dès que son nom apparaît quelque part
 * hors de la feuille, et ce que `:not()` ou un attribut nomment n'est jamais exigé.
 */
const STYLE = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const CONDITIONAL = /^@(?:media|supports|container)\b/;
const LAYER = /^@layer\b/;
const CLASS = /\.((?:\\.|[\w-]|[^\x00-\x7F])+)/g;

/** L'indice du premier caractère de `stops` à partir de `from`, hors guillemets, crochets et parenthèses. */
const seek = (css, from, stops) => {
  let depth = 0;
  let quote = null;
  for (let i = from; i < css.length; i += 1) {
    const char = css[i];
    if (char === '\\') i += 1;
    else if (quote !== null) quote = char === quote ? null : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (depth === 0 && stops.includes(char)) return i;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
  }
  return -1;
};

const closing = (css, open) => {
  for (let i = open + 1, depth = 1; ; i += 1) {
    i = seek(css, i, '{}');
    if (i === -1) throw new Error('feuille inlinée : accolade jamais fermée');
    depth += css[i] === '{' ? 1 : -1;
    if (depth === 0) return i;
  }
};

const selectorsOf = (prelude) => {
  const parts = [];
  for (let from = 0; ; ) {
    const comma = seek(prelude, from, ',');
    parts.push(prelude.slice(from, comma === -1 ? undefined : comma));
    if (comma === -1) return parts;
    from = comma + 1;
  }
};

const withoutArguments = (selector) => {
  let out = selector;
  for (;;) {
    const next = out.replace(/\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/g, '').replace(/(?<!\\)\([^()]*\)/g, '');
    if (next === out) return out;
    out = next;
  }
};

const canPaint = (selector, names) =>
  [...withoutArguments(selector).matchAll(CLASS)].every((match) => names.includes(match[1].replace(/\\(.)/g, '$1')));

const pruneRules = (css, names) => {
  let out = '';
  for (let at = 0; at < css.length; ) {
    const stop = seek(css, at, '{;');
    if (stop === -1) return out + css.slice(at);
    if (css[stop] === ';') {
      out += css.slice(at, stop + 1);
      at = stop + 1;
      continue;
    }
    const end = closing(css, stop);
    const prelude = css.slice(at, stop);
    const head = prelude.trim();
    const body = css.slice(stop + 1, end);
    at = end + 1;
    if (CONDITIONAL.test(head) || LAYER.test(head)) {
      const kept = pruneRules(body, names);
      if (kept.trim() !== '' || LAYER.test(head)) out += `${prelude}{${kept}}`;
    } else if (head.startsWith('@')) {
      out += `${prelude}{${body}}`;
    } else {
      const kept = selectorsOf(prelude).filter((selector) => canPaint(selector, names));
      if (kept.length > 0) out += `${kept.join(',')}{${body}}`;
    }
  }
  return out;
};

/** Le document, ses feuilles `<style>` délestées des règles qu'aucune de ses classes n'atteint. */
export function pruneUnusedClassRules(html) {
  const names = html.replace(STYLE, '').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
  return html.replace(STYLE, (_, open, css, close) => `${open}${pruneRules(css, names)}${close}`);
}
