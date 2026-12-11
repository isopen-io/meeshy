/**
 * L'ASSEMBLAGE DES SEPT EXPORTS iOS (#23144, lot C3) — `StickerTemplateExportTests`
 * écrit un `index.<langue>.json` par exécution ; ce module les réunit en
 * l'`index.json` que lit le tournage (`export-index.ts`).
 *
 *   - sept EMPREINTES de rendu égales disent un dessin sans texte : une seule
 *     variante, « * », tirée du PDF français ;
 *   - sinon le gabarit porte une légende : une variante par langue ;
 *   - les zones sont celles de l'export français ; un gabarit à zones dont la
 *     page ou les zones changent d'une langue à l'autre est un PROBLÈME, comme
 *     un texte égaré (une valeur peinte dans un autre texte), un emplacement
 *     que le dessin consomme sans le rendre en texte (les aiguilles d'une
 *     horloge : sa valeur perturbée change le dessin) ou un mot d'une valeur
 *     témoin encore lisible dans le PDF. Un problème se dit dans l'index ; il ne s'efface jamais.
 *
 * Usage : `bun scripts/sticker-gabarits-assemble.ts <dossier de l'export>`.
 */
import { z } from 'zod';

import { GABARIT_ANY_LANGUAGE, GABARIT_LANGUAGES, gabaritZoneSchema, type ExportedGabarit } from './export-index';

const number = z.number().check(z.refine(Number.isFinite));

const languageSchema = z.strictObject({
  schema: z.literal(1),
  lang: z.enum(GABARIT_LANGUAGES),
  templates: z.array(
    z.strictObject({
      id: z.string(),
      family: z.string(),
      emoji: z.string(),
      page: z.strictObject({ width: number, height: number }),
      pdf: z.string(),
      png: z.string(),
      fingerprint: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
      zones: z.array(gabaritZoneSchema),
      strays: z.array(z.string()),
      unzonedSlots: z.array(z.string()),
      bakedTexts: z.array(z.string()),
    }),
  ),
});

export type LanguageExport = z.infer<typeof languageSchema>;
type Template = LanguageExport['templates'][number];

export const parseLanguageExport = (input: unknown): LanguageExport => languageSchema.parse(input);

const sameJson = (values: readonly unknown[]): boolean => new Set(values.map((value) => JSON.stringify(value))).size <= 1;

function problemsOf(versions: readonly Template[]): readonly string[] {
  const [first] = versions;
  if (first === undefined) return [];
  const strays = [...new Set(versions.flatMap((version) => version.strays))].map((text) => `texte égaré « ${text} » : une valeur d'emplacement peinte dans un autre texte`);
  const unzoned = first.unzonedSlots.map((slot) => `emplacement dessiné sans zone : ${slot}`);
  const baked = [...new Set(versions.flatMap((version) => version.bakedTexts))].map((word) => `valeur témoin gravée dans le PDF : « ${word} »`);
  const zoned = first.zones.length > 0;
  const moving = zoned && !(sameJson(versions.map((v) => v.page)) && sameJson(versions.map((v) => v.zones))) ? ['page ou zones différentes selon la langue'] : [];
  return [...strays, ...unzoned, ...baked, ...moving];
}

/** Les sept exports réunis ; un export manquant, une langue en double ou des gabarits différents arrêtent tout. */
export function assembleGabaritExport(exports: readonly LanguageExport[]): { readonly schema: 1; readonly gabarits: readonly ExportedGabarit[] } {
  const byLanguage = new Map(exports.map((entry) => [entry.lang, entry]));
  const missing = GABARIT_LANGUAGES.filter((lang) => !byLanguage.has(lang));
  if (missing.length > 0 || exports.length !== GABARIT_LANGUAGES.length) throw new Error(`exports attendus : une fois chacune des sept langues ; manquent ${missing.join(', ') || 'aucune (doublon)'}`);
  const exportOf = (lang: (typeof GABARIT_LANGUAGES)[number]): LanguageExport => {
    const found = byLanguage.get(lang);
    if (found === undefined) throw new Error(`export ${lang} absent`);
    return found;
  };
  const french = exportOf('fr');
  const ids = french.templates.map((template) => template.id);
  GABARIT_LANGUAGES.forEach((lang) => {
    const theirs = exportOf(lang).templates.map((template) => template.id);
    if (JSON.stringify([...theirs].sort()) !== JSON.stringify([...ids].sort())) throw new Error(`l'export ${lang} ne porte pas les mêmes gabarits que l'export fr`);
  });
  const versionOf = (lang: (typeof GABARIT_LANGUAGES)[number], id: string): Template => {
    const found = exportOf(lang).templates.find((t) => t.id === id);
    if (found === undefined) throw new Error(`${id} absent de l'export ${lang}`);
    return found;
  };
  const gabarits = french.templates.map((template): ExportedGabarit => {
    const versions = GABARIT_LANGUAGES.map((lang) => versionOf(lang, template.id));
    const plain = sameJson(versions.map((version) => version.fingerprint));
    const variants = plain ? { [GABARIT_ANY_LANGUAGE]: template.pdf } : Object.fromEntries(GABARIT_LANGUAGES.map((lang) => [lang, versionOf(lang, template.id).pdf]));
    const problems = problemsOf(versions);
    return {
      id: template.id,
      family: template.family,
      emoji: template.emoji,
      page: template.page,
      variants,
      zones: template.zones,
      ...(problems.length === 0 ? {} : { problems: [...problems] }),
    };
  });
  return { schema: 1, gabarits };
}
