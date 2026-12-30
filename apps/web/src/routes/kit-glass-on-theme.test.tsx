import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import ts from 'typescript';

import { MapSelfCard } from '@/components/map-self-card';
import { UnifiedMapPersonCard, type PersonCardModel } from '@/components/unified-map-person-card';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { loadGlassDensities, loadIosSchemes, resolveColor, wcagContrastRatio, type RGBA } from '../../scripts/lib/glass-contrast.mjs';
import { LinksCodeSheet } from './links-code-sheet';
import { LinksProfileTicket } from './links-profile-ticket';
import { ProfileCallButtons } from './user-profile-call';

/**
 * LE VERRE POSÉ SUR UNE PAGE SUIT LE THÈME (#19340) — sans ton, le kit prend le verre `deep`, fait pour couvrir une
 * photo : sur une page claire il se peint en gris sombre. Prouvé sur les écrans rendus, puis par l'inventaire des
 * sources : une action libellée DÉCLARE son ton, quel qu'il soit.
 */
const { mount } = kitMount();
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const noop = () => undefined;
const AA = 4.5;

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
  overflow: [],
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

type Case = { readonly name: string; readonly element: () => ReactElement; readonly glasses: number; readonly ground: string };

const CASES: readonly Case[] = [
  { name: 'le billet de « Mes liens »', element: () => <LinksProfileTicket language="fr" username="aissa" onCopy={noop} onOpenCode={noop} onSend={noop} />, glasses: 3, ground: '--ios-surface-card' },
  { name: 'la feuille du QR', element: () => <LinksCodeSheet language="fr" url="https://meeshy.me/@aissa" visitsToday={57} onClose={noop} />, glasses: 1, ground: '--ios-surface' },
  { name: 'les appels d’une fiche', element: () => <ProfileCallButtons language="fr" name="Amina" pending={null} online onCall={noop} />, glasses: 2, ground: '--ios-surface' },
  { name: 'ma fiche sans partage', element: () => selfCard(false), glasses: 2, ground: '--ios-surface' },
  { name: 'ma fiche qui partage', element: () => selfCard(true), glasses: 2, ground: '--ios-surface' },
  { name: 'la fiche d’une personne', element: () => personCard('CLOSE'), glasses: 6, ground: '--ios-surface' },
];

const glassesOf = (host: ParentNode): readonly HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-kit-action] .glass-tone, [data-kit-code-card] .glass-tone')];

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadCirclesCatalog('fr')]);
});

describe('le verre d’une page suit le thème', () => {
  for (const { name, element, glasses } of CASES) {
    test(name, () => {
      mount(element());
      expect(glassesOf(document).map((glass) => glass.getAttribute('data-glass-tone'))).toEqual(Array.from({ length: glasses }, () => 'theme'));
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
  const glass = { ...resolveColor('var(--ios-surface)', vars), a: loadGlassDensities().glass / 100 };
  const disc = over(glass, resolveColor(`var(${ground})`, vars));
  return wcagContrastRatio(over(paint(ink, vars), disc), disc);
};

describe('l’encre du glyphe se lit sur son disque', () => {
  const circles = ['BLOOD', 'CLOSE', 'FRIEND', 'ACQUAINTANCE', 'COMMUNITY', 'PUBLIC', undefined] as const;
  const painted: readonly Case[] = [...CASES, ...circles.map((circle) => ({ name: `la fiche d’une personne, cercle ${circle ?? 'inconnu'}`, element: () => personCard(circle), glasses: 6, ground: '--ios-surface' }))];
  for (const scheme of ['light', 'dark'] as const) {
    for (const { name, element, ground } of painted) {
      test(`${name}, en ${scheme === 'light' ? 'clair' : 'sombre'}`, () => {
        mount(element());
        const inks = [...new Set([...document.querySelectorAll<HTMLElement>('[data-kit-action] .kit-btn')].map((disc) => disc.style.getPropertyValue('--kit-btn-ink')))];
        expect(inks.filter((ink) => ratioOn(ink, ground, scheme) < AA).map((ink) => `${ink} ${ratioOn(ink, ground, scheme).toFixed(2)}`)).toEqual([]);
      });
    }
  }
});

const toneless = (file: string): readonly string[] => {
  const text = readFileSync(file, 'utf8');
  if (!text.includes('<MeeshyLabeledAction')) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'MeeshyLabeledAction') {
      const declares = node.attributes.properties.some((property) => ts.isJsxAttribute(property) && property.name.getText(source) === 'tone');
      if (!declares) found.push(`${relative(SRC, file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

test('aucune action libellée n’oublie son ton', () => {
  const files = ts.sys.readDirectory(SRC, ['.tsx'], undefined, ['**/*']).filter((file) => !file.includes('/components/kit/') && !file.endsWith('.test.tsx'));
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap(toneless)).toEqual([]);
});
