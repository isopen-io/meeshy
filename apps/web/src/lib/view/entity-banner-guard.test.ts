import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ENTITY_BANNER_LAW } from '@meeshy/shared/utils/entity-banner';

/**
 * AUCUN ÉCRAN NE FIXE LA HAUTEUR D'UNE BANNIÈRE D'ENTITÉ (#22624) — la bannière d'une personne, d'une communauté ou
 * d'une conversation tient sa hauteur de la loi partagée (`lib/view/entity-banner.ts`). Les hôtes sont DÉRIVÉS du
 * code (qui peint une bannière ?), jamais énumérés : un écran neuf entre dans la garde le jour où il peint.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const posix = (path: string): string => path.split(sep).join('/');

const sourcesUnder = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourcesUnder(path);
    return /\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

const SOURCES: readonly { readonly file: string; readonly text: string }[] = sourcesUnder(SRC).map((path) => ({
  file: posix(relative(SRC, path)),
  text: readFileSync(path, 'utf8'),
}));

/** Qui peint la bannière d'une entité : son image, son design, son cadre, ou l'un des blocs qui la portent. */
const BANNER_MARKERS =
  /attachmentSrc\([^)]*[bB]anner|<ProfileBannerDesign|<ProfileBannerFrame|<CommunityBanner|<FriendGlass|bannerPaint\(|data-conversation-card-banner|data-admin-member-banner|data-admin-image-current|data-invite-banner|data-signup-inviter-banner|onb-profile-banner/;

const READS_THE_LAW = /lib\/view\/entity-banner'|@meeshy\/shared\/utils\/entity-banner'/;

/** Ce qui peint une bannière sans en décider la hauteur — chaque entrée dit pourquoi. */
const NOT_A_BANNER_BLOCK: Readonly<Record<string, string>> = {
  'components/friend-glass.tsx': 'peint à la hauteur que son hôte lui remet (`banner.height`) ; ses hôtes (`<FriendGlass`) sont dans la garde',
  'components/profile-decor-sheet.tsx': 'vignettes de l’ART au rapport natif de la loi (registre des rapports ci-dessous), sans bornes de surface',
  'components/mood-page.tsx': 'fond PLEIN ÉCRAN de la page d’humeur : la bannière y est un décor, pas un bloc',
  'components/search-communities-band.tsx': 'tuile dont la bannière est le FOND (65 × 55), pas un bloc de bannière',
  'components/player-banner.tsx': 'bannière de JOUEUR du Jeu : un objet du Jeu, avec sa propre mise en page',
  'styles/onboarding-profile.css': 'habille le bouton ; sa hauteur est posée en ligne par `onboarding-profile.tsx`, qui lit la loi',
};

const HOSTS = SOURCES.filter((source) => BANNER_MARKERS.test(source.text));
const GUARDED = HOSTS.filter((source) => NOT_A_BANNER_BLOCK[source.file] === undefined);

/** Une cote en dur : `height: 120`, `h-[104px]`, `min-height: 44px`, `BANNER_HEIGHT = 76`. */
const LITERAL_HEIGHT = /\b(?:height|minHeight|maxHeight|min-height|max-height|block-size):\s*\d+|(?<![\w-])h-\[\d+px\]|\bBANNER\w*(?:HEIGHT|_H)\b\w*\s*=\s*\d+/;
/** Une marge négative en dur à côté d'une bannière : la morsure de l'avatar. */
const LITERAL_BITE = /marginTop:\s*-\d+|margin-top:\s*-\d+|-mt-\[?\d+/;
const NEAR = 2;

type Hit = { readonly file: string; readonly line: number; readonly text: string };

const hitsOf = (pattern: RegExp, sources: readonly { readonly file: string; readonly text: string }[]): readonly Hit[] =>
  sources.flatMap((source) => {
    const lines = source.text.split('\n');
    return lines.flatMap((text, index) => {
      if (!pattern.test(text)) return [];
      const around = lines.slice(Math.max(0, index - NEAR), index + NEAR + 1).join('\n');
      return /banner/i.test(around) ? [{ file: source.file, line: index + 1, text: text.trim() }] : [];
    });
  });

/** Une hauteur en dur voisine du mot « banner » qui n'est PAS celle d'une bannière — chaque entrée dit pourquoi. */
const NOT_A_BANNER_HEIGHT: Readonly<Record<string, string>> = {
  'routes/community-settings-parts.tsx: style={{ minWidth: 44, minHeight: 44, padding: 8, color: ON_MEDIA, outlineColor: ON_MEDIA, opacity: disabled || bannerBusy ? 0.55 : 1 }}':
    'cible tactile du bouton « changer la bannière »',
  "routes/communities-parts.tsx: <div data-community-preview aria-hidden=\"true\" className=\"relative overflow-hidden rounded-hero\" style={{ height: 160, boxShadow: `0 6px 12px color-mix(in srgb, ${accent} 35%, transparent)` }}>":
    'aperçu de la CARTE de communauté à la création : une tuile dont le dégradé est le fond, pas un bloc de bannière',
  "routes/profile-sections.tsx: <span className=\"block rounded-chip\" style={{ marginTop: -entityBannerAvatarOverlap(90), width: 98, height: 98, backgroundColor: 'var(--color-ios-card)' }} />":
    'disque du squelette d’AVATAR (90 + son liseré), qui mord sur la bannière par la loi',
};

const key = (hit: Hit): string => `${hit.file}: ${hit.text}`;

/** Les rapports 3:1 écrits en dur : des vignettes de l'ART, tenues au rapport de la loi par ce registre. */
const RATIO_LITERAL = /aspect-\[(\d+)\/1\]|aspect-ratio:\s*(\d+)\s*\/\s*1|aspectRatio:\s*['"`](\d+)\s*\/\s*1/g;
const ART_AT_LAW_RATIO: Readonly<Record<string, number>> = {
  'components/decor-stage.tsx': 2,
  'components/profile-decor-sheet.tsx': 3,
  'components/pack-sheet.tsx': 1,
};

describe('aucun écran ne fixe la hauteur d’une bannière d’entité (#22624)', () => {
  test('les hôtes sont dérivés du code, et les écrans connus en sont', () => {
    const files = HOSTS.map((source) => source.file);
    [
      'routes/profile-sections.tsx',
      'routes/user-profile-header.tsx',
      'routes/communities-parts.tsx',
      'routes/community-settings-parts.tsx',
      'routes/chat-join-parts.tsx',
      'routes/onboarding-profile.tsx',
      'routes/discover-parts.tsx',
      'routes/admin-member-images.tsx',
      'components/friend-suggestions-strip.tsx',
      'components/conversation-link-card.tsx',
      'components/contact-card-account.tsx',
      'components/signup-inviter-hero.tsx',
      'components/decor-stage.tsx',
    ].forEach((file) => expect(files).toContain(file));
  });

  test('chaque hôte lit la loi', () => {
    expect(GUARDED.filter((source) => !READS_THE_LAW.test(source.text)).map((source) => source.file)).toEqual([]);
  });

  test('aucune hauteur de bannière en dur', () => {
    expect(hitsOf(LITERAL_HEIGHT, GUARDED).filter((hit) => NOT_A_BANNER_HEIGHT[key(hit)] === undefined).map(key)).toEqual([]);
  });

  test('aucune morsure d’avatar en dur à côté d’une bannière', () => {
    expect(hitsOf(LITERAL_BITE, GUARDED).map(key)).toEqual([]);
  });

  test('un rapport écrit en dur est celui de la loi, et il est inventorié', () => {
    const found = SOURCES.flatMap((source) =>
      [...source.text.matchAll(RATIO_LITERAL)]
        .map((match) => Number(match[1] ?? match[2] ?? match[3]))
        .filter((ratio) => ratio === ENTITY_BANNER_LAW.frame.aspect)
        .map(() => source.file),
    );
    const counted = Object.fromEntries([...new Set(found)].sort().map((file) => [file, found.filter((entry) => entry === file).length]));
    expect(counted).toEqual(Object.fromEntries(Object.entries(ART_AT_LAW_RATIO).sort(([a], [b]) => a.localeCompare(b))));
    expect(ENTITY_BANNER_LAW.frame.aspect).toBe(3);
  });

  test('la garde PEUT tomber : une cote, une classe ou une morsure en dur près d’une bannière sont vues', () => {
    const planted = (text: string) => [{ file: 'planted.tsx', text }];
    expect(hitsOf(LITERAL_HEIGHT, planted('<div data-user-banner\n  style={{ height: 120 }}>')).length).toBe(1);
    expect(hitsOf(LITERAL_HEIGHT, planted("const BANNER = 'relative h-[104px]';")).length).toBe(1);
    expect(hitsOf(LITERAL_HEIGHT, planted('const BANNER_HEIGHT = 76;')).length).toBe(1);
    expect(hitsOf(LITERAL_BITE, planted('<Banner />\n<div style={{ marginTop: -45 }}>')).length).toBe(1);
    expect(hitsOf(LITERAL_HEIGHT, planted('<div style={{ height: 120 }}>')).length).toBe(0);
    expect(hitsOf(LITERAL_HEIGHT, planted("const BANNER_ROW = 'flex min-h-[72px]';")).length).toBe(0);
    expect(BANNER_MARKERS.test('<img src={attachmentSrc(profile.banner)} />')).toBe(true);
    expect(READS_THE_LAW.test("import { entityBannerBox } from '@/lib/view/entity-banner';")).toBe(true);
    expect(READS_THE_LAW.test("import { bannerPaint } from './profile-banner-design';")).toBe(false);
  });

  test('aucune exemption périmée : chaque entrée des registres désigne encore quelque chose', () => {
    const hostFiles = new Set(HOSTS.map((source) => source.file));
    expect(Object.keys(NOT_A_BANNER_BLOCK).filter((file) => !hostFiles.has(file))).toEqual([]);
    const literal = new Set(hitsOf(LITERAL_HEIGHT, GUARDED).map(key));
    expect(Object.keys(NOT_A_BANNER_HEIGHT).filter((entry) => !literal.has(entry))).toEqual([]);
  });
});
