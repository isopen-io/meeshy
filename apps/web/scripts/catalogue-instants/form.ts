/**
 * UNE HEURE ÉCRITE DANS UNE FORME (#23607) — « Dix-neuf / heures / moins le
 * quart », « Il est 16 / h30! » : ni le titre ni le choix des lignes ne les
 * retrouvent, parce que l'heure n'y est pas écrite en chiffres nus. Le titre
 * en donne l'heure (« Heure · mots · 18:45 ») ; ses morceaux, en chiffres et
 * en toutes lettres (`catalogueInstantTimeTokens`), se cherchent dans chaque
 * ligne, et chaque morceau trouvé devient un jeton du gabarit de la ligne.
 *
 * Le dessin n'est une forme que si ses lignes disent ENSEMBLE l'heure et les
 * minutes, et si chaque gabarit, rejoué avec l'heure du titre, réécrit
 * exactement la ligne lue : les chiffres d'un cadran n'en sont pas une.
 */
import {
  catalogueInstantClockTime,
  catalogueInstantTimeTokens,
  type CatalogueInstantForm,
} from '@meeshy/shared/types/sticker-catalogue-instants';

export type FormLine = { readonly key: string; readonly text: string };
export type FormChoice = { readonly key: string; readonly form: CatalogueInstantForm };

const HOUR = ['heure', 'hh', 'h'] as const;
const MINUTE = ['minutes', 'mm'] as const;
/** Les mots d'abord, du plus long au plus court ; puis les chiffres, les deux chiffres avant un seul. Un chiffre se colle à une lettre (« h30 »), un mot non. */
const ORDER = ['minutes', 'heure', 'heures', 'hh', 'mm', 'h'] as const;
const CAPITAL: Readonly<Record<string, string>> = { heure: 'Heure', minutes: 'Minutes' };

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const squeezed = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const same = (a: string, b: string): boolean => squeezed(a).toLocaleLowerCase('fr') === squeezed(b).toLocaleLowerCase('fr');

const TIME_IN_TITLE = /(\d{1,2}[:h]\d{2})(?!.*\d{1,2}[:h]\d{2})/u;

function templateOf(text: string, tokens: Readonly<Record<string, string>>): { readonly template: string; readonly names: readonly string[] } {
  return ORDER.reduce(
    (built, name) => {
      const value = tokens[name] ?? '';
      if (value === '') return built;
      const edge = /\d/u.test(value) ? '\\d{}' : '\\p{L}\\d{}';
      const pattern = new RegExp(`(?<![${edge}])${escaped(value)}(?![${edge}])`, 'iu');
      const found = pattern.exec(built.template);
      if (found === null) return built;
      const digits = name === 'hh' && tokens.h === tokens.hh ? 'h' : name;
      const first = found[0][0] ?? '';
      const named = CAPITAL[digits] !== undefined && first !== first.toLocaleLowerCase('fr') ? (CAPITAL[digits] as string) : digits;
      return { template: built.template.replace(pattern, `{${named}}`), names: [...built.names, digits] };
    },
    { template: text, names: [] as readonly string[] },
  );
}

/**
 * « Minuit » n'a pas de mot « heures » à côté de lui ; « Dix-neuf » en a
 * besoin. Une heure en lettres dessinée sans ce mot le reçoit donc à sa
 * suite : il s'efface à midi et à minuit, et s'écrit partout ailleurs.
 */
const withHeures = <T extends { readonly template: string; readonly names: readonly string[] }>(shape: T): T =>
  shape.names.includes('heure') ? { ...shape, template: shape.template.replace(/\{(Heure|heure)\}/u, '{$1} {heures}'), names: [...shape.names, 'heures'] } : shape;

/** Les lignes d'un dessin d'heure qui écrivent l'heure de son titre dans une forme ; vide sinon. */
export function formsOf(title: string, lines: readonly FormLine[]): readonly FormChoice[] {
  const written = TIME_IN_TITLE.exec(title)?.[1];
  const time = written === undefined ? null : catalogueInstantClockTime(written);
  if (written === undefined || time === null) return [];
  const value = `${String(time.hours).padStart(2, '0')}:${String(time.minutes).padStart(2, '0')}`;
  const tokens = catalogueInstantTimeTokens(time);
  const found = lines.map((line) => ({ line, ...templateOf(line.text, tokens) })).filter((shape) => shape.names.length > 0);
  const shaped = found.some((shape) => shape.names.includes('heures')) ? found : found.map(withHeures);
  const names = shaped.flatMap((shape) => shape.names);
  const says = (wanted: readonly string[]): boolean => wanted.some((name) => names.includes(name));
  const replays = shaped.every((shape) =>
    same(shape.template.replace(/\{(\w+)\}/gu, (whole, name: string) => tokens[name] ?? whole), shape.line.text),
  );
  if (!says(HOUR) || !says(MINUTE) || !replays) return [];
  return shaped.map((shape) => ({ key: shape.line.key, form: { template: shape.template, value } }));
}
