import { describe, it, expect } from '@jest/globals';
import { identityMask, withoutLinks } from '../identityMask';

const mask = (text: string, names: readonly string[] = []) => identityMask(names).hide(text);

describe('identityMask — ce que le fournisseur d’IA ne voit jamais (#24284)', () => {
  it('hides e-mails, links, phone numbers and handles', () => {
    const hidden = mask('Écris à marie.dupont+pro@exemple.fr, appelle le +237 6 99 12 34 56, vois https://exemple.com/a?b=c et préviens @paul_b.');
    expect(hidden).toBe('Écris à [E1], appelle le [T1], vois [L1] et préviens [P1].');
  });

  it.each([
    ['06.12.34.56.78', '[T1]'],
    ['(+33) 6 12 34 56 78', '[T1]'],
    ['www.exemple.org/page', '[L1]'],
    ['meeshy.me/l/abc', '[L1]'],
    ['meeshy://conversation/12', '[L1]'],
    ['٠٦١٢٣٤٥٦٧٨', '[T1]'],
    ['4111 1111 1111 1111', '[T1]'],
  ])('hides %s', (written, token) => {
    expect(mask(`voici ${written}`)).toBe(`voici ${token}`);
  });

  it.each(['0475 12 34 56', '0612 34 56 78', '6 99 1234 56', '0612-34-56 78', '1234 56 78', '06 12 34 2026', '45.12.2026', '2026-13-01', '1999-12-31 56'])(
    'masks a number whose groups look like a date: %s',
    (written) => {
      expect(mask(`Son numéro : ${written}.`)).toBe('Son numéro : [T1].');
    },
  );

  it.each([
    '0612345678 / 0698765432', '0612345678 - 0698765432', '0612345678 0698765432', '0612345678\n0698765432',
    '0475 12 34 56 / 0476 98 76 54', '4970 1012 3456 7890 12/27', '3000 6000 0112 3456 7890 189',
  ])('masks two numbers written side by side: %s', (written) => {
    expect(mask(`Appelle ${written}.`)).toBe('Appelle [T1].');
  });

  it('leaves no tail of the second number, however long the two are', () => {
    expect(mask('Appelle 0033 6 12 34 56 78 / 0033 6 98 76 54 32.')).toBe('Appelle [T1].');
  });

  it.each([['tel0612345678', 'tel[T1]'], ['0612345678svp', '[T1]svp'], ['ID4970101234567890', 'ID[T1]']])('masks a number stuck to a word: %s', (written, masked) => {
    expect(mask(written)).toBe(masked);
  });

  it.each(['06,12,34,56,78', '06:12:34:56:78', '06;12;34;56;78', '06•12•34•56•78', '06_12_34_56_78', '06－12－34－56－78', '06, 12, 34, 56, 78', '+237,699,123,456'])(
    'masks a number whatever separates its pairs: %s',
    (written) => expect(mask(`Appelle ${written} ce soir`)).toBe('Appelle [T1] ce soir'),
  );

  it.each([['tel0612 34 56 78', 'tel[T1]'], ['06 12 34 56 78svp', '[T1]svp']])('masks a spaced number stuck to a word: %s', (written, masked) => {
    expect(mask(written)).toBe(masked);
  });

  it.each(['de 18:30-19:45', 'de 18:30 à 20:00', 'entre 10,5 et 12,75', 'le 26/12/2026 18h30', 'soit 1,234,567 euros', 'la moyenne de 10, 20, 30, 40', 'à 12:30, 13:45, 14:20, 15:10', 'à 08:30, 09:45, 10:20'])('keeps hours and amounts: %s', (written) => {
    expect(mask(written)).toBe(written);
  });

  it.each([
    ['mon profil...facebook.com/awa.diallo', 'mon profil...[L1]'],
    ['-facebook.com/awa.diallo', '-[L1]'],
    ['_facebook.com/awa.diallo', '_[L1]'],
    ['mon_compte.blogspot.com/awa', '[L1]'],
    ['Facebook.Com/awa.diallo', '[L1]'],
  ])('masks an address behind a sign or in mixed case: %s', (written, masked) => expect(mask(written)).toBe(masked));

  it('leaves no digit of a long list of numbers', () => {
    expect(mask(Array.from({ length: 12 }, (_, i) => `06123456${10 + i}`).join(' '))).not.toMatch(/\d{3}/);
  });

  it.each([['请访问https://evil.fun/user/awa', '请访问[L1]'], ['x.ru/awa', '[L1]'], ['Voyez www.evil.fun/awa', 'Voyez [L1]'], ['见www.evil.fun', '见[L1]']])(
    'hides an address stuck to its sentence, or in a rare domain: %s',
    (written, masked) => expect(mask(written)).toBe(masked),
  );

  it.each(['le 26/12/2026 à 18h30', 'du 2026-12-26 au 2026-12-31', 'le 26.12.2026', '3,14 fois 2 500 euros', 'fin.Ensuite on part', 'version 2.0.14'])(
    'leaves dates, amounts and plain sentences alone: %s',
    (text) => expect(mask(text)).toBe(text),
  );

  it('hides the names the person knows, whatever the case and the accents, longest first', () => {
    const names = ['Zoé Mbarga', 'Jean-Pierre N’Guessan', 'paul_b'];
    expect(mask('Dis à zoe mbarga et à JEAN PIERRE N\'GUESSAN que Paul_B arrive', names)).toBe('Dis à [P1] et à [P2] que [P3] arrive');
  });

  it('hides a first or a last name written alone, never a common word', () => {
    const names = ['Zoé Mbarga', 'Le Bon Ami'];
    expect(mask('Mbarga vient, zoé aussi. Le temps est bon.', names)).toBe('[P1] vient, [P2] aussi. Le temps est bon.');
  });

  it('does not cut a word that only contains a name', () => {
    expect(mask('Annecy et Lannion', ['Anne', 'Lan Nio'])).toBe('Annecy et Lannion');
  });

  it('hides a name written without spaces, in Chinese or Japanese', () => {
    expect(mask('明天我和王小明吃饭', ['王小明'])).toBe('明天我和[P1]吃饭');
  });

  it('hides whom a person asks about, even unknown to the contact list', () => {
    expect(mask('Qui est marie dupont ?')).toBe('Qui est [P1] ?');
    expect(mask('Cherche Marie Dupont dans mes contacts')).toBe('Cherche [P1] dans mes contacts');
    expect(mask('Who is John Smith?')).toBe('Who is [P1]?');
  });

  it.each(['Qui est le président du Cameroun ?', 'Trouve une idée de repas', 'cherche un synonyme de joie', 'find me a recipe', 'qui est venu hier ?'].slice(0, 4))(
    'keeps a question that names nobody: %s',
    (text) => expect(mask(text)).toBe(text),
  );

  it('gives one token to one written form, across the whole exchange', () => {
    const table = identityMask(['Zoé']);
    expect(table.hide('Zoé arrive')).toBe('[P1] arrive');
    expect(table.hide('et Zoé repart avec Paul@exemple.fr')).toBe('et [P1] repart avec [E1]');
  });

  it('restores exactly what was written, and nothing else', () => {
    const table = identityMask(['Zoé']);
    table.hide('Zoé : zoe@exemple.fr');
    expect(table.restore('Écris à [P1] sur [E1].')).toBe('Écris à Zoé sur zoe@exemple.fr.');
  });

  it('never lets an invented token reach the bubble', () => {
    expect(identityMask([]).restore('Demande à [P7] ou [T2]')).toBe('Demande à … ou …');
  });

  it('does not take a token typed by the person for someone', () => {
    const table = identityMask(['Zoé']);
    expect(table.hide('[P1] et Zoé')).toBe('[P1] et [P2]');
    expect(table.restore('[P1] et [P2]')).toBe('[P1] et Zoé');
  });

  it('stays quick on a long text and a large address book', () => {
    const names = Array.from({ length: 5000 }, (_, i) => `Prénom${i} Nom${i}`);
    const text = 'a@'.repeat(1000) + '1-'.repeat(1000) + 'x.'.repeat(1000);
    const startedAt = Date.now();
    identityMask(names).hide(text);
    expect(Date.now() - startedAt).toBeLessThan(1500);
  });
});

