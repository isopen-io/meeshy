import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { measurePress } from './press-ratchet.mjs';

/**
 * **CHAQUE BOUTON DES COMMUNAUTÉS RÉPOND À L'APPUI DANS L'IMAGE MÊME** (#18318,
 * constat N6) — la liste, le détail, les membres, l'invitation, la création, les
 * réglages, les demandes, les liens et la bande de recherche ne portent plus
 * aucun `<button>` ni `<Link>` muet au sens du cliquet (`press-ratchet.mjs`).
 * La zone se lit dans le dossier : un écran de communauté ajouté demain y entre
 * sans qu'on pense à l'inscrire.
 */

const APP = fileURLToPath(new URL('../..', import.meta.url));

const isCommunityScreen = (name: string) =>
  /^communit(y|ies)[\w-]*\.tsx$/.test(name) && !name.endsWith('.test.tsx');

const ZONE: readonly string[] = [
  ...readdirSync(`${APP}src/routes`).filter(isCommunityScreen).map((name) => `src/routes/${name}`),
  'src/components/search-communities-band.tsx',
];

const muteOf = (path: string) => measurePress([{ path, text: readFileSync(`${APP}${path}`, 'utf8') }]).mute;

describe('les écrans des communautés répondent à l’appui', () => {
  test('la zone couvre les écrans de la liste, du détail, des membres et de l’invitation', () => {
    const expected = [
      'src/routes/communities.tsx',
      'src/routes/community.tsx',
      'src/routes/community-members-parts.tsx',
      'src/routes/community-invite.tsx',
      'src/components/search-communities-band.tsx',
    ];
    expect(expected.filter((path) => !ZONE.includes(path))).toEqual([]);
  });

  for (const path of ZONE) test(`${path} ne porte aucun bouton muet`, () => {
    expect(muteOf(path)).toBe(0);
  });
});
