import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';

import { Avatar } from './avatar';

/**
 * CE QUE PORTE UN AVATAR A LA MÊME TAILLE AVEC OU SANS CONTOUR (#22621) — un contour posé dans l'empreinte réduit le
 * visage à 84 % ; il ne réduit ni le point de présence, ni l'humeur, ni la batterie, ni le cercle, et n'éteint pas
 * l'orbite d'écoute. Deux lignes voisines d'une liste portent les mêmes badges.
 */

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const filet = BUILTIN_RING_PACKS[0]!.items[0]!;
const masque = BUILTIN_RING_PACKS.find((pack) => pack.slug === 'cadres-illustres')!.items.find((item) => item.key === 'masque-felin')!;
const HERE = dirname(fileURLToPath(import.meta.url));

const worn = {
  presence: 'online',
  battery: { tone: 'low', level: 64, charging: false, spoken: 'Batterie faible, 64 %' },
  circle: { level: 'CLOSE', icon: '🔥', spoken: 'Proche' },
  listening: { glyph: '🎵', text: 'Clair de lune', spoken: 'écoute Clair de lune' },
} as const;

const render = (props: Readonly<Record<string, unknown>>): string =>
  renderToStaticMarkup(<Avatar initials="AD" color="#6366f1" size={44} name="Ada" {...props} />);

/** La balise ouvrante qui porte `marker`, telle que le rendu statique l'écrit. */
const tagOf = (html: string, marker: string): string => html.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? '';
const styleOf = (html: string, marker: string, key: string): string =>
  tagOf(html, marker).match(new RegExp(`(?:^|[";\\s])${key}:([^;"]+)`))?.[1] ?? 'absent';
const attributeOf = (tag: string, key: string): string => tag.match(new RegExp(`\\s${key}="([^"]*)"`))?.[1] ?? 'absent';

const measured = (html: string) => ({
  presence: styleOf(html, 'data-presence=', 'width'),
  circle: styleOf(html, 'data-avatar-circle=', 'width'),
  battery: attributeOf(tagOf(html, 'data-battery-glyph='), 'width'),
  orbit: attributeOf(html.slice(html.indexOf('data-listening-orbit')).match(/<text[^>]*>/)?.[0] ?? '', 'font-size'),
});

describe('ce que porte un avatar a la même taille avec ou sans contour (#22621)', () => {
  test('à 44 px, la personne décorée porte les badges de sa voisine', () => {
    const bare = measured(render(worn));
    const ringed = measured(render({ ...worn, ring: filet }));
    expect(Object.values(bare)).not.toContain('absent');
    expect(ringed).toEqual(bare);
  });

  test('l’humeur aussi : une pastille de même côté', () => {
    const bare = styleOf(render({ mood: '🌙' }), 'data-mood=', 'width');
    const ringed = styleOf(render({ mood: '🌙', ring: filet }), 'data-mood=', 'width');
    expect(bare).toBe(`${Math.round(resolveAvatarAdornments({ nominal: 44 }).mood.side)}px`);
    expect(ringed).toBe(bare);
  });

  test('l’orbite d’écoute ne s’éteint plus quand le contour réduit le visage sous 40 px', () => {
    expect(render({ ...worn, ring: filet })).toContain('data-listening-orbit');
  });

  test('les tailles sont celles de la loi partagée, pas d’un ratio local', () => {
    const law = resolveAvatarAdornments({ nominal: 44 });
    const bare = measured(render(worn));
    expect(bare.presence).toBe(`${law.presence.diameter}px`);
    expect(bare.circle).toBe(`${law.circle.diameter}px`);
    expect(bare.battery).toBe(String(Math.round(law.battery.iconWidth)));
    expect(bare.orbit).toBe(String(law.orbit.fontSize));
  });

  test('sur l’avatar d’une cellule de frappe (22), l’humeur se pose encore (#9065), à la proportion du visage (#24850)', () => {
    expect(styleOf(render({ size: 22, mood: '🌙', presence: 'online' }), 'data-mood=', 'width')).toBe('9px');
  });

  test('un petit avatar ne porte que l’essentiel : ni batterie ni cercle ni orbite à 24', () => {
    const html = render({ ...worn, size: 24 });
    expect(html).toContain('data-presence="online"');
    expect(['data-avatar-battery', 'data-avatar-circle', 'data-listening-orbit'].filter((mark) => html.includes(mark))).toEqual([]);
  });

  test('sous une décoration, les badges sont une couche posée par le cadre, à la place de l’empreinte', () => {
    const html = render({ ...worn, ring: filet });
    const layer = html.slice(html.indexOf('data-avatar-adornments'));
    expect(html).toContain('data-avatar-adornments');
    expect(['data-presence=', 'data-avatar-circle=', 'data-avatar-battery=', 'data-listening-orbit'].filter((mark) => !layer.includes(mark))).toEqual([]);
    const law = resolveAvatarAdornments({ nominal: 44 });
    expect(Number.parseFloat(styleOf(html, 'data-presence=', 'left'))).toBeCloseTo(law.presence.center.x - law.presence.diameter / 2, 3);
    expect(styleOf(html, 'data-presence=', 'left')).toBe(styleOf(render(worn), 'data-presence=', 'left'));
  });

  test('sous un cadre illustré animé, rien ne passe sous le film ni ne rétrécit avec le visage', () => {
    const html = render({ ...worn, ring: masque });
    const front = html.indexOf('data-ring-decor="front"');
    expect(front).toBeGreaterThan(-1);
    expect(html.indexOf('data-avatar-adornments')).toBeGreaterThan(front);
    expect(measured(html)).toEqual(measured(render(worn)));
  });
});

