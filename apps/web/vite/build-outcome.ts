import type { Plugin } from 'vite';

/**
 * UNE CONSTRUCTION EN ÉCHEC NE SE PRÉCHAUFFE PAS (#25657, audit de #25662).
 *
 * Rolldown appelle `closeBundle` même quand `generateBundle` ou `writeBundle`
 * a levé, et sans lui passer l'erreur (mesuré : l'argument est `undefined`,
 * `renderError` n'est pas appelé). Un préchauffage qui tourne alors sur un
 * `dist` incomplet échoue à son tour, et SON erreur remplace la vraie. Le
 * marqueur ne se pose qu'en fin de `writeBundle` : un greffon qui a levé
 * avant lui l'en empêche, et le préchauffage s'efface devant la vraie cause.
 */
export type BuildOutcome = { readonly plugin: Plugin; readonly written: () => boolean };

export function buildOutcome(): BuildOutcome {
  const state = { written: false };
  return {
    written: () => state.written,
    plugin: {
      name: 'meeshy-build-outcome',
      apply: 'build',
      buildStart() {
        state.written = false;
      },
      writeBundle: {
        order: 'post',
        handler() {
          state.written = true;
        },
      },
    },
  };
}
