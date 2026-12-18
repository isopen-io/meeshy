/**
 * LE SITEMAP DE meeshy.me, COMPOSÉ AU BUILD (#12960).
 *
 * Il était écrit à la main dans `public/sitemap.xml` et avait dérivé en silence :
 * `faq`, `help` et `child-safety` y manquaient alors que nginx les servait. Il se
 * compose désormais depuis les DEUX listes uniques que le prérendu suit déjà —
 * `INSTITUTIONAL_ROUTES` et `LANDING_LANGUAGES` — et `prerender-landing.tsx`
 * l'écrit dans le dist, où le `location /` de nginx le sert par `$uri`. Une page
 * ajoutée à l'une de ces listes entre au sitemap sans qu'on y pense.
 *
 * Les contenus dynamiques (publications, profils) n'y entrent pas : ils vivent
 * sur la passerelle et leur liste n'existe pas au build.
 *
 * Pas de `lastmod` : une date posée par le build ne dit pas quand la page a
 * changé, et une date fausse est pire qu'aucune pour un moteur.
 */
import { LANDING_LANGUAGES, ROOT_LANDING_LANGUAGE, landingPath } from '../../src/landing/landing-languages';
import { INSTITUTIONAL_ROUTES } from './institutional-routes.mjs';

type ChangeFrequency = 'daily' | 'monthly' | 'yearly';
type Cadence = { readonly changefreq: ChangeFrequency; readonly priority: string };

const LANDING_CADENCE: Cadence = { changefreq: 'daily', priority: '1.0' };
const DEFAULT_INSTITUTIONAL_CADENCE: Cadence = { changefreq: 'monthly', priority: '0.5' };
const INSTITUTIONAL_CADENCE: Readonly<Record<string, Cadence>> = {
  about: { changefreq: 'monthly', priority: '0.8' },
  faq: { changefreq: 'monthly', priority: '0.7' },
  help: { changefreq: 'monthly', priority: '0.7' },
  partners: { changefreq: 'monthly', priority: '0.6' },
  contact: { changefreq: 'yearly', priority: '0.5' },
  'child-safety': { changefreq: 'yearly', priority: '0.4' },
  minors: { changefreq: 'yearly', priority: '0.4' },
  privacy: { changefreq: 'yearly', priority: '0.3' },
  terms: { changefreq: 'yearly', priority: '0.3' },
};

const urlEntry = (loc: string, cadence: Cadence, alternates: readonly string[] = []): string =>
  ['<url>', `<loc>${loc}</loc>`, ...alternates, `<changefreq>${cadence.changefreq}</changefreq>`, `<priority>${cadence.priority}</priority>`, '</url>'].join('\n');

export function sitemapXml(origin: string): string {
  const alternates = [
    ...LANDING_LANGUAGES.map(
      (language) => `<xhtml:link rel="alternate" hreflang="${language}" href="${origin}${landingPath(language)}"/>`,
    ),
    `<xhtml:link rel="alternate" hreflang="x-default" href="${origin}${landingPath(ROOT_LANDING_LANGUAGE)}"/>`,
  ];
  const landings = LANDING_LANGUAGES.map((language) => urlEntry(`${origin}${landingPath(language)}`, LANDING_CADENCE, alternates));
  const institutional = INSTITUTIONAL_ROUTES.map((route) =>
    urlEntry(`${origin}/${route}`, INSTITUTIONAL_CADENCE[route] ?? DEFAULT_INSTITUTIONAL_CADENCE),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...landings,
    ...institutional,
    '</urlset>',
    '',
  ].join('\n');
}
