import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

// @ts-expect-error — module .mjs sans déclaration de types ; ce témoin
// interroge son API publique exactement comme le pilote le fait.
import { EXEMPT_PATHS, auditSources, exemptionOf, isInScope, scanSource } from './check-design-harmony.mjs';

/**
 * LE TÉMOIN DU GATE D'HARMONIE (#8879).
 *
 * Le gate refuse, dans le code des écrans, toute couleur que la charte
 * nomme déjà : un hexadécimal, un `rgb()`, une classe à couleur arbitraire,
 * un `bg-white`/`text-black` brut, une teinte de la palette Tailwind. Sa
 * LOGIQUE se garde ici, par ses deux moitiés — ce qu'il attrape, et ce qu'il
 * laisse passer à dessein (un jeton, un commentaire, une couleur de tiers
 * DÉCLARÉE) — sans quoi un gate vert ne dirait rien.
 */

type Violation = { readonly line: number; readonly kind: string; readonly match: string };

const kinds = (text: string): readonly string[] => (scanSource(text) as readonly Violation[]).map((v) => v.kind);

describe('scanSource — ce que le gate attrape', () => {
  test('un hexadécimal dans une chaîne, à 3, 6 ou 8 chiffres', () => {
    expect(kinds("const a = '#fff';")).toEqual(['hex']);
    expect(kinds('<div style={{ color: "#6366f1" }} />')).toEqual(['hex']);
    expect(kinds('const b = `0 0 0 1px #11223344`;')).toEqual(['hex']);
  });

  test('un rgb()/rgba()/hsl()/hsla() littéral', () => {
    expect(kinds("const a = 'rgba(0,0,0,0.5)';")).toEqual(['rgb']);
    expect(kinds("const a = 'rgb(0 0 0 / 0.35)';")).toEqual(['rgb']);
    expect(kinds("const a = 'hsl(240 5% 10%)';")).toEqual(['rgb']);
  });

  test('une classe Tailwind à couleur arbitraire', () => {
    expect(kinds('<p className="bg-[#111] p-2" />')).toEqual(['arbitrary-class']);
    expect(kinds('<p className="text-[rgb(1,2,3)]" />')).toEqual(['arbitrary-class']);
  });

  test('un utilitaire blanc/noir brut, avec ou sans opacité ni variante', () => {
    expect(kinds('<p className="text-white" />')).toEqual(['raw-white-black']);
    expect(kinds('<p className="p-2 hover:bg-black/40" />')).toEqual(['raw-white-black']);
    expect(kinds('<p className="border-t-white/20" />')).toEqual(['raw-white-black']);
    expect(kinds("const c = 'backdrop:bg-black/40';")).toEqual(['raw-white-black']);
  });

  test('un mot-clé `white`/`black` servi comme COULEUR CSS', () => {
    expect(kinds("const s = { color: 'white' };")).toEqual(['keyword']);
    expect(kinds("const s = { background: 'color-mix(in srgb, white 16%, transparent)' };")).toEqual(['keyword']);
    expect(kinds('const g = `linear-gradient(160deg, ${accent}, black 75%)`;')).toEqual(['keyword']);
    expect(kinds("const b = '1px solid white';")).toEqual(['keyword']);
  });

  test('une teinte de la palette Tailwind brute', () => {
    expect(kinds('<p className="text-red-500" />')).toEqual(['palette']);
    expect(kinds('<p className="bg-indigo-950/60" />')).toEqual(['palette']);
  });

  test('la LIGNE est celle du littéral, pas celle de la déclaration', () => {
    const found = scanSource("const a = 1;\nconst b = {\n  c: '#000',\n};\n") as readonly Violation[];
    expect(found.map((v) => v.line)).toEqual([3]);
  });
});

