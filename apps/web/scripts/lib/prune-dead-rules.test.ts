import { describe, expect, test } from 'bun:test';

import { leanScriptlessDocument, pruneDeadRules } from './prune-dead-rules.mjs';

/**
 * UNE PAGE INSTITUTIONNELLE NE PORTE PAS LES RÈGLES D'UNE AUTRE (#21170).
 *
 * Les neuf pages partagent UNE feuille, inlinée dans chacune : la politique de confidentialité transportait les cartes de
 * contact et les questions de la FAQ. Une règle dont la classe n'est nulle part dans le document ne peint rien.
 */
const page = (css: string, body = ''): string => `<!doctype html><html class="dark"><head><style>${css}</style></head><body>${body}</body></html>`;
const sheetOf = (html: string): string => /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

describe('pruneDeadRules', () => {
  test('retire la règle d’une classe que le document ne porte pas, garde celle qu’il porte', () => {
    expect(sheetOf(pruneDeadRules(page('.a{color:red}.b{color:blue}', '<i class="x a"></i>')))).toBe('.a{color:red}');
  });

  test('d’une liste de sélecteurs, seuls les morts partent', () => {
    expect(sheetOf(pruneDeadRules(page('.a,.b,p{color:red}', '<i class="a"></i>')))).toBe('.a,p{color:red}');
  });

  test('un sélecteur composé meurt avec une seule de ses classes', () => {
    expect(sheetOf(pruneDeadRules(page('.a .b{color:red}.a:hover{color:blue}', '<i class="a"></i>')))).toBe('.a:hover{color:blue}');
  });

  test('une classe écrite dans une parenthèse ne fait jamais tomber sa règle', () => {
    const css = '.a:not(.b){color:red}:where(.c>:not(:last-child)){margin:0}';
    expect(sheetOf(pruneDeadRules(page(css, '<i class="a"></i>')))).toBe(css);
  });

  test('une classe échappée se compare à son nom écrit', () => {
    const css = '.md\\:mt-12{margin:0}.text-\\[1\\.5rem\\]{color:red}';
    expect(sheetOf(pruneDeadRules(page(css, '<i class="md:mt-12 text-[1.5rem]"></i>')))).toBe(css);
    expect(sheetOf(pruneDeadRules(page(css, '<i class="md:mt-12"></i>')))).toBe('.md\\:mt-12{margin:0}');
  });

  test('une classe que pose un script du document reste', () => {
    const css = ':root.light{color:black}';
    expect(sheetOf(pruneDeadRules(page(css, '<script>e.classList.add("light")</script>')))).toBe(css);
    expect(sheetOf(pruneDeadRules(page(css)))).toBe('');
  });

  test('une règle vide part, et la condition qu’elle laisse vide aussi', () => {
    expect(sheetOf(pruneDeadRules(page('p{}@supports (color:red){:root{}@media print{p{}}}i{color:red}')))).toBe('i{color:red}');
  });

  test('l’ordre des couches, les animations et les polices ne se touchent pas', () => {
    const css = '@layer base,utilities;@layer base{}@keyframes k{0%{opacity:0}to{opacity:1}}@font-face{font-family:x}@property --p{syntax:"*";inherits:false}';
    expect(sheetOf(pruneDeadRules(page(css)))).toBe(css);
  });

  test('ni une chaîne ni un commentaire ne coupe une règle', () => {
    const css = 'p:after{content:"}.b{"}/*! .b{ */i[title="a,b"]{color:red}';
    expect(sheetOf(pruneDeadRules(page(css)))).toBe(css);
  });

  test('un document sans feuille ressort à l’identique', () => {
    const html = '<!doctype html><html><body><p>.b{}</p></body></html>';
    expect(pruneDeadRules(html)).toBe(html);
  });
});

describe('leanScriptlessDocument', () => {
  test('le jeton que seule une règle morte lisait part avec elle', () => {
    expect(sheetOf(leanScriptlessDocument(page(':root{--a:1;--b:2}.a{order:var(--a)}.b{order:var(--b)}', '<i class="a"></i>')))).toBe(':root{--a:1}.a{order:var(--a)}');
  });
});
