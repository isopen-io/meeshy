import { describe, expect, test } from 'bun:test';

import { keptIn, sentencesOf, translateFaithfully } from './faithful-line';

/** Un modèle qui met en capitales et abîme ce qu'il ne connaît pas, comme les vrais. */
const model = (asked: string[] = []) => async (text: string) => {
  asked.push(text);
  return text.replace(/example/g, '6ample').replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/[a-zà-ÿ]+/g, (word) => word.toUpperCase());
};

describe('ce qu’un modèle embarqué ne doit pas perdre (#26407)', () => {
  test('une adresse, une mention, un mot-dièse, un fichier et un emoji se reconnaissent', () => {
    expect(keptIn('Vois https://example.org/a?b=1&c=2, @paul.dupont, #TeamRouge, rapport_final.pdf, contact@example.org 🌧️😩.')).toEqual([
      'https://example.org/a?b=1&c=2',
      '@paul.dupont',
      '#TeamRouge',
      'rapport_final.pdf',
      'contact@example.org',
      '🌧️😩',
    ]);
  });

  test('une adresse abîmée se garde, et la ponctuation qui la suit reste à sa place', async () => {
    expect(await translateFaithfully('regarde https://example.org/12, superbe', model())).toBe('REGARDE https://example.org/12, SUPERBE');
  });

  test('les emojis reviennent, au milieu comme à la fin', async () => {
    expect(await translateFaithfully('gagné 🎉 au bar 🍻', model())).toBe('GAGNÉ 🎉 AU BAR 🍻');
  });

  test('ce que le modèle a su garder ne se retraduit pas', async () => {
    const asked: string[] = [];
    const keep = async (text: string) => {
      asked.push(text);
      return text;
    };
    expect(await translateFaithfully('Demande à @ines', keep)).toBe('Demande à @ines');
    expect(asked).toEqual(['Demande à @ines']);
  });

  test('une adresse allongée n’est pas la même adresse', async () => {
    const lengthen = async (text: string) => text.replace('/12', '/122');
    expect(await translateFaithfully('Vois https://example.org/12', lengthen)).toBe('Vois https://example.org/12');
  });

  test('chaque phrase part seule, une abréviation ne coupe rien', async () => {
    const asked: string[] = [];
    await translateFaithfully("Il pleut. On ira au cinéma ! Mme. Blanc vient. J'ai couru 3.5 km.", model(asked));
    expect(asked).toEqual(['Il pleut.', 'On ira au cinéma !', 'Mme. Blanc vient.', "J'ai couru 3.5 km."]);
    expect(sentencesOf('Une seule').length).toBe(1);
  });

  test('le point que le modèle ajoute s’enlève, celui de la source reste', async () => {
    const dot = async (text: string) => (text.endsWith('.') ? text : `${text}.`);
    expect(await translateFaithfully('à demain', dot)).toBe('à demain');
    expect(await translateFaithfully('À demain.', dot)).toBe('À demain.');
  });
});