describe('scanSource — ce que le gate laisse passer à dessein', () => {
  test('un jeton, une variable, un color-mix de jetons', () => {
    expect(kinds("const a = 'var(--color-ios-ink)';")).toEqual([]);
    expect(kinds("const a = 'color-mix(in srgb, var(--color-ios-ink-3) 22%, transparent)';")).toEqual([]);
    expect(kinds('<p className="text-on-media bg-scrim border-edge" />')).toEqual([]);
    expect(kinds("const a = 'var(--ios-indigo-500)';")).toEqual([]);
  });

  test('un commentaire qui CITE une couleur', () => {
    expect(kinds("// l'ancien '#f45b5b' tenait 4,04:1\nconst a = 1;")).toEqual([]);
    expect(kinds("/* bg-black/40 était écrit ici */\nconst a = 1;")).toEqual([]);
  });

  test('une ancre, un identifiant ou un texte sans couleur', () => {
    expect(kinds("const a = '#section';")).toEqual([]);
    expect(kinds("const a = 'Black Friday';")).toEqual([]);
    expect(kinds('<p className="whitespace-nowrap text-body" />')).toEqual([]);
  });

  test('une apostrophe de texte JSX ne décale pas la lecture des chaînes', () => {
    expect(kinds("<p>l'écran</p>\n<div className=\"p-2\" />")).toEqual([]);
  });
});

describe('le marqueur inline — une couleur de TIERS, déclarée avec sa raison', () => {
  test('sur la même ligne, il exempte', () => {
    expect(kinds("const a = '#ff0000'; // harmony-exempt: couleur choisie par l'auteur de la story")).toEqual([]);
  });

  test('sur la ligne précédente, il exempte', () => {
    expect(kinds("// harmony-exempt: modèle de carte choisi par l'utilisateur\nconst a = '#ff0000';")).toEqual([]);
    expect(kinds("{/* harmony-exempt: vignette d'un effet d'appel */}\n<p style={{ color: '#ff0000' }} />")).toEqual([]);
  });

  test('SANS raison, il n\'exempte rien et se signale lui-même', () => {
    expect(kinds("const a = '#ff0000'; // harmony-exempt:")).toEqual(['marker-without-reason', 'hex']);
  });

  test("il n'exempte que sa ligne et la suivante", () => {
    expect(kinds("// harmony-exempt: tiers\nconst a = 1;\nconst b = '#ff0000';")).toEqual(['hex']);
  });
});

describe('le périmètre', () => {
  test('les tests et les déclarations sont hors périmètre', () => {
    expect(isInScope('components/bubble.tsx')).toBe(true);
    expect(isInScope('components/bubble.test.tsx')).toBe(false);
    expect(isInScope('bun-test.d.ts')).toBe(false);
    expect(isInScope('test-support/act-mount.ts')).toBe(false);
    expect(isInScope('components/story-compose-canvas.test.tsx')).toBe(false);
  });

  test('le studio de story et le composeur sont lus, plus aucun nom de fichier hors périmètre (#8936)', () => {
    expect(isInScope('components/story-compose-canvas.tsx')).toBe(true);
    expect(isInScope('routes/story-compose.tsx')).toBe(true);
    expect(isInScope('routes/story-compose-camera.tsx')).toBe(true);
    expect(isInScope('components/composer-tray.tsx')).toBe(true);
    expect(isInScope('components/composer-drop-veil.tsx')).toBe(true);
  });

  test("aucun fichier du studio ni du composeur ne garde une couleur écrite en dur (#8936)", () => {
    const src = fileURLToPath(new URL('../src', import.meta.url));
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
      );
    const sources = walk(src)
      .map((full) => relative(src, full))
      .filter((path) => /^(story-compose[-.]|composer)/.test(path.split('/').at(-1) ?? ''))
      .map((path) => ({ path, text: readFileSync(join(src, path), 'utf8') }));
    expect(sources.length).toBeGreaterThan(20);
    const dirty = sources
      .filter((source) => !/\.test\.tsx?$/.test(source.path))
      .map((source) => ({ path: source.path, count: (scanSource(source.text) as unknown[]).length }))
      .filter((file) => file.count > 0)
      .map((file) => `${file.path} (${file.count})`);
    expect(dirty).toEqual([]);
  });

  test("la composition d'une humeur, d'une publication et les crochets du studio sont lus (#8936)", () => {
    expect(isInScope('routes/status-compose.tsx')).toBe(true);
    expect(isInScope('routes/publication-compose.tsx')).toBe(true);
    expect(isInScope('lib/view/use-studio-sheet.ts')).toBe(true);
  });

  test('chaque chemin exempté porte sa RAISON', () => {
    expect((EXEMPT_PATHS as readonly { reason: string }[]).length).toBeGreaterThan(0);
    for (const entry of EXEMPT_PATHS as readonly { prefix: string; reason: string }[]) {
      expect(entry.prefix.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(20);
    }
  });

  test('un chemin exempté rend sa raison, un chemin de chrome rend null', () => {
    const [first] = EXEMPT_PATHS as readonly { prefix: string; reason: string }[];
    expect(exemptionOf(`${first?.prefix}x.ts`)).toBe(first?.reason);
    expect(exemptionOf('components/bubble.tsx')).toBe(null);
  });
});

