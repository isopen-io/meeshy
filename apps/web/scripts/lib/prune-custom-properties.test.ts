import { describe, expect, test } from 'bun:test';

import { pruneUnusedCustomProperties } from './prune-custom-properties.mjs';

/**
 * UN JETON QUE RIEN NE LIT NE PÈSE RIEN SUR UNE PAGE INLINÉE (#21170).
 *
 * La landing inline la table entière des jetons iOS (plus d'une centaine de
 * propriétés personnalisées) pour en lire une vingtaine. Une propriété que
 * nul `var()` du document ne lit ne peint rien : la retirer ne change aucun
 * pixel, et rend à la vitrine le poids que son cadre consomme.
 */
const page = (css: string, body = ''): string => `<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`;

describe('pruneUnusedCustomProperties', () => {
  test('retire une propriété qu’aucun var() ne lit, garde celle qu’on lit', () => {
    const out = pruneUnusedCustomProperties(page(':root{--a:#fff;--b:red}.x{color:var(--a)}'));
    expect(out).toContain('--a:#fff');
    expect(out).not.toContain('--b:');
    expect(out).toContain('.x{color:var(--a)}');
  });

  test('suit les chaînes : un jeton lu seulement par un jeton retiré part aussi', () => {
    const out = pruneUnusedCustomProperties(page(':root{--base:blue;--alias:var(--base);--kept:green}.x{color:var(--kept)}'));
    expect(out).not.toContain('--alias');
    expect(out).not.toContain('--base');
    expect(out).toContain('--kept:green');
  });

  test('un jeton lu par un autre jeton LU reste', () => {
    const out = pruneUnusedCustomProperties(page(':root{--base:blue;--alias:var(--base)}.x{color:var(--alias)}'));
    expect(out).toContain('--base:blue');
    expect(out).toContain('--alias:var(--base)');
  });

  test('un var() d’un style en ligne ou d’un script du document compte comme une lecture', () => {
    const out = pruneUnusedCustomProperties(page(':root{--inline:1px;--scripted:2px;--dead:3px}', '<i style="width:var(--inline)"></i><script>el.style.width="var(--scripted)"</script>'));
    expect(out).toContain('--inline:1px');
    expect(out).toContain('--scripted:2px');
    expect(out).not.toContain('--dead');
  });

  test('une valeur à parenthèses ou entre guillemets n’est jamais coupée en route', () => {
    const out = pruneUnusedCustomProperties(page(':root{--gone:color-mix(in srgb,var(--x) 10%,transparent);--font:"A;B",sans-serif;--x:red}.y{font-family:var(--font)}'));
    expect(out).toContain('<style>:root{--font:"A;B",sans-serif}.y{font-family:var(--font)}</style>');
  });

  test('la dernière déclaration d’un bloc, sans point-virgule, se retire aussi', () => {
    expect(pruneUnusedCustomProperties(page(':root{--keep:1;--last:2}.z{order:var(--keep)}'))).toContain(':root{--keep:1}');
  });

  test('un document sans feuille ressort à l’identique', () => {
    const html = '<!doctype html><html><body><p>--pas-un-jeton: rien</p></body></html>';
    expect(pruneUnusedCustomProperties(html)).toBe(html);
  });
});
