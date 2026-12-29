import { describe, expect, test } from 'bun:test';

import { pruneUnusedClassRules } from './prune-unused-classes.mjs';

const page = (css: string): string => `<head><style>${css}</style><script>classList.add('dark')</script></head><body><p class="lu md:grand">x</p></body>`;
const sheet = (css: string): string | undefined => /<style>([\s\S]*?)<\/style>/.exec(pruneUnusedClassRules(page(css)))?.[1];

describe('une règle dont la classe est absente du document ne voyage pas', () => {
  test('la règle lue reste, la règle orpheline part', () => {
    expect(sheet('.lu{color:red}.orphelin{color:blue}')).toBe('.lu{color:red}');
  });

  test('une liste de sélecteurs ne garde que ceux qui peuvent peindre', () => {
    expect(sheet('.orphelin,.lu:hover,.lu .orphelin{color:red}')).toBe('.lu:hover{color:red}');
  });

  test('une classe échappée se lit sous son nom, une classe posée par le script reste', () => {
    expect(sheet('.md\\:grand{width:1px}.md\\:petit{width:2px}.dark .lu{color:red}')).toBe('.md\\:grand{width:1px}.dark .lu{color:red}');
  });

  test('les éléments, la racine et ce que :not() ou un attribut nomment ne condamnent rien', () => {
    const css = ':root{--a:1px}p{margin:0}.lu:not(.orphelin){color:red}[data-x=".orphelin"]{color:red}';
    expect(sheet(css)).toBe(css);
  });

  test('un bloc conditionnel vidé part, une couche vidée reste pour son ordre', () => {
    expect(sheet('@media (width>=1px){.orphelin{a:b}}@layer base{.orphelin{a:b}}@media print{.lu{a:b}.orphelin{a:b}}')).toBe('@layer base{}@media print{.lu{a:b}}');
  });

  test('déclarations de couche, polices, images-clés et accolades entre guillemets passent telles quelles', () => {
    const css = '@layer a,b;@font-face{font-family:x}@keyframes k{0%{top:0}to{top:1px}}.lu:before{content:"}.orphelin{"}';
    expect(sheet(css)).toBe(css);
  });
});
