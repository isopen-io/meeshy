import { describe, expect, it } from '@jest/globals';
import { identityMask, withoutLinks } from '../identityMask';

/** Un seul message ne doit jamais retenir la passerelle, quoi qu'il contienne (4 000 caractères au plus). */
const BUDGET_MS = 250;

const hiddenIn = (names: readonly string[], text: string): string => identityMask(names).hide(text);

const elapsed = (run: () => void): number => {
  const startedAt = performance.now();
  run();
  return performance.now() - startedAt;
};

describe('un message piégé ne gèle pas la passerelle', () => {
  const traps: ReadonlyArray<readonly [string, string]> = [
    ['un e-mail sans fin', `${'a'.repeat(1333)}@${'.'.repeat(2666)}`],
    ['des domaines sans fin', `a@${'b.'.repeat(1999)}`],
    ['des arobases', 'a@'.repeat(2000)],
    ['des arobases et des points', 'a@b.'.repeat(1000)],
    ['des lettres', 'a'.repeat(4000)],
    ['des chiffres', '1'.repeat(4000)],
    ['des chiffres séparés', '1-'.repeat(2000)],
    ['des barres', '1/'.repeat(2000)],
    ['des points', 'x.'.repeat(2000)],
    ['des schémas', 'a://'.repeat(1000)],
    ['un schéma et de la ponctuation', `http://${'.'.repeat(3900)}x`],
    ['des espaces', `qui${' '.repeat(3990)}`],
    ['des recherches', `${'cherche '.repeat(500)}`],
    ['des questions', `${'qui est '.repeat(500)}`],
    ['des crochets', '['.repeat(4000)],
    ['des soulignés', '_'.repeat(4000)],
    ['des largeurs nulles', 'a\u200B'.repeat(2000)],
    ['un chiffre et des tirets', `1${'-'.repeat(3998)}`],
    ['des chiffres collés à une lettre', '1------1x'.repeat(444)],
    ['des traits d’union', 'a-'.repeat(2000)],
    ['des mots à traits d’union', `${'a-'.repeat(62)}a. `.repeat(32)],
    ['des domaines à traits d’union', `${'a-b.'.repeat(4)}topx `.repeat(180)],
    ['des chemins', 'a.bc/'.repeat(800)],
    ['des chemins sans lettre', `a.bc/${'1'.repeat(3990)}`],
    ['des www', '访www.'.repeat(660)],
  ];

  it.each(traps)('%s', (_name, text) => {
    expect(elapsed(() => hiddenIn(['Zoé Mbarga'], text))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => withoutLinks(text))).toBeLessThan(BUDGET_MS);
  });

  it('un carnet où tout le monde partage un prénom', () => {
    const names = Array.from({ length: 5000 }, (_, i) => `Marie Famille${i}`);
    expect(elapsed(() => hiddenIn(names, 'Marie '.repeat(660)))).toBeLessThan(BUDGET_MS * 2);
  });
});

describe('un e-mail reste masqué, sous toutes ses formes courantes', () => {
  it.each(['zoe@exemple.fr', 'zoe.mbarga+amis@mail.exemple.co.uk', 'zoë@éxemple.fr', 'a_b-c@sous.domaine.exemple.com'])('%s', (email) => {
    expect(hiddenIn([], `Écris à ${email}, merci`)).toBe('Écris à [E1], merci');
  });
});

describe('un prénom qui est aussi un mot courant', () => {
  it.each([
    ['Mia Rossi', 'Mia m’a appelé', '[P1] m’a appelé'],
    ['Ella', 'Je vois Ella demain', 'Je vois [P1] demain'],
    ['Li Wei', 'Li arrive', '[P1] arrive'],
    ['Una Byrne', 'Appelle Una', 'Appelle [P1]'],
    ['Ami Diallo', 'Ami vient ce soir', '[P1] vient ce soir'],
  ])('%s se masque quand il porte sa majuscule', (name, text, masked) => {
    expect(hiddenIn([name], text)).toBe(masked);
  });

  it('le mot courant, écrit sans majuscule, reste lisible', () => {
    expect(hiddenIn(['Mia Rossi', 'Li Wei'], 'la mia casa, li vedo')).toBe('la mia casa, li vedo');
  });

  it('un article ou un parent du carnet ne rend pas la phrase illisible', () => {
    expect(hiddenIn(['Le Boucher', 'Maman', 'Mon Coiffeur'], 'Le chat de Maman dort. Mon thé est froid.')).toBe('Le chat de Maman dort. Mon thé est froid.');
  });

  it('le nom entier se masque même écrit sans majuscule', () => {
    expect(hiddenIn(['Mia Rossi'], 'mia rossi est là')).toBe('[P1] est là');
  });
});

describe('un nom déguisé reste un nom', () => {
  it.each([
    ['_Awa_ est là'],
    ['*Awa* est là'],
    ['A\u200Bwa est là'],
    ['Aw\u00ADa est là'],
    ['\uFEFFAwa est là'],
  ])('%s', (text) => {
    expect(hiddenIn(['Awa Diop'], text)).not.toMatch(/A[\u200B\u00AD]?w[\u200B\u00AD]?a/);
  });

  it('un pseudo à souligné se masque entier, ses mots courants restent lisibles', () => {
    expect(hiddenIn(['grand_voyageur'], 'grand_voyageur aime les grand voyages')).toBe('[P1] aime les grand voyages');
  });

  it('un nom arabe collé à sa particule', () => {
    expect(hiddenIn(['مريم'], 'رأيت أحمد ومريم')).toBe('رأيت أحمد و[P1]');
    expect(hiddenIn(['مريم'], 'كتاب لمريم')).toBe('كتاب ل[P1]');
  });

  it('les émojis composés traversent intacts', () => {
    expect(hiddenIn([], 'Bravo 👨‍👩‍👧 !')).toBe('Bravo 👨‍👩‍👧 !');
  });
});

describe('un numéro reste masqué quel que soit son séparateur', () => {
  it.each(['06/12/34/56/78', '06–12–34–56–78', '06\u201112\u201134\u201156\u201178', '06·12·34·56·78', '+237 6 99 12 34 56', '06.12.34.56.78'])('%s', (phone) => {
    expect(hiddenIn([], `Appelle ${phone} vite`)).toBe('Appelle [T1] vite');
  });

  it.each(['12/03/2026', '2026-03-12', '12/03/2026 - 15/03/2026', '2024/2025', '2024-2025', '12.03.2026 14'])('la date %s reste lisible', (date) => {
    expect(hiddenIn([], `Du ${date} donc`)).toBe(`Du ${date} donc`);
  });
});
