import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

import { LANDING_LANGUAGES, landingPath } from '../../src/landing/landing-languages';
import { INSTITUTIONAL_ROUTES } from './institutional-routes.mjs';
import { sitemapXml } from './sitemap';

const ORIGIN = 'https://meeshy.me';
const xml = sitemapXml(ORIGIN);
const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1] ?? '');
const locs = entries.map((entry) => /<loc>([^<]+)<\/loc>/.exec(entry)?.[1]);

describe('sitemap.xml généré au build (#12960)', () => {
  test('chaque page institutionnelle y figure, sous son adresse canonique sans barre finale', () => {
    for (const route of INSTITUTIONAL_ROUTES) expect(locs).toContain(`${ORIGIN}/${route}`);
  });

  test('faq, help et child-safety, oubliées par la copie manuelle, y sont', () => {
    for (const route of ['faq', 'help', 'child-safety']) expect(locs).toContain(`${ORIGIN}/${route}`);
  });

  test('chaque landing y figure avec ses alternates hreflang et x-default', () => {
    for (const language of LANDING_LANGUAGES) {
      const entry = entries.find((e) => e.includes(`<loc>${ORIGIN}${landingPath(language)}</loc>`));
      expect(entry).toBeDefined();
      for (const code of LANDING_LANGUAGES) {
        expect(entry).toContain(`<xhtml:link rel="alternate" hreflang="${code}" href="${ORIGIN}${landingPath(code)}"/>`);
      }
      expect(entry).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/"/>`);
    }
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
  });

  test('rien d’autre : ni contenu dynamique, ni doublon', () => {
    expect(locs).toHaveLength(LANDING_LANGUAGES.length + INSTITUTIONAL_ROUTES.length);
    expect(new Set(locs).size).toBe(locs.length);
    expect(xml).not.toMatch(/\/(?:p|s|u|users|posts|reels|stories|chats)\//);
  });

  test('un document XML bien formé, origine relayée telle quelle', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')).toBe(true);
    expect(xml.trimEnd().endsWith('</urlset>')).toBe(true);
    expect(sitemapXml('https://staging.meeshy.me')).toContain('<loc>https://staging.meeshy.me/about</loc>');
  });

  test('aucune copie manuelle dans public/ : elle écraserait ou doublerait celle du build', () => {
    expect(existsSync(new URL('../../public/sitemap.xml', import.meta.url))).toBe(false);
  });

  test('le prérendu de la landing écrit le sitemap dans le dist, là où nginx sert $uri', () => {
    const prerender = readFileSync(new URL('../prerender-landing.tsx', import.meta.url), 'utf8');
    expect(prerender).toMatch(/writeFileSync\(join\(DIST, 'sitemap\.xml'\), sitemapXml\(ORIGIN\)\)/);
    const nginx = readFileSync(new URL('../../nginx.conf', import.meta.url), 'utf8');
    expect(nginx).toMatch(/location \/ \{\s*try_files \$uri /);
  });
});
