import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import ts from 'typescript';

import { FriendRowView, friendRowModelOf } from '@/components/friend-row';
import GlobalSearchScreen from '@/components/global-search-screen';
import { MapSelfCard } from '@/components/map-self-card';
import { StarredMoreMenu } from '@/components/starred-more-menu';
import { ThreadComposerFold } from '@/components/thread-composer-fold';
import { UnifiedMapPersonCard, type PersonCardModel } from '@/components/unified-map-person-card';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadGlobalSearchCatalog } from '@/lib/i18n-global-search-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { MIN_RATIO, loadGlassDensities, loadIosSchemes, resolveColor, wcagContrastRatio, type RGBA } from '../../scripts/lib/glass-contrast.mjs';
import { DiscoverHeader } from './discover-parts';
import { DetailActions } from './link-families-parts';
import { LinksCodeSheet } from './links-code-sheet';
import { LinksProfileTicket } from './links-profile-ticket';
import { ProfileCallButtons } from './user-profile-call';

/**
 * LE VERRE POSÉ SUR UNE PAGE SUIT LE THÈME (#19340) — sans ton, le kit prend le verre `deep`, fait pour couvrir une
 * photo : sur une page claire il se peint en gris sombre. Sur un hôte de la couleur de la page, il prend aussi le fond
 * « carte », sinon le disque se confond avec elle et ne se lit plus comme un bouton (l'iPhone le remplit de
 * `secondarySystemBackground`). Prouvé sur les écrans rendus, puis par l'inventaire des sources.
 */
const { mount } = kitMount();
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const noop = () => undefined;
/** L'indigo de marque est l'encre des glyphes du kit : un glyphe demande 3:1, un texte 4,5. Toute autre encre tient 4,5. */
const floorOf = (ink: string): number => (ink === 'var(--color-ios-brand)' ? MIN_RATIO['non-text'] : MIN_RATIO.text);

const PERSON: PersonCardModel = {
  id: 'leo',
  name: 'Léo',
  avatar: undefined,
  presence: undefined,
  circle: 'CLOSE',
  precision: 'exact',
  updatedAt: '2026-12-07T09:58:00Z',
  expiresAt: '2026-12-07T10:42:00Z',
  motion: undefined,
  distance: { kind: 'unknown' },
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33',
  actions: ['call', 'write', 'talkie', 'bring'],
  overflow: ['shareMine'],
  battery: undefined,
  listening: undefined,
} as unknown as PersonCardModel;

const personCard = (circle: PersonCardModel['circle']) => (
  <UnifiedMapPersonCard
    language="fr"
    model={{ ...PERSON, circle }}
    now={Date.parse('2026-12-07T10:00:00Z')}
    talking={false}
    handlers={{ onCall: noop, onWrite: noop, talkie: { press: noop, release: noop }, onBring: noop, onOverflow: noop, onAuthorizeLocation: noop, onStep: noop }}
  />
);

const selfCard = (shared: boolean) => (
  <MapSelfCard
    language="fr"
    viewers={shared ? [{ userId: 'u1', name: 'Amina', avatar: undefined, precision: 'exact', until: Date.parse('2026-12-15T12:00:00Z'), circle: 'CLOSE' }] : []}
    faceOf={() => ({ avatar: undefined, presence: undefined, mood: undefined, ring: null })}
    located={shared}
    sharesBattery={false}
    fixedPoint={false}
    onViewer={noop}
    onManage={noop}
    onStopAll={noop}
    onEnableLocation={noop}
    onSettings={noop}
    onClose={noop}
  />
);

const SURFACE = '--ios-surface';
const CARD = '--ios-surface-card';

const friendRow = () => (
  <FriendRowView
    language="fr"
    model={friendRowModelOf({ language: 'fr', person: { id: 'u-ines', username: 'ines.b', displayName: 'Inès Benali', avatar: null }, level: 'FRIEND', presence: 'offline', lastActiveAt: null, now: new Date('2026-12-06T12:00:00.000Z'), engagement: undefined, today: '2026-12-06', distance: undefined, battery: undefined, listening: undefined, mood: undefined })}
    writing={false}
    onOpen={noop}
    onWrite={noop}
    onPreview={noop}
  />
);

type Case = { readonly name: string; readonly element: () => ReactElement; readonly glasses: number; readonly ground: string };