describe("l'art d'attente baké — même dessin que sa source, même exemption", () => {
  test('le SVG généré du sticker Mee/Meo (components/screen-wait-art.ts) est exempté, comme sa source lib/mee/', () => {
    // La source du dessin est DÉJÀ exemptée sous `lib/mee/` (palette des
    // PERSONNAGES, peinte dans le SVG du sticker). Son jumeau BAKÉ — généré par
    // `scripts/generate-screen-wait-art.ts`, « ne pas modifier à la main », et
    // byte-identique à la source (gardé par `screen-wait.test.tsx`) — porte la
    // MÊME palette de personnages : le gate ne doit pas le compter comme chrome.
    expect(exemptionOf('lib/mee/screen-wait-art-source.ts')).not.toBe(null);
    expect(exemptionOf('components/screen-wait-art.ts')).not.toBe(null);
  });

  test("l'exemption du baké ne couvre ni le composant hôte ni son témoin, qui restent du chrome scanné", () => {
    expect(exemptionOf('components/screen-wait.tsx')).toBe(null);
    expect(isInScope('components/screen-wait.test.tsx')).toBe(false);
  });
});

describe("l'écran d'humeur — un chrome immersif qui se LIT dans la charte", () => {
  // La page d'humeur (`components/mood-page.tsx`) est un plein écran posé SUR un
  // média : encre blanche, voiles noirs, halo d'avatar. Chacune de ces couleurs
  // a un RÔLE que la charte nomme déjà (`on-media`, `on-brand`, `scrim*`,
  // `media-backdrop`) ; aucune ne doit rester un littéral brut. Le témoin lit la
  // VRAIE source par l'API publique du gate — la même que le pilote.
  const source = readFileSync(fileURLToPath(new URL('../src/components/mood-page.tsx', import.meta.url)), 'utf8');

  test('mood-page.tsx ne porte aucune couleur de chrome en dur', () => {
    expect(scanSource(source)).toEqual([]);
  });

  test("le chrome immersif passe par les jetons de la charte, pas par l'exemption", () => {
    expect(exemptionOf('components/mood-page.tsx')).toBe(null);
    expect(source).toContain('text-on-media');
    expect(source).toContain('var(--color-scrim');
    expect(source).toContain('var(--color-media-backdrop)');
  });
});

describe("le fini arc-en-ciel d'un aperçu — le spectre de la maison, pas une couleur en dur", () => {
  // La ligne d'aperçu (`components/lens-preview-line.tsx`) peint le fini
  // « rainbow » d'un message. Son spectre n'est PAS du chrome libre : c'est LE
  // SPECTRE DE LA MAISON (`RAINBOW_SPECTRUM`, miroir iOS `houseSpectrum`), déjà
  // joué par la bulle (`effects-runner`). Le dégradé doit donc en DÉRIVER —
  // pas être un arc-en-ciel réécrit en littéraux ici, qui divergeait de la
  // bulle et d'iOS. Pas une exemption : une source unique partagée.
  const source = readFileSync(fileURLToPath(new URL('../src/components/lens-preview-line.tsx', import.meta.url)), 'utf8');

  test('lens-preview-line.tsx ne porte aucune couleur en dur', () => {
    expect(scanSource(source)).toEqual([]);
  });

  test('le spectre vient de la source unique RAINBOW_SPECTRUM, pas d’une jumelle ni d’une exemption', () => {
    expect(exemptionOf('components/lens-preview-line.tsx')).toBe(null);
    expect(source).toContain('RAINBOW_SPECTRUM');
    expect(source).not.toContain('#f43f5e');
    expect(source).not.toContain('#a855f7');
  });
});

