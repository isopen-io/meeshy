#!/usr/bin/env node
/**
 * VÉRIFIE QUE `dist/index.html` PORTE LE VRAI SCRIPT D'AMORÇAGE DU SCHÉMA, ET
 * PAS SON MARQUEUR.
 *
 * POURQUOI CE TÉMOIN EXISTE (#5588)
 *
 * `index.html` ne porte plus le texte du script bloquant clair/sombre, mais un
 * marqueur (`/*@INLINE_SCHEME_BOOTSTRAP@*​/`) que le greffon
 * `meeshy-inline-scheme-bootstrap` (vite.config.ts) remplace par
 * `INLINE_APP_SCHEME_BOOTSTRAP` (src/lib/inline-scheme-bootstrap.js), composé
 * des MÊMES morceaux que le script des pages institutionnelles
 * (`scripts/prerender-institutional.tsx`), plus le réglage de la barre du
 * navigateur (#7970). Le greffon jette si le marqueur est
 * absent de la SOURCE ; il ne prouve pas que la SORTIE le porte encore — un
 * greffon désactivé, mal ordonné, ou dont Vite ignore silencieusement
 * `transformIndexHtml` laisserait passer le marqueur littéral jusqu'au
 * document servi, et le premier rendu à froid basculerait de couleur sans
 * qu'aucun gate ne rougisse.
 *
 * Mesuré sur le fichier ÉCRIT par `vite build`, jamais sur la constante
 * importée — même principe que `scripts/prerender-institutional.tsx`
 * (fonction `check`), qui porte la même preuve pour les pages
 * institutionnelles.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { INLINE_APP_SCHEME_BOOTSTRAP } from '../src/lib/inline-scheme-bootstrap.js';

const APP = fileURLToPath(new URL('..', import.meta.url));
const INDEX_HTML = join(APP, 'dist', 'index.html');
const MARKER = '/*@INLINE_SCHEME_BOOTSTRAP@*/';

const html = readFileSync(INDEX_HTML, 'utf8');
const failures = [];

if (html.includes(MARKER)) {
  failures.push(`le marqueur ${MARKER} est encore présent : le greffon ne l'a pas remplacé`);
}
if (!html.includes(`<script>${INLINE_APP_SCHEME_BOOTSTRAP}</script>`)) {
  failures.push("le script d'amorçage du schéma est absent, tronqué ou altéré dans dist/index.html");
}

/*
 * LE CANEVAS AVANT LA FEUILLE (#21151) : tant que la feuille externe bloquante
 * n'est pas arrivée, seule la meta `color-scheme` dit au navigateur de peindre
 * un fond sombre plutôt que blanc. Placée après le premier `<link
 * rel="stylesheet">`, elle n'agirait qu'une fois l'éclair passé.
 */
const COLOR_SCHEME_META = /<meta name="color-scheme" content="dark light"\s*\/?>/;
const schemeMeta = COLOR_SCHEME_META.exec(html);
const firstStylesheet = /<link\b[^>]*\brel="stylesheet"/.exec(html);
if (!schemeMeta) {
  failures.push('la meta color-scheme "dark light" est absente : un système sombre peint un canevas blanc avant la feuille');
} else if (firstStylesheet && firstStylesheet.index < schemeMeta.index) {
  failures.push('la meta color-scheme suit la première feuille externe : elle arrive après l\'éclair blanc');
}

if (failures.length > 0) {
  console.error(`\ndist/index.html — ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`  · ${f}`);
  process.exit(1);
}

console.log('✓ dist/index.html porte le script d\'amorçage du schéma, dérivé de la source unique.');
