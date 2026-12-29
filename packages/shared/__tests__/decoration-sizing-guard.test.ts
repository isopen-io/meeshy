/**
 * Garde des tailles mesurées (#22214, lot L02) : chaque décoration du catalogue
 * embarqué déclare sa taille mesurée, et la garde refuse un contrat qui l'ignore
 * ou qui ment.
 *
 * La garde lit les trois JSON bruts, sans passer par les schémas : ceux-ci
 * n'admettent `sizing` qu'avec L01 (#22213), et un client plus ancien doit
 * l'ignorer. Le repli de `deriveRingSizing` (L01) est donc reflété ici en
 * valeurs — portée `decor.reach ?? 1`, `bareMinDisc` 20, `motionMinDisc` 32 —
 * pour que la garde échoue sur l'absence de comportement, jamais sur un import.
 *
 * Mesure versionnée : `design/appearance/sizing-measurements.csv`, rejouable
 * depuis l'outil de mesure. Première ligne : `# mesuré le AAAA-MM-JJ sur <sha>`.
 * En-tête : `kind,key,reach,bareMinDisc,motionMinDisc,minHeight,overflow`.
 * Les contours portent les quatre valeurs ; cadres et bannières, `minHeight`
 * (et un `overflow` seulement s'il en est mesuré un). La comparaison d'un
 * débordement déclaré à sa mesure arrondit la mesure au 0,005 supérieur ;
 * le plafond de tout débordement déclaré est 0,393.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAppearanceDesign } from '../types/appearance-design';
import { parseAvatarRingDesign } from '../types/avatar-ring-design';
import { parseBannerFrameDesign } from '../types/banner-frame-design';

const DIR = join(__dirname, '../design/appearance');
const MEASUREMENTS_FILE = join(DIR, 'sizing-measurements.csv');

type CatalogKind = 'ring' | 'banner-frame' | 'banner';
type RawArticle = Readonly<Record<string, unknown>>;

/** Le plafond d'un débordement déclaré (loi § 6, #22214). */
const OVERFLOW_CEILING = 0.393;
/** Le repli prudent de `deriveRingSizing` (L01) : seuils des cas de la loi. */
const DERIVED_BARE_MIN_DISC = 20;
const DERIVED_MOTION_MIN_DISC = 32;
/** Les huit contours dont l'ornement sort de son viewBox : fixe et animé. */
const FREE_OVERFLOW_KEYS = ['arabe', 'arabe-anime', 'grec', 'grec-anime', 'rituel', 'rituel-anime', 'celte', 'celte-anime'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const keyOf = (article: RawArticle): string => (typeof article.key === 'string' ? article.key : '<sans-clé>');
const numberField = (record: Record<string, unknown>, field: string): number | undefined => {
  const value = record[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};
/** Le plus petit multiple de 0,005 supérieur ou égal à `value`. */
const ceilTo005 = (value: number): number => Math.ceil((value - 1e-9) * 200) / 200;

const articlesOf = (file: string, field: 'rings' | 'frames' | 'designs'): readonly RawArticle[] => {
  const parsed = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as { readonly packs: readonly Readonly<Record<string, unknown>>[] };
  return parsed.packs.flatMap((pack) => ((pack[field] as unknown[] | undefined) ?? []).filter(isRecord));
};

const rings = articlesOf('avatar-rings/rings.json', 'rings');
const frames = articlesOf('banner-frames/frames.json', 'frames');
const banners = articlesOf('banners/designs.json', 'designs');
const catalogue: readonly { readonly kind: CatalogKind; readonly article: RawArticle }[] = [
  ...rings.map((article) => ({ kind: 'ring' as const, article })),
  ...frames.map((article) => ({ kind: 'banner-frame' as const, article })),
  ...banners.map((article) => ({ kind: 'banner' as const, article })),
];

const overflowIssues = (label: string, overflow: number | undefined): string[] => {
  if (overflow === undefined) return [`${label}: overflow absent ou non numérique`];
  if (overflow < 0 || overflow > OVERFLOW_CEILING) return [`${label}: overflow ${overflow} hors [0, ${OVERFLOW_CEILING}]`];
  return [];
};

/** Les défauts de forme d'un `sizing` déclaré, pour un article du catalogue. */
const sizingIssues = (article: RawArticle, kind: CatalogKind): string[] => {
  const label = `${kind}:${keyOf(article)}`;
  const sizing = article.sizing;
  if (!isRecord(sizing)) return [`${label}: sizing absent`];
  if (kind === 'ring') {
    const reach = numberField(sizing, 'reach');
    const bareMinDisc = numberField(sizing, 'bareMinDisc');
    const motionMinDisc = numberField(sizing, 'motionMinDisc');
    const issues = [
      ...(reach === undefined || reach < 1 || reach > 1.5 ? [`${label}: reach ${String(reach)} hors [1, 1,5]`] : []),
      ...(bareMinDisc === undefined || bareMinDisc <= 0 ? [`${label}: bareMinDisc ${String(bareMinDisc)} non positif`] : []),
      ...(motionMinDisc === undefined || motionMinDisc <= 0 ? [`${label}: motionMinDisc ${String(motionMinDisc)} non positif`] : []),
      ...(bareMinDisc !== undefined && motionMinDisc !== undefined && motionMinDisc < bareMinDisc ? [`${label}: motionMinDisc sous bareMinDisc`] : []),
      ...overflowIssues(label, numberField(sizing, 'overflow')),
    ];
    return issues;
  }
  const minHeight = numberField(sizing, 'minHeight');
  return [
    ...(minHeight === undefined || minHeight <= 0 ? [`${label}: minHeight ${String(minHeight)} non positif`] : []),
    ...('overflow' in sizing ? overflowIssues(label, numberField(sizing, 'overflow')) : []),
  ];
};

/** Un contour déclaré sous le repli de `deriveRingSizing` ment sur sa taille. */
const derivedIssues = (article: RawArticle): string[] => {
  const label = `ring:${keyOf(article)}`;
  if (!isRecord(article.sizing)) return [`${label}: sizing absent`];
  const derivedReach = isRecord(article.decor) ? (numberField(article.decor, 'reach') ?? 1) : 1;
  const reach = numberField(article.sizing, 'reach');
  const bareMinDisc = numberField(article.sizing, 'bareMinDisc');
  const motionMinDisc = numberField(article.sizing, 'motionMinDisc');
  return [
    ...(reach === undefined || reach < derivedReach - 1e-9 ? [`${label}: reach déclaré ${String(reach)} sous le dérivé ${derivedReach}`] : []),
    ...(bareMinDisc === undefined || bareMinDisc < DERIVED_BARE_MIN_DISC ? [`${label}: bareMinDisc déclaré ${String(bareMinDisc)} sous le dérivé ${DERIVED_BARE_MIN_DISC}`] : []),
    ...(motionMinDisc === undefined || motionMinDisc < DERIVED_MOTION_MIN_DISC ? [`${label}: motionMinDisc déclaré ${String(motionMinDisc)} sous le dérivé ${DERIVED_MOTION_MIN_DISC}`] : []),
  ];
};

type MeasurementRow = {
  readonly kind: string;
  readonly key: string;
  readonly reach?: number;
  readonly bareMinDisc?: number;
  readonly motionMinDisc?: number;
  readonly minHeight?: number;
  readonly overflow?: number;
  readonly malformed: boolean;
};

const MEASURED_FIELDS = ['reach', 'bareMinDisc', 'motionMinDisc', 'minHeight', 'overflow'] as const;

const parseMeasurementRow = (line: string): MeasurementRow => {
  const cells = line.split(',');
  const numberCell = (index: number): number | undefined => {
    const raw = cells[index]?.trim() ?? '';
    return raw === '' ? undefined : Number(raw);
  };
  const values = Object.fromEntries(MEASURED_FIELDS.map((field, offset) => [field, numberCell(2 + offset)])) as Record<(typeof MEASURED_FIELDS)[number], number | undefined>;
  const malformed = cells.length !== 7 || MEASURED_FIELDS.some((field) => values[field] !== undefined && !Number.isFinite(values[field]));
  return { kind: cells[0]?.trim() ?? '', key: cells[1]?.trim() ?? '', ...values, malformed };
};

const readMeasurements = (): { readonly provenance: string; readonly header: string; readonly rows: readonly MeasurementRow[] } | null => {
  if (!existsSync(MEASUREMENTS_FILE)) return null;
  const lines = readFileSync(MEASUREMENTS_FILE, 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '');
  return { provenance: lines[0] ?? '', header: lines[1] ?? '', rows: lines.slice(2).map(parseMeasurementRow) };
};

const rowIssues = (row: MeasurementRow): string[] => {
  const label = `${row.kind}:${row.key}`;
  if (row.malformed || row.kind === '' || row.key === '') return [`${label}: ligne de mesure illisible`];
  const required: readonly (typeof MEASURED_FIELDS)[number][] =
    row.kind === 'ring' ? ['reach', 'bareMinDisc', 'motionMinDisc', 'overflow'] : row.kind === 'banner-frame' || row.kind === 'banner' ? ['minHeight'] : [];
  if (required.length === 0) return [`${label}: kind inconnu`];
  const issues = required.flatMap((field) => (row[field] === undefined ? [`${label}: mesure ${field} absente`] : []));
  if (row.reach !== undefined && (row.reach < 1 || row.reach > 1.5)) issues.push(`${label}: mesure reach ${row.reach} hors [1, 1,5]`);
  if (row.overflow !== undefined && (row.overflow < 0 || row.overflow > OVERFLOW_CEILING)) issues.push(`${label}: mesure overflow ${row.overflow} hors [0, ${OVERFLOW_CEILING}]`);
  if (row.minHeight !== undefined && row.minHeight <= 0) issues.push(`${label}: mesure minHeight ${row.minHeight} non positif`);
  if (row.bareMinDisc !== undefined && row.bareMinDisc <= 0) issues.push(`${label}: mesure bareMinDisc ${row.bareMinDisc} non positif`);
  if (row.motionMinDisc !== undefined && row.motionMinDisc <= 0) issues.push(`${label}: mesure motionMinDisc ${row.motionMinDisc} non positif`);
  return issues;
};

/** Un `sizing` déclaré sous la mesure (débordement arrondi au 0,005 supérieur) ment. */
const declaredAgainstRowIssues = (article: RawArticle, kind: CatalogKind, row: MeasurementRow): string[] => {
  const label = `${kind}:${keyOf(article)}`;
  if (row.kind !== kind || row.key !== keyOf(article)) return [`${label}: ligne de mesure ${row.kind}:${row.key} ne correspond pas`];
  if (!isRecord(article.sizing)) return [`${label}: sizing absent`];
  return MEASURED_FIELDS.flatMap((field) => {
    const measured = row[field];
    if (measured === undefined) return [];
    const declared = numberField(article.sizing, field);
    const floor = field === 'overflow' ? ceilTo005(measured) : measured;
    return declared === undefined || declared < floor - 1e-9 ? [`${label}: ${field} déclaré ${String(declared)} sous la mesure ${measured} (plancher ${floor})`] : [];
  });
};

const drawingOf = (parsed: unknown): string => {
  if (!isRecord(parsed)) return '';
  const drawing = { ...parsed };
  delete drawing.sizing;
  return JSON.stringify(drawing);
};

describe('la garde des tailles mesurées (#22214)', () => {
  it('compte les 194 articles embarqués : 91 contours, 80 cadres, 23 bannières', () => {
    expect(rings).toHaveLength(91);
    expect(frames).toHaveLength(80);
    expect(banners).toHaveLength(23);
    expect(catalogue).toHaveLength(194);
  });

  it('tout article embarqué porte un sizing', () => {
    const missing = catalogue.filter(({ article }) => !isRecord(article.sizing)).map(({ kind, article }) => `${kind}:${keyOf(article)}`);
    expect(missing).toEqual([]);
  });

  it('chaque sizing déclaré est de forme valide, borné comme le schéma', () => {
    const issues = catalogue.flatMap(({ kind, article }) => sizingIssues(article, kind));
    expect(issues).toEqual([]);
  });

  it('chaque contour déclaré est au moins égal au repli de deriveRingSizing', () => {
    const issues = rings.flatMap((article) => derivedIssues(article));
    expect(issues).toEqual([]);
  });

  it('les huit contours à ornement libre déclarent un débordement mesuré de 0,107 à 0,113', () => {
    const found = FREE_OVERFLOW_KEYS.map((key) => rings.find((article) => article.key === key));
    expect(found.every((article) => article !== undefined)).toBe(true);
    const issues = found.flatMap((article) => {
      if (article === undefined || !isRecord(article.sizing)) return [`ring:${keyOf(article ?? {})}: sizing absent`];
      const overflow = numberField(article.sizing, 'overflow');
      return overflow === undefined || overflow < 0.107 - 1e-9 || overflow > 0.113 + 1e-9 ? [`ring:${keyOf(article)}: overflow libre ${String(overflow)} hors [0,107, 0,113]`] : [];
    });
    expect(issues).toEqual([]);
  });

  it('aucun débordement déclaré ne dépasse le plafond 0,393', () => {
    const over = catalogue.flatMap(({ kind, article }) => {
      const overflow = isRecord(article.sizing) ? numberField(article.sizing, 'overflow') : undefined;
      return overflow !== undefined && overflow > OVERFLOW_CEILING ? [`${kind}:${keyOf(article)}: overflow ${overflow}`] : [];
    });
    expect(over).toEqual([]);
  });

  it('la mesure versionnée est datée et adressée par un sha', () => {
    const measurements = readMeasurements();
    expect(measurements).not.toBeNull();
    expect(measurements?.provenance).toMatch(/^# mesuré le \d{4}-\d{2}-\d{2} sur [0-9a-f]{7,40}$/);
    expect(measurements?.header).toBe('kind,key,reach,bareMinDisc,motionMinDisc,minHeight,overflow');
  });

  it('la mesure couvre exactement les 194 articles, une ligne chacun', () => {
    const measurements = readMeasurements();
    expect(measurements).not.toBeNull();
    const measured = (measurements?.rows ?? []).map((row) => `${row.kind}:${row.key}`);
    expect(new Set(measured).size).toBe(measured.length);
    expect([...measured].sort()).toEqual(catalogue.map(({ kind, article }) => `${kind}:${keyOf(article)}`).sort());
  });

  it('chaque ligne de mesure est complète et dans les bornes de la loi', () => {
    const measurements = readMeasurements();
    expect(measurements).not.toBeNull();
    expect((measurements?.rows ?? []).flatMap(rowIssues)).toEqual([]);
  });

  it('chaque sizing déclaré est au moins égal à sa mesure', () => {
    const measurements = readMeasurements();
    expect(measurements).not.toBeNull();
    const byKey = new Map((measurements?.rows ?? []).map((row) => [`${row.kind}:${row.key}`, row]));
    const issues = catalogue.flatMap(({ kind, article }) => {
      const row = byKey.get(`${kind}:${keyOf(article)}`);
      return row === undefined ? [`${kind}:${keyOf(article)}: aucune ligne de mesure`] : declaredAgainstRowIssues(article, kind, row);
    });
    expect(issues).toEqual([]);
  });

  it('les contrats lisent chaque contour, sizing ou non, au même dessin', () => {
    const issues = rings.flatMap((article) => {
      const { sizing: _ignored, ...without } = article;
      const withSizing = parseAvatarRingDesign(article);
      const withoutSizing = parseAvatarRingDesign(without);
      return withSizing === null || withoutSizing === null || drawingOf(withSizing) !== drawingOf(withoutSizing) ? [`ring:${keyOf(article)}: dessin altéré par sizing`] : [];
    });
    expect(issues).toEqual([]);
  });

  it('les contrats lisent chaque cadre de bannière, sizing ou non, au même dessin', () => {
    const issues = frames.flatMap((article) => {
      const { sizing: _ignored, ...without } = article;
      const withSizing = parseBannerFrameDesign(article);
      const withoutSizing = parseBannerFrameDesign(without);
      return withSizing === null || withoutSizing === null || drawingOf(withSizing) !== drawingOf(withoutSizing) ? [`banner-frame:${keyOf(article)}: dessin altéré par sizing`] : [];
    });
    expect(issues).toEqual([]);
  });

  it('les contrats lisent chaque bannière, sizing ou non, au même dessin', () => {
    const issues = banners.flatMap((article) => {
      const { sizing: _ignored, ...without } = article;
      const withSizing = parseAppearanceDesign(article, 'banner');
      const withoutSizing = parseAppearanceDesign(without, 'banner');
      return withSizing === null || withoutSizing === null || drawingOf(withSizing) !== drawingOf(withoutSizing) ? [`banner:${keyOf(article)}: dessin altéré par sizing`] : [];
    });
    expect(issues).toEqual([]);
  });

  it('témoin : un article cloné sans sizing fait échouer la garde', () => {
    const [first] = rings;
    const clone = structuredClone(first!) as Record<string, unknown>;
    delete clone.sizing;
    expect(sizingIssues(clone, 'ring')).not.toEqual([]);
    expect(derivedIssues(clone)).not.toEqual([]);
    const frameClone = structuredClone(frames[0]!) as Record<string, unknown>;
    delete frameClone.sizing;
    expect(sizingIssues(frameClone, 'banner-frame')).not.toEqual([]);
    const bannerClone = structuredClone(banners[0]!) as Record<string, unknown>;
    delete bannerClone.sizing;
    expect(sizingIssues(bannerClone, 'banner')).not.toEqual([]);
  });

  it('témoin : un contour à film de portée 1,4 déclaré à 1,2 fait échouer la garde, à 1,4 il passe', () => {
    const film = rings.find((article) => isRecord(article.decor) && numberField(article.decor, 'reach') === 1.4);
    expect(film).toBeDefined();
    const lowered = structuredClone(film!) as Record<string, unknown>;
    lowered.sizing = { reach: 1.2, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.1 };
    expect(derivedIssues(lowered)).not.toEqual([]);
    const exact = structuredClone(film!) as Record<string, unknown>;
    exact.sizing = { reach: 1.4, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.2 };
    expect(derivedIssues(exact)).toEqual([]);
    expect(sizingIssues(exact, 'ring')).toEqual([]);
  });

  it('bord : un débordement de 0,393 est admis, 0,394 est refusé', () => {
    const [first] = rings;
    const atCeiling = structuredClone(first!) as Record<string, unknown>;
    atCeiling.sizing = { reach: 1, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.393 };
    expect(sizingIssues(atCeiling, 'ring')).toEqual([]);
    const above = structuredClone(first!) as Record<string, unknown>;
    above.sizing = { reach: 1, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.394 };
    expect(sizingIssues(above, 'ring')).not.toEqual([]);
  });

  it('bord : un déclaré égal à la mesure arrondie passe, un cran en dessous échoue', () => {
    const [first] = rings;
    const row: MeasurementRow = { kind: 'ring', key: keyOf(first!), reach: 1, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.107, malformed: false };
    const exact = structuredClone(first!) as Record<string, unknown>;
    exact.sizing = { reach: 1, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.11 };
    expect(declaredAgainstRowIssues(exact, 'ring', row)).toEqual([]);
    const below = structuredClone(first!) as Record<string, unknown>;
    below.sizing = { reach: 1, bareMinDisc: 20, motionMinDisc: 32, overflow: 0.105 };
    expect(declaredAgainstRowIssues(below, 'ring', row)).not.toEqual([]);
    const belowDisc = structuredClone(first!) as Record<string, unknown>;
    belowDisc.sizing = { reach: 1, bareMinDisc: 19, motionMinDisc: 32, overflow: 0.11 };
    expect(declaredAgainstRowIssues(belowDisc, 'ring', row)).not.toEqual([]);
  });

  it('témoin : un minHeight nul ou négatif fait échouer la garde, cadre comme bannière', () => {
    const frameClone = structuredClone(frames[0]!) as Record<string, unknown>;
    frameClone.sizing = { minHeight: 0 };
    expect(sizingIssues(frameClone, 'banner-frame')).not.toEqual([]);
    const bannerClone = structuredClone(banners[0]!) as Record<string, unknown>;
    bannerClone.sizing = { minHeight: -1 };
    expect(sizingIssues(bannerClone, 'banner')).not.toEqual([]);
  });
});