describe("la barre de talkie élargie — un chrome immersif qui se LIT dans la charte", () => {
  // La bande de talkie (`components/talkie-header-band.tsx`, transposition de
  // `TalkieHeaderLiveBar.swift`) est un chrome posé SUR le dégradé de la
  // conversation : encre blanche (pastille, dot, chrono), voiles noirs (repli
  // hors-ligne), filets et halos. Chaque couleur a un RÔLE que la charte nomme
  // (`on-media`, `scrim-soft`, `media-fill`/`-hairline`) — aucune ne doit rester
  // un littéral brut. Le rouge d'enregistrement est un APLAT sur surface sombre :
  // il se LIT `var(--ios-error-strong)` (miroir iOS `errorStrong`), jamais
  // `var(--color-error)` qui tombe à un rouge foncé illisible en thème clair.
  // Seuls restent exemptés, déclarés à la ligne : l'onde peinte en CANVAS (hors
  // du DOM) et le masque de luminance (`#000` = opaque, pas une couleur).
  const source = readFileSync(fileURLToPath(new URL('../src/components/talkie-header-band.tsx', import.meta.url)), 'utf8');

  test('talkie-header-band.tsx ne porte aucune couleur de chrome en dur', () => {
    expect(scanSource(source)).toEqual([]);
  });

  test("le chrome immersif passe par les jetons de la charte, pas par l'exemption de chemin", () => {
    expect(exemptionOf('components/talkie-header-band.tsx')).toBe(null);
    expect(source).toContain('var(--color-on-media)');
    expect(source).toContain('var(--color-scrim-soft)');
    expect(source).toContain('var(--color-media-fill)');
  });

  test("le rouge d'enregistrement se lit `ios-error-strong` (aplat sur surface sombre), jamais `color-error`", () => {
    expect(source).toContain('var(--ios-error-strong)');
    expect(source).not.toContain('var(--color-error)');
  });

  test("les deux seules exemptions sont déclarées à la ligne : canvas hors du DOM et masque de luminance", () => {
    expect(source).toContain('harmony-exempt:');
  });
});

describe("la famille appel — un masque de fondu UNIQUE, un verre qui se LIT dans la charte", () => {
  // Trois sites de la famille appel écrivaient le MÊME fondu de bord
  // (`linear-gradient(…, #000 8px, #000 calc(100% - 8px), transparent)`) en
  // JUMELLES divergentes : `RAIL_FADE` (call-control-actions, to bottom),
  // `ROW_EDGE_FADE` (call-row-keys, to right) et le `fade` de `stripBox`
  // (call-grid, paramétré). C'est un masque de LUMINANCE (#000 = opaque, pas
  // une couleur) — mais répété trois fois, il dérive en silence et compte six
  // fois au gate. Source unique désormais : `edgeFadeMask(axis)` dans
  // `call-row-keys.ts`, exemptée UNE fois à la ligne ; les trois sites la
  // consomment. Et le verre de la pastille d'appel (`call-floating-pill`)
  // était `color-mix(in srgb, white 22%, transparent)` — un filet blanc 22 %
  // que la charte nomme `media-hairline` (parité avec la pastille du talkie, 84w).
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const keys = read('lib/calls/call-row-keys.ts');
  const actions = read('components/call-control-actions.tsx');
  const grid = read('components/call-grid.tsx');
  const pill = read('components/call-floating-pill.tsx');

  test('les trois consommateurs du fondu ne portent plus aucun littéral de masque', () => {
    expect(scanSource(actions)).toEqual([]);
    expect(scanSource(grid)).toEqual([]);
  });

  test("le fondu de bord a UNE source `edgeFadeMask`, exemptée à la ligne dans call-row-keys", () => {
    expect(keys).toContain('edgeFadeMask');
    expect(keys).toContain('harmony-exempt:');
    expect(scanSource(keys)).toEqual([]);
    expect(exemptionOf('lib/calls/call-row-keys.ts')).toBe(null);
  });

  test('les jumelles RAIL_FADE / stripBox dérivent du masque unique, plus d’un littéral local', () => {
    expect(actions).toContain('edgeFadeMask');
    expect(actions).not.toContain('linear-gradient(to bottom, transparent, #000');
    expect(grid).toContain('edgeFadeMask');
    expect(grid).not.toContain("'linear-gradient(to ");
  });

  /* Témoin qui ÉVOLUE (#18223, S1.2) : le filet `media-hairline` était le fond d'« Arrêter » ; la planche S1, iOS
     et Android en font une capsule blanche à encre rouge, lue dans la charte (`--color-on-media`, `--ios-error-dark`,
     ceux du bandeau « Vous partagez »). La règle tient : aucun blanc en dur. */
  test("« Arrêter » de la pastille d'appel se lit dans la charte, jamais un blanc 22 % en dur", () => {
    expect(scanSource(pill)).toEqual([]);
    expect(pill).toContain("background: 'var(--color-on-media)'");
    expect(pill).toContain("color: 'var(--ios-error-dark)'");
    expect(pill).not.toContain('white 22%');
  });
});

