import { describe, expect, test } from 'bun:test';

import { PAGE_TERMS } from './terms';

/**
 * LES APPELS DANS LES CGU (#26346) : où vit la transcription d'un appel et ce que change le masquage de l'adresse IP.
 * Les écrans d'appel et de réglage ne le disent plus ; le même texte est lu sur le web, l'iPhone et Android
 * (`scripts/check-legal-parity.mjs`).
 */
describe('Les appels dans les CGU', () => {
  test('les quatre alinéas, dans leur ordre', () => {
    expect(PAGE_TERMS.sections.find(({ title }) => title === 'Appels')?.blocks).toEqual([
      {
        kind: 'paragraphes',
        body: [
          "Quand les sous-titres d'un appel sont activés, Meeshy garde sur ses serveurs le texte de ce qui a été dit, y compris par les autres personnes de l'appel. Seules les personnes qui ont participé à cet appel peuvent le relire. Sur un téléphone, une copie chiffrée reste aussi sur l'appareil ; elle peut se trouver dans la sauvegarde de l'appareil.",
          "Supprimer la transcription depuis la fiche de l'appel efface la copie de votre appareil, pas celle des serveurs de Meeshy.",
          'Dans une conversation chiffrée de bout en bout, Meeshy ne reçoit pas ce texte : il reste sur votre appareil.',
          "Un appel relie directement les appareils quand c'est possible : les personnes de l'appel peuvent alors connaître votre adresse IP. Quand vous choisissez de masquer votre adresse IP, vos appels passent par un relais de Meeshy ; si aucun relais n'est disponible, l'appel n'a pas lieu.",
        ],
      },
    ]);
  });

  test('la section suit les vocaux et la voix', () => {
    const titles = PAGE_TERMS.sections.map(({ title }) => title);
    expect(titles[titles.indexOf('Appels') - 1]).toBe('Vocaux et voix');
  });
});