/**
 * SANG ROUGE, PROCHE FLAMME (#20532) — la goutte de Sang est rouge sang plein et la flamme de Proche porte un
 * dégradé jaune → orange → rouge, lus dans les jetons `--ios-*` ; les autres niveaux gardent le fond de marque.
 * Le scintillement de Proche est coupé par la règle globale `prefers-reduced-motion` de `app.css`.
 */
describe('la pastille de cercle : Sang rouge sang, Proche flamme dégradée (#20532)', () => {
  const circleTag = (level: string, icon: string): string =>
    tagOf(render({ circle: { level, icon, spoken: level } }), 'data-avatar-circle=');

  test('Sang : la goutte est peinte rouge sang plein, jamais en marque', () => {
    const tag = circleTag('BLOOD', '🩸');
    expect(tag).toContain('--ios-error-strong');
    expect(tag).not.toContain('--color-ios-brand');
  });

  test('Proche : la flamme porte un dégradé jaune, orange et rouge, jamais en marque', () => {
    const tag = circleTag('CLOSE', '🔥');
    expect(tag).toContain('linear-gradient');
    expect(tag).toContain('--ios-warning');
    expect(tag).toContain('--ios-state-ephemeral');
    expect(tag).toContain('--ios-error-strong');
    expect(tag).not.toContain('--color-ios-brand');
  });

  test('les autres niveaux gardent le fond de marque', () => {
    expect(circleTag('FRIEND', '👥')).toContain('--color-ios-brand');
    expect(circleTag('COMMUNITY', '🏘️')).toContain('--color-ios-brand');
  });

  test('la pastille reste posée sur l’ancre de la loi, à 44 px', () => {
    const law = resolveAvatarAdornments({ nominal: 44 });
    const tag = circleTag('BLOOD', '🩸');
    expect(Number.parseFloat(styleOf(tag, 'data-avatar-circle=', 'left'))).toBeCloseTo(law.circle.center.x - law.circle.diameter / 2, 3);
    expect(Number.parseFloat(styleOf(tag, 'data-avatar-circle=', 'top'))).toBeCloseTo(law.circle.center.y - law.circle.diameter / 2, 3);
  });
});

/**
 * AUCUN RATIO LOCAL NE REVIENT, NULLE PART DANS L'APPLICATION (#22621).
 *
 * Les hôtes gardés ne sont pas une liste : ils sont DÉRIVÉS. Tout fichier de `src/` qui pose un marqueur de badge
 * d'avatar (`data-presence=`, `data-mood=`, `data-avatar-battery`…) ou qui lit la couleur de présence EST un hôte, et
 * un hôte lit la loi : un `size * 0.x` qui y paraît est une seconde loi, que la garde nomme. Un fichier neuf qui
 * dessine son propre point entre donc dans la garde sans que personne ne l'y inscrive.
 */
const SRC = join(HERE, '..');
const BADGE_MARKERS = /data-presence=|data-mood=|data-self-mood|data-avatar-battery|data-avatar-circle|data-listening-orbit|data-avatar-phone|presenceDotHex|PRESENCE_HEX/;
const LOCAL_RATIO = /\b(?:size|nominal|avatarSize|side|badge|diameter)\s*\*\s*0?\.\d+/g;
const READS_THE_LAW = /resolveAvatarAdornments|AVATAR_ADORNMENT_LAW|railMoodBadge|lib\/view\/listening-orbit/;