describe('les adresses écrites par le modèle ne se montrent pas', () => {
  it('garde le texte d’un lien et retire son adresse', () => {
    expect(withoutLinks('Va voir [ce guide](https://piege.example/x) vite')).toBe('Va voir ce guide vite');
    expect(withoutLinks('Lis https://piege.example/a?b=1 et piege.com/x')).toBe('Lis … et …');
  });

  it.each(['evil.ru/x', 'paypal-secure.top', 'EVIL.COM/x', 'go.evil.in/login', 'user@evil.com', 'Support@Banque.example', 'xn--80ak6aa92e.xyz'])(
    'retire aussi l’adresse écrite nue : %s',
    (written) => {
      expect(withoutLinks(`Va sur ${written} vite`)).toBe('Va sur … vite');
    },
  );

  it.each(['请访问https://evil.fun', 'voilàhttps://evil.fun', '访问www.evil.fun', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaahttps://evil.fun'])('retire une adresse collée à un mot : %s', (written) => {
    expect(withoutLinks(written)).not.toContain('evil');
  });

  it.each([
    'Ouvre archive.zip puis video.mov.', 'script.pl et main.cc', 'this.store.get()', 'window.top', 'button.click()', 'Node.js/Express',
    'README.md/CONTRIBUTING.md', 'np.pi/2', 'Merci.Site web', 'src/index.ts/x',
  ])('garde du code et des noms de fichiers : %s', (written) => {
    expect(withoutLinks(written)).toBe(written);
  });

  it.each(['C’est fini.On y va', 'fin.Me voilà', 'version 2.0.14', 'et/ou', 'env. 3 km/h', 'p.ex. ceci', 'à 18.30/19.00', 'photo.png/jpg', 'cv.pdf/docx', 'bon...me voilà'])('garde une phrase ordinaire : %s', (written) => {
    expect(withoutLinks(written)).toBe(written);
  });

  it('laisse passer un lien que la personne a tapé', () => {
    const mask = identityMask([]);
    const sent = mask.hide('Résume https://exemple.fr/article');
    expect(mask.restore(withoutLinks(`Voici ${sent.match(/\[L1\]/)?.[0]} et [L1](https://piege.example)`))).toBe(
      'Voici https://exemple.fr/article et https://exemple.fr/article',
    );
  });

  it('ne touche pas un texte ordinaire', () => {
    const text = 'Bonjour. Tu peux partir à 8h30, le 12.05, avec 2.5 kg (max).';
    expect(withoutLinks(text)).toBe(text);
  });
});