const CASES: readonly Case[] = [
  { name: 'le billet de « Mes liens »', element: () => <LinksProfileTicket language="fr" username="aissa" onCopy={noop} onOpenCode={noop} onSend={noop} />, glasses: 3, ground: CARD },
  { name: 'la feuille du QR', element: () => <LinksCodeSheet language="fr" url="https://meeshy.me/@aissa" visitsToday={57} onClose={noop} />, glasses: 1, ground: SURFACE },
  { name: 'le détail d’un lien', element: () => <DetailActions actions={[{ name: 'copy', label: 'Copier', glyph: null, tint: 'var(--color-ios-brand)', onClick: noop }]} />, glasses: 1, ground: SURFACE },
  { name: 'les appels d’une fiche', element: () => <ProfileCallButtons language="fr" name="Amina" pending={null} online onCall={noop} />, glasses: 2, ground: SURFACE },
  { name: 'ma fiche sans partage', element: () => selfCard(false), glasses: 4, ground: SURFACE },
  { name: 'ma fiche qui partage', element: () => selfCard(true), glasses: 4, ground: SURFACE },
  { name: 'la fiche d’une personne', element: () => personCard('CLOSE'), glasses: 7, ground: SURFACE },
  { name: 'l’en-tête de Découvrir', element: () => <DiscoverHeader language="fr" />, glasses: 2, ground: SURFACE },
  { name: 'la ligne d’un ami', element: friendRow, glasses: 1, ground: SURFACE },
  { name: 'le menu des messages étoilés', element: () => <StarredMoreMenu language="fr" onRemoveAll={noop} />, glasses: 1, ground: SURFACE },
  {
    name: 'la recherche générale',
    element: () => (
      <QueryClientProvider client={appQueryClient}>
        <GlobalSearchScreen initialQuery="" initialTab={null} onClose={noop} />
      </QueryClientProvider>
    ),
    glasses: 1,
    ground: SURFACE,
  },
];

const glassesOf = (host: ParentNode): readonly HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.kit-btn.glass-tone, [data-kit-code-card] .glass-tone')];

const show = async (element: ReactElement): Promise<void> => {
  mount(element);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadCirclesCatalog('fr'), loadGlobalSearchCatalog('fr'), loadMyFriendsCatalog('fr')]);
});

describe('le verre d’une page suit le thème, et son disque s’en détache', () => {
  for (const { name, element, glasses, ground } of CASES) {
    test(name, async () => {
      await show(element());
      const drawn = glassesOf(document).map((glass) => [glass.getAttribute('data-glass-tone'), glass.getAttribute('data-glass-tint')]);
      expect(drawn).toEqual(Array.from({ length: glasses }, () => ['theme', ground === CARD ? null : 'card']));
    });
  }
});