describe("le bouton d'envoi — un fond de marque UNIQUE, une encre qui se LIT dans la charte", () => {
  // Trois surfaces peignaient le MÊME bouton d'envoi/soumission en JUMELLES
  // divergentes : le fond `linear-gradient(135deg, var(--accent), color-mix(in
  // srgb, var(--accent) 65%, white))` et l'encre `text-white` de son glyphe
  // étaient recopiés dans `composer.tsx` (envoi), `composer-tray.tsx` (envoi
  // d'un vocal) et `message-edit-composer.tsx` (soumission d'une édition). Les
  // deux premiers étaient alors hors périmètre du gate (`composer*`, lus depuis
  // #8936) ; le troisième était scanné, et ses deux littéraux (`, white` dans le color-mix, `text-white`)
  // comptaient au gate. Même bouton ⇒ trois fonds qui dériveraient en silence
  // si la marque changeait. Source unique désormais : le jeton composé
  // `--send-accent-fill` (app.css, dérivé de `var(--accent)`), et l'encre sur
  // aplat de marque `text-ios-on-brand` (= `--ios-on-brand`, #fff) que la
  // charte nomme déjà. Pas une exemption : un jeton partagé.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const edit = read('components/message-edit-composer.tsx');
  const composer = read('components/composer-line.tsx');
  const tray = read('components/composer-tray.tsx');

  test('message-edit-composer.tsx ne porte plus aucun littéral de couleur', () => {
    expect(scanSource(edit)).toEqual([]);
    expect(exemptionOf('components/message-edit-composer.tsx')).toBe(null);
  });

  test('les trois boutons dérivent du fond unique --send-accent-fill, plus d’un dégradé local', () => {
    for (const source of [edit, composer, tray]) {
      expect(source).toContain('var(--send-accent-fill)');
      expect(source).not.toContain('color-mix(in srgb, var(--accent) 65%, white)');
    }
  });

  test('le jeton se résout sur le bouton, là où --accent est posé, jamais sur :root où il n’existe pas', () => {
    const css = readFileSync(fileURLToPath(new URL('../src/styles/app.css', import.meta.url)), 'utf8');
    const rule = /([^{}/]+)\{[^}]*--send-accent-fill:/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''));
    expect(rule?.[1]?.trim()).toBe('.send-accent-fill');
    for (const source of [edit, composer, tray]) {
      expect(source).toContain('send-accent-fill ');
    }
  });

  test('le glyphe des trois boutons porte l’encre de marque text-ios-on-brand, jamais text-white', () => {
    for (const source of [edit, composer, tray]) {
      expect(source).toContain('text-ios-on-brand');
    }
    expect(edit).not.toContain('text-white');
  });
});

describe("la pastille d'action d'en-tête — l'encre blanche sur aplat saturé se LIT dans la charte", () => {
  // Deux pastilles de la barre d'en-tête d'un fil peignaient leur glyphe en
  // `'#fff'` brut dès qu'elles s'activent sur un aplat SATURÉ : `thread-header-
  // bring.tsx` (la cloche qui sonne, fond `var(--color-error)`) et
  // `thread-header-talkie.tsx` (le talkie pressé, fond `linear-gradient(135deg,
  // var(--accent), …)`). La charte nomme déjà cette encre — blanc sur un aplat
  // marque/accent/ERREUR est `var(--color-ios-on-brand)` (= `--ios-on-brand`,
  // #fff byte-identique) — donc le littéral quitte la surface sans rien changer
  // au rendu. Même rôle, même jeton que l'encre du bouton d'envoi (86w) ; pas
  // une exemption.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const bring = read('components/thread-header-bring.tsx');
  const talkie = read('components/thread-header-talkie.tsx');

  test('aucune des deux pastilles ne porte plus de littéral de couleur', () => {
    expect(scanSource(bring)).toEqual([]);
    expect(scanSource(talkie)).toEqual([]);
    expect(exemptionOf('components/thread-header-bring.tsx')).toBe(null);
    expect(exemptionOf('components/thread-header-talkie.tsx')).toBe(null);
  });

  test("l'encre active porte le jeton var(--color-ios-on-brand), jamais '#fff'", () => {
    for (const source of [bring, talkie]) {
      expect(source).toContain('var(--color-ios-on-brand)');
      expect(source).not.toContain("'#fff'");
    }
  });
});

