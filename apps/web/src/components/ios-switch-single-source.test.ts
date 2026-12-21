import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, test } from 'bun:test';

/**
 * L'INTERRUPTEUR D'iOS A UNE SOURCE UNIQUE (#10622). `components/ios-switch.tsx`
 * porte le dessin du `Toggle` de SwiftUI (piste 51 × 31, pastille 27 qui glisse de
 * 2 à 22) ; les réglages, la création de communauté et le formulaire des liens de
 * partage en gardaient chacun une copie privée, qui divergerait en silence au
 * premier changement de dessin. Ce témoin refuse toute source, hors du composant,
 * qui redessine la pastille glissante.
 */
const SOURCE_ROOT = new URL('..', import.meta.url).pathname;
const THUMB_TRAVEL = /insetInlineStart:\s*[\w.]+\s*\?\s*(?:22\s*:\s*2\b|'calc\()/;
const SHEET = 'styles/ios-switch.css';

const sourcesUnder = (directory: string): readonly string[] =>
  readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry) ? [path] : [];
  });

describe("l'interrupteur d'iOS a une source unique", () => {
  test('aucune source ne redessine la pastille glissante en style inline : le dessin vit dans sa feuille', () => {
    const copies = sourcesUnder(SOURCE_ROOT)
      .filter((path) => THUMB_TRAVEL.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SOURCE_ROOT, path));
    expect(copies).toEqual([]);
    expect(readFileSync(join(SOURCE_ROOT, 'components/ios-switch.tsx'), 'utf8')).toContain(`@/${SHEET}`);
  });

  test('la pastille glisse en transform et la teinte paraît en opacity, au ressort de Meeshy, retournée en RTL', () => {
    const sheet = readFileSync(join(SOURCE_ROOT, SHEET), 'utf8');
    expect(sheet).toMatch(/transform:\s*translateX\(20px\)/);
    expect(sheet).toMatch(/:dir\(rtl\)[^{]*\{\s*transform:\s*translateX\(-20px\)/);
    expect(sheet).toMatch(/transition:\s*transform var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(sheet).toMatch(/transition:\s*opacity var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(sheet).not.toMatch(/transition:[^;]*(?:inset|background|left)/);
  });

  test("les réglages de l'image d'un appel posent `IosSwitch` : la barre d'Effets ne redessine plus la piste ni la pastille (#18221, P8b.9)", () => {
    const bar = readFileSync(join(SOURCE_ROOT, 'components/call-effects-bar.tsx'), 'utf8');
    expect(bar).toContain("from './ios-switch'");
    expect(bar).toMatch(/<IosSwitch\b/);
    expect(bar).not.toMatch(/translate-x-\[/);
  });
});
