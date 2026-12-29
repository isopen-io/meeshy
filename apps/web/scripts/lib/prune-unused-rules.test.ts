import { describe, expect, test } from 'bun:test';

import { pruneInlinedSheet, pruneUnusedRules } from './prune-unused-rules.mjs';

/**
 * UNE RÈGLE QU'AUCUN ÉLÉMENT DE LA PAGE NE PORTE NE VOYAGE PAS AVEC ELLE.
 *
 * Les pages institutionnelles inlinent une feuille commune : les règles de la
 * FAQ et du contact partaient avec la politique de confidentialité. La passe
 * ne retire que ce qui ne peut RIEN peindre ici ; dans le doute, elle garde.
 */
const page = (css: string, body = ''): string => `<!doctype html><html class="dark"><head><style>${css}</style></head><body>${body}</body></html>`;
const sheetOf = (html: string): string => /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
const pruned = (css: string, body = ''): string => sheetOf(pruneUnusedRules(page(css, body)));

describe('pruneUnusedRules', () => {
  test('retire la règle d’une classe absente du document, garde celle d’une classe portée', () => {
    expect(pruned('.a{color:red}.b{color:blue}', '<p class="x a"></p>')).toBe('.a{color:red}');
  });

  test('une liste de sélecteurs reste entière tant qu’UN seul peut s’appliquer', () => {
    expect(pruned('.a,.b{color:red}.b,.c{color:blue}', '<p class="a"></p>')).toBe('.a,.b{color:red}');
  });

  test('un sélecteur composé part dès qu’UNE de ses classes manque', () => {
    expect(pruned('.a .b{color:red}.a.b:hover{color:red}.a>p{color:blue}', '<p class="a"></p>')).toBe('.a>p{color:blue}');
  });

  test('une classe citée dans une pseudo-classe fonctionnelle ne retire rien', () => {
    const css = '.a:not(.b){color:red}:is(.b,.c){color:red}:where(.b>p){color:red}';
    expect(pruned(css, '<p class="a"></p>')).toBe(css);
  });

  test('une classe échappée se compare à celle du balisage', () => {
    expect(pruned('.mt-1\\.5{margin:1px}.min-h-\\[44px\\]{margin:2px}.md\\:mt-12{margin:3px}', '<p class="mt-1.5 md:mt-12"></p>')).toBe('.mt-1\\.5{margin:1px}.md\\:mt-12{margin:3px}');
  });

  test('une classe que le balisage écrit en entités est la même classe', () => {
    const css = '.\\[\\&\\>p\\]\\:mt-1{margin:1px}';
    expect(pruned(css, '<p class="[&amp;&gt;p]:mt-1"></p>')).toBe(css);
  });

  test('une classe échappée par son code ne se devine pas : sa règle reste', () => {
    expect(pruned('.\\32 xl{margin:1px}')).toBe('.\\32 xl{margin:1px}');
  });

  test('ce qui n’a pas de classe reste : élément, attribut, racine', () => {
    const css = 'p{margin:0}[hidden]{display:none}:root{color:red}::placeholder{opacity:1}a[href=".b"]{color:red}';
    expect(pruned(css)).toBe(css);
  });

  test('une classe qu’un script du document pose compte comme portée', () => {
    expect(pruned(':root.light{color:red}.gone{color:red}', "<script>document.documentElement.classList.toggle('light')</script>")).toBe(':root.light{color:red}');
  });

  test('une règle vide part, et le bloc conditionnel qu’elle laisse vide avec elle', () => {
    expect(pruned(':root{}@supports (color:red){:root{}}@media (min-width:1px){@supports (color:red){.b{color:red}}}p{margin:0}')).toBe('p{margin:0}');
  });

  test('un bloc conditionnel garde ce qui s’y applique encore', () => {
    expect(pruned('@media (min-width:1px){.a{color:red}.b{color:blue}}', '<p class="a"></p>')).toBe('@media (min-width:1px){.a{color:red}}');
  });

  test('une couche reste même vide : c’est elle qui fixe l’ordre', () => {
    expect(pruned('@layer base, utilities;@layer components;@layer utilities{.b{color:red}}')).toBe('@layer base, utilities;@layer components;@layer utilities{}');
  });

  test('images clés, polices et propriétés déclarées ne sont pas des sélecteurs', () => {
    const css = '@keyframes k{0%{opacity:0}to{opacity:1}}@font-face{font-family:"x"}@property --a{syntax:"*";inherits:false}';
    expect(pruned(css)).toBe(css);
  });

  test('une accolade entre guillemets, un commentaire et une virgule entre parenthèses ne coupent rien', () => {
    const css = '/*! a{b} */.a:after{content:"}{"}.a:is(p,div){color:red}';
    expect(pruned(css, '<p class="a"></p>')).toBe(css);
  });

  test('un document sans feuille ressort à l’identique', () => {
    const html = '<!doctype html><html><body><p>.b{color:red}</p></body></html>';
    expect(pruneUnusedRules(html)).toBe(html);
  });
});

describe('pruneInlinedSheet', () => {
  test('une couleur que seule une règle retirée lisait part avec elle, et sa coquille aussi', () => {
    const css = ':root{--kept:red}:root{--gone:blue}.a{color:var(--kept)}.b{color:var(--gone)}';
    expect(sheetOf(pruneInlinedSheet(page(css, '<p class="a"></p>')))).toBe(':root{--kept:red}.a{color:var(--kept)}');
  });
});