describe("le ▶ d'une vignette vidéo — l'encre sur média se LIT dans la charte", () => {
  // La barre de composition d'un commentaire export (`routes/comment-compose-bar
  // .tsx`) peignait le ▶ posé SUR la vignette vidéo (`<img object-cover>`) en
  // `text-white` brut. La charte nomme déjà cette encre : un glyphe blanc POSÉ
  // SUR un média est `text-on-media` (= `--color-on-media` = `--ios-on-media` =
  // `#ffffff`, byte-identique, CONSTANT clair/sombre car un média reste un
  // média) — le même jeton que son voisin `comment-media.tsx` sur le même motif
  // (glyphe en surimpression de vignette). Le littéral quitte la surface sans
  // rien changer au rendu ; pas une exemption, un jeton partagé.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const bar = read('routes/comment-compose-bar.tsx');

  test('la barre de composition ne porte plus de littéral de couleur', () => {
    expect(scanSource(bar)).toEqual([]);
    expect(exemptionOf('routes/comment-compose-bar.tsx')).toBe(null);
  });

  test("le ▶ sur vignette porte le jeton text-on-media, jamais text-white", () => {
    expect(bar).toContain('text-on-media');
    expect(bar).not.toContain('text-white');
  });
});

describe("le masque de l'œil (face-rig) — un alpha, pas une couleur", () => {
  // `paintMask` (`lib/calls/face-rig.ts`) peint un dégradé radial sur un canvas
  // HORS DOM qui ne sert QUE de masque alpha : il est composé en
  // `globalCompositeOperation = 'destination-in'`, où seule la composante ALPHA
  // découpe l'œil agrandi — le noir `rgba(0, 0, 0, …)` n'est JAMAIS vu comme une
  // couleur, il n'y a que la rampe d'alpha 1 → 1 → 0 qui compose. La charte ne
  // nomme aucun jeton pour une rampe d'alpha de compositing ; comme le masque de
  // luminance de la famille appel (84w) et l'onde peinte en canvas, c'est une
  // exemption motivée À LA LIGNE, pas un chemin exempté — le fichier reste du
  // chrome scanné pour tout le reste.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const faceRig = read('lib/calls/face-rig.ts');

  test('le masque alpha ne laisse plus aucune violation au gate', () => {
    expect(scanSource(faceRig)).toEqual([]);
    expect(exemptionOf('lib/calls/face-rig.ts')).toBe(null);
  });

  test('la rampe est exemptée à la ligne, pas retirée (le masque reste un alpha)', () => {
    expect(faceRig).toContain('harmony-exempt:');
    expect(faceRig).toContain("globalCompositeOperation = 'destination-in'");
    expect(faceRig).toContain('rgba(0, 0, 0, 1)');
  });
});