/** Un marqueur homonyme qui n'est pas un badge d'avatar : dit pourquoi, fichier par fichier. */
const NOT_A_BADGE_HOST: Readonly<Record<string, string>> = {
  'components/composer-catalogue-stickers.tsx': '`data-mood` y dit l’AMBIANCE d’un sticker du catalogue (sa catégorie de tri), pas l’humeur d’une personne',
  'components/kit/meeshy-glass-pill.tsx': '`data-presence` y dit si la PILULE est montée ou rangée, pas la présence d’une personne',
  'lib/export/scene/scene-export-branding-identity.ts': 'résout la COULEUR du point servi ; sa géométrie est peinte par scene-export-branding-paint.ts',
};

/** Ce qui, dans un hôte, multiplie une taille sans être un badge : extrait exact et raison. */
const NOT_A_BADGE_RATIO: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'components/avatar-face.tsx': {
    'size * 0.38': 'le corps des initiales',
    'size * 0.07': 'l’épaisseur du contour d’humeur, un trait et non une taille de badge',
  },
  'lib/export/scene/scene-export-branding-paint.ts': {
    'side * 0.38': 'le corps des initiales sur la toile',
    'side * 0.9': 'la mise en page de la carte d’identité (avatar, puis nom)',
    'size * 0.3': 'l’écart entre le nom et le logo du cercle, en corps de police',
    'size * 0.7': 'la ligne de base du mot « meeshy » sous le logo, en corps de police',
  },
};

const sourcesUnder = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourcesUnder(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

const badgeHosts = (): readonly { readonly file: string; readonly source: string }[] =>
  sourcesUnder(SRC)
    .map((path) => ({ file: relative(SRC, path).split(sep).join('/'), source: readFileSync(path, 'utf8') }))
    .filter(({ file, source }) => BADGE_MARKERS.test(source) && NOT_A_BADGE_HOST[file] === undefined);

const localRatiosIn = (file: string, source: string): readonly string[] =>
  (source.match(LOCAL_RATIO) ?? []).filter((hit) => NOT_A_BADGE_RATIO[file]?.[hit] === undefined);

describe('aucun hôte de badge d’avatar ne redéclare un ratio de taille (#22621)', () => {
  const hosts = badgeHosts();

  test('les hôtes sont dérivés de leurs marqueurs : les composants de la loi, le rail et la toile d’export en sont', () => {
    const files = hosts.map((host) => host.file);
    const expected = [
      'components/avatar-face.tsx',
      'components/battery-glyph.tsx',
      'components/phone-reachability-glyph.tsx',
      'components/avatar-circle-badge.tsx',
      'components/listening-orbit.tsx',
      'components/story-rail.tsx',
      'components/story-rail-self-tile.tsx',
      'lib/export/scene/scene-export-branding-paint.ts',
    ];
    expect(expected.filter((file) => !files.includes(file))).toEqual([]);
  });

  test('aucun hôte ne multiplie une taille d’avatar par un ratio local', () => {
    const offenders = hosts.flatMap(({ file, source }) => localRatiosIn(file, source).map((hit) => `${file} : ${hit}`));
    expect(offenders).toEqual([]);
  });

  test('chaque hôte lit la loi, directement ou par un composant qui la lit', () => {
    const blind = hosts.filter(({ source }) => !READS_THE_LAW.test(source)).map((host) => host.file);
    expect(blind).toEqual([]);
  });

  test('la géométrie de l’orbite lit la loi', () => {
    const source = readFileSync(join(HERE, '../lib/view/listening-orbit.ts'), 'utf8');
    expect(source.match(LOCAL_RATIO) ?? []).toEqual([]);
    expect(source).toContain('resolveAvatarAdornments');
  });

  test('la garde PEUT tomber : un point dessiné à la main, avec son ratio, est nommé', () => {
    const rogue = '<span data-presence="online" style={{ width: size * 0.3 }} />';
    expect(BADGE_MARKERS.test(rogue)).toBe(true);
    expect(localRatiosIn('components/rogue.tsx', rogue)).toEqual(['size * 0.3']);
    expect(READS_THE_LAW.test(rogue)).toBe(false);
  });

  test('aucune exemption ne survit à ce qu’elle exemptait', () => {
    const stale = [
      ...Object.keys(NOT_A_BADGE_HOST).filter((file) => !BADGE_MARKERS.test(readFileSync(join(SRC, file), 'utf8'))),
      ...Object.entries(NOT_A_BADGE_RATIO).flatMap(([file, hits]) => {
        const source = readFileSync(join(SRC, file), 'utf8');
        return Object.keys(hits).filter((hit) => !source.includes(hit)).map((hit) => `${file} : ${hit}`);
      }),
    ];
    expect(stale).toEqual([]);
  });
});