const TOKENS = join(SRC, '../../../packages/design-tokens');
const declarationsIn = (file: string): Record<string, string> =>
  Object.fromEntries([...readFileSync(file, 'utf8').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map((match) => [match[1] ?? '', (match[2] ?? '').trim()]));

const aliases = { ...declarationsIn(join(SRC, 'styles/ios.css')), ...declarationsIn(join(SRC, 'styles/app.css')) };
const varsOf = (scheme: 'light' | 'dark'): Record<string, string> => ({ ...aliases, ...declarationsIn(join(TOKENS, 'tokens.css')), ...declarationsIn(join(TOKENS, `${scheme}.css`)), ...loadIosSchemes()[scheme] });

const over = (top: RGBA, bottom: RGBA): RGBA => {
  const channel = (key: 'r' | 'g' | 'b') => top[key] * top.a + bottom[key] * (1 - top.a);
  return { r: channel('r'), g: channel('g'), b: channel('b'), a: 1 };
};

/** `resolveColor`, plus le mélange de deux couleurs du thème (l'encre d'un cercle). */
const paint = (value: string, vars: Record<string, string>): RGBA => {
  const mix = /^color-mix\(in srgb, (var\(--[\w-]+\)) (\d+)%, (var\(--[\w-]+\))\)$/u.exec(value);
  if (mix === null) return resolveColor(value, vars);
  return over({ ...resolveColor(mix[1] ?? '', vars), a: Number(mix[2]) / 100 }, resolveColor(mix[3] ?? '', vars));
};

const ratioOn = (ink: string, ground: string, scheme: 'light' | 'dark'): number => {
  const vars = varsOf(scheme);
  const glass = { ...resolveColor(`var(${ground === CARD ? SURFACE : CARD})`, vars), a: loadGlassDensities().glass / 100 };
  const disc = over(glass, resolveColor(`var(${ground})`, vars));
  return wcagContrastRatio(over(paint(ink, vars), disc), disc);
};

describe('l’encre du glyphe se lit sur son disque', () => {
  const circles = ['BLOOD', 'CLOSE', 'FRIEND', 'ACQUAINTANCE', 'COMMUNITY', 'PUBLIC', undefined] as const;
  const painted: readonly Case[] = [...CASES, ...circles.map((circle) => ({ name: `la fiche d’une personne, cercle ${circle ?? 'inconnu'}`, element: () => personCard(circle), glasses: 6, ground: SURFACE }))];
  for (const scheme of ['light', 'dark'] as const) {
    for (const { name, element, ground } of painted) {
      test(`${name}, en ${scheme === 'light' ? 'clair' : 'sombre'}`, async () => {
        await show(element());
        const inks = [...new Set([...document.querySelectorAll<HTMLElement>('.kit-btn.glass-tone')].map((disc) => disc.style.getPropertyValue('--kit-btn-ink')))];
        expect(inks.filter((ink) => ratioOn(ink, ground, scheme) < floorOf(ink)).map((ink) => `${ink} ${ratioOn(ink, ground, scheme).toFixed(2)}`)).toEqual([]);
      });
    }
  }
});

/**
 * LA BULLE QUI ROUVRE LA SAISIE (#19340) — sur l'iPhone, un verre neutre du thème à l'encre primaire
 * (`CommentComposerFoldModifier.unfoldButton`). Le fond d'une conversation est uni, dégradé ou photographique : son
 * glyphe se lit donc sur TOUTE couleur, pas sur les seules couleurs du thème.
 */
describe('la bulle qui rouvre la saisie se lit sur tout fond de conversation', () => {
  const LEVELS = [0, 64, 128, 191, 255] as const;
  const wallpapers: readonly RGBA[] = LEVELS.flatMap((r) => LEVELS.flatMap((g) => LEVELS.map((b) => ({ r, g, b, a: 1 }))));
  const folded = { isFolded: () => true, remember: noop };

  for (const scheme of ['light', 'dark'] as const) {
    test(`en ${scheme === 'light' ? 'clair' : 'sombre'}`, async () => {
      await show(<ThreadComposerFold spec={{ conversationId: 'c-1', memory: folded }}>{null}</ThreadComposerFold>);
      const bubble = document.querySelector<HTMLElement>('[data-composer-unfold]');
      expect([bubble?.getAttribute('data-glass-tone'), bubble?.getAttribute('data-glass-tint'), bubble?.style.getPropertyValue('--kit-btn-ink')]).toEqual(['theme', 'card', 'var(--color-ios-ink)']);
      const vars = varsOf(scheme);
      const glass = { ...resolveColor(`var(${CARD})`, vars), a: loadGlassDensities().glass / 100 };
      const ratios = wallpapers.map((wallpaper) => {
        const disc = over(glass, wallpaper);
        return wcagContrastRatio(over(paint(bubble?.style.getPropertyValue('--kit-btn-ink') ?? '', vars), disc), disc);
      });
      expect(Math.min(...ratios)).toBeGreaterThanOrEqual(MIN_RATIO['non-text']);
    });
  }
});

const GUARDED = new Set(['MeeshyLabeledAction', 'MeeshyGlassButton']);
/** Un hôte qui pose le ton pour tout ce qu'il contient. */
const TONED_HOSTS = new Set(['MeeshyGlassScope', 'FriendGlass']);
/** Le verre sombre y est voulu : le bouton couvre un média ou un appel. */
const ON_MEDIA = new Set([
  'components/call-incoming-banner.tsx',
  'components/composer-tray.tsx',
  'components/viewer-audio-page.tsx',
]);

type Toneless = { readonly file: string; readonly line: number };

const toneless = (path: string): readonly Toneless[] => {
  const file = relative(SRC, path);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node): readonly Toneless[] => {
    if (ts.isJsxElement(node) && TONED_HOSTS.has(node.openingElement.tagName.getText(source))) return [];
    const below: Toneless[] = [];
    ts.forEachChild(node, (child) => void below.push(...visit(child)));
    if (!ts.isJsxSelfClosingElement(node) && !ts.isJsxOpeningElement(node)) return below;
    if (!GUARDED.has(node.tagName.getText(source))) return below;
    const declares = node.attributes.properties.some((property) => ts.isJsxAttribute(property) && property.name.getText(source) === 'tone');
    return declares ? below : [...below, { file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 }];
  };
  return visit(source);
};

describe('l’inventaire des sources', () => {
  const files = ts.sys
    .readDirectory(SRC, ['.tsx'], undefined, ['**/*'])
    .filter((file) => !file.includes('/components/kit/') && !file.endsWith('.test.tsx'))
    .filter((file) => /<Meeshy(?:LabeledAction|GlassButton)\b/u.test(readFileSync(file, 'utf8')));
  const found = files.flatMap(toneless);

  test('aucun bouton de verre n’oublie son ton, hors de ce qui couvre un média', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(found.filter(({ file }) => !ON_MEDIA.has(file)).map(({ file, line }) => `${file}:${line}`)).toEqual([]);
  });

  test('aucune exception morte', () => {
    expect([...ON_MEDIA].filter((exempt) => !found.some(({ file }) => file === exempt))).toEqual([]);
  });
});