describe("les replis d'un jeton de charte défini — un filet de contraste, jamais rendu", () => {
  // `var(--token, littéral)` dans un style inline : le littéral n'est que le
  // REPLI d'un jeton DÉCLARÉ en `@theme inline` (→ :root) dans ios.css / app.css
  // (`--color-ios-on-brand`, `--color-ios-fill`), donc jamais
  // rendu en pratique (garde `styles/declared-tokens.test.ts`). On le GARDE — c'est
  // un filet de contraste si le jeton manquait au montage : une encre claire absente
  // sur un aplat de marque rendrait le texte ILLISIBLE — et on l'exempte À LA LIGNE
  // avec sa raison, le fichier restant du chrome scanné pour tout le reste.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const files = [
    'components/battery-panel.tsx',
    'components/profile-relation-face.tsx',
    'components/vitrine-preview.tsx',
  ] as const;

  test('aucun des trois replis ne laisse de violation au gate', () => {
    for (const rel of files) {
      expect({ rel, violations: scanSource(read(rel)) }).toEqual({ rel, violations: [] });
      expect(exemptionOf(rel)).toBe(null);
    }
  });

  test('le repli est exempté à la ligne, pas retiré (le filet de contraste reste)', () => {
    expect(read('components/battery-panel.tsx')).toContain('var(--color-ios-on-brand, #fff)');
    expect(read('components/vitrine-preview.tsx')).toContain('var(--color-ios-fill, rgba(127,127,127,.14))');
    for (const rel of ['components/battery-panel.tsx', 'components/vitrine-preview.tsx']) expect(read(rel)).toContain('harmony-exempt:');
  });

  test('la face Actions n’a plus de repli depuis que l’échelle des cercles vit dans sa feuille (#19339) : plus aucune exemption non plus', () => {
    const source = read('components/profile-relation-face.tsx');
    expect(source).not.toMatch(/rgba?\(|#[0-9a-f]{3,8}['")]/iu);
    expect(source).not.toContain('harmony-exempt:');
  });
});

describe('les quatre derniers cas du gate — calcul, masque et letterbox (91w)', () => {
  // Les quatre littéraux qui restaient (gate 5/4 après 90w) ne sont PAS du
  // chrome brut : un masque de luminance (message-menu), un voile dynamique
  // composé (conversation-backdrop), une couleur calculée depuis la roue du
  // prisme (rank-blason), et un letterbox de scène (admin-post-preview). Trois
  // sont exemptés à la ligne avec leur raison ; le quatrième n'est PAS une
  // exemption mais une UNIFICATION : le letterbox admin prend le jeton
  // `--color-media-backdrop` (= #000000, byte-identique) que les visionneuses
  // plein écran (media-viewer, viewer-scene-page) peignent déjà. Gate → 0.
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), 'utf8');
  const exempted = [
    'components/message-menu.tsx',
    'components/conversation-backdrop.tsx',
    'components/game/rank-blason.tsx',
  ] as const;
  const adminPreview = 'routes/admin-post-preview.tsx';

  test('aucun des quatre fichiers ne laisse de violation au gate', () => {
    for (const rel of [...exempted, adminPreview]) {
      expect({ rel, violations: scanSource(read(rel)) }).toEqual({ rel, violations: [] });
      expect(exemptionOf(rel)).toBe(null);
    }
  });

  test('le letterbox admin est unifié sur le jeton (pas une exemption), les trois autres sont exemptés à la ligne', () => {
    expect(read(adminPreview)).toContain('backgroundColor: ');
    expect(read(adminPreview)).toContain('var(--color-media-backdrop)');
    expect(read(adminPreview)).not.toContain("backgroundColor: '#000'");
    for (const rel of exempted) expect(read(rel)).toContain('harmony-exempt:');
  });
});

describe('auditSources — le rapport', () => {
  test('compte par fichier, ignore les exemptés et le hors-périmètre', () => {
    const [first] = EXEMPT_PATHS as readonly { prefix: string }[];
    const report = auditSources([
      { path: 'components/a.tsx', text: "const a = '#fff';\nconst b = 'text-white';" },
      { path: 'components/b.tsx', text: "const a = 'var(--color-ios-ink)';" },
      { path: `${first?.prefix}c.ts`, text: "const a = '#123456';" },
      { path: 'components/a.test.tsx', text: "const a = '#fff';" },
    ]);
    expect(report.total).toBe(2);
    expect(report.files.map((f: { path: string }) => f.path)).toEqual(['components/a.tsx']);
  });
});

describe("la bannière d'appel entrant — l'encre d'une puce de filtre choisie se LIT dans la charte", () => {
  // La puce de filtre CHOISIE de la bannière (`components/call-incoming-banner
  // .tsx`, #23184) peignait son libellé en `var(--color-ios-on-brand-ink,
  // #000)` : un jeton que la charte ne définit nulle part, donc le repli `#000`
  // était la couleur peinte, écrite en dur. iOS peint ce libellé `Color.black`
  // sur une puce blanche (`CallModeCarousel.swift:587`), CONSTANT clair/sombre
  // parce que la bannière se pose sur un média. La charte nomme ce noir :
  // `--color-media-backdrop` (= `--ios-media-backdrop` = `#000000`,
  // byte-identique au repli peint, aucun changement visuel). Pas une exemption.
  const banner = readFileSync(fileURLToPath(new URL('../src/components/call-incoming-banner.tsx', import.meta.url)), 'utf8');

  test('la bannière ne porte plus de littéral de couleur', () => {
    expect(scanSource(banner)).toEqual([]);
    expect(exemptionOf('components/call-incoming-banner.tsx')).toBe(null);
  });

  test("l'encre de la puce choisie est var(--color-media-backdrop), jamais un jeton indéfini à repli", () => {
    expect(banner).toContain("preset === entry ? 'var(--color-media-backdrop)' : INK");
    expect(banner).not.toContain('--color-ios-on-brand-ink');
  });
});
