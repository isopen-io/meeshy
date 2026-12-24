import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALREADY_APART, androidSections, datesOf, iosSections, isoDate, read, textGaps, webSections } from '../check-legal-parity.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const swift = `
    static let sections: [String: [(title: String, content: String)]] = [
        "fr": [
            ("Appels",
             "Un.\\n\\nDeux « l'appel ».")
        ],
        "en": [
            ("Calls",
             "One.\\n\\nTwo \\"call\\".")
        ]
    ]
`;
const xml = (title, body) => `<resources>\n    <string name="legal_tos_calls_title">${title}</string>\n    <string name="legal_tos_calls_body">${body}</string>\n    <string name="legal_privacy_use_title">Autre</string>\n</resources>`;
const page = { sections: [{ title: 'Appels', blocks: [{ kind: 'paragraphes', body: ['Un.', "Deux « l'appel »."] }] }, { title: 'Contact', blocks: [{ kind: 'encadre', rows: [] }] }] };

const texts = (over = {}) => ({
  web: webSections(page),
  ios: iosSections(swift),
  android: {
    en: androidSections(xml('Calls', 'One.\\n\\nTwo \\"call\\".')),
    fr: androidSections(xml('Appels', "Un.\\n\\nDeux « l\\'appel ».")),
    es: androidSections(xml('Llamadas', 'Uno.\\n\\nDos.')),
    pt: androidSections(xml('Chamadas', 'Um.\\n\\nDois.')),
    ...over,
  },
});

test('trois exemplaires identiques se comparent alinéa par alinéa, échappements défaits', () => {
  assert.deepEqual(textGaps(texts(), []), { compared: ['Appels'], gaps: [], healed: [] });
});

test('une phrase changée à un seul endroit rougit, en français comme en anglais', () => {
  const french = textGaps(texts({ fr: androidSections(xml('Appels', 'Un.\\n\\nTrois.')) }), []).gaps;
  assert.equal(french.length, 1);
  assert.match(french[0], /« Appels » \(français\), alinéa 2 : le web et Android/);
  const english = textGaps(texts({ en: androidSections(xml('Calls', 'One.')) }), []).gaps;
  assert.equal(english.length, 1);
  assert.match(english[0], /\(anglais\)[\s\S]*Android : \(absent\)/);
});

test('un alinéa oublié en espagnol ou en portugais rougit', () => {
  const { gaps } = textGaps(texts({ es: androidSections(xml('Llamadas', 'Uno.')), pt: [] }), []);
  assert.deepEqual(gaps, ['« Appels » (es) : 1 alinéas sur Android pour 2 en français', '« Appels » (pt) : 0 alinéas sur Android pour 2 en français']);
});

test('une section inscrite comme différente ne rougit pas, et le dit quand elle est redevenue identique', () => {
  const apart = textGaps(texts({ fr: androidSections(xml('Appels', 'Autre.')) }), ['Appels']);
  assert.deepEqual(apart, { compared: [], gaps: [], healed: [] });
  assert.deepEqual(textGaps(texts(), ['Appels']).healed, ['Appels']);
});

test('la date se lit partout où elle est écrite, et une date illisible ne passe pas pour une bonne', () => {
  assert.equal(isoDate('Dernière mise à jour : 1er août 2026'), '2026-08-01');
  assert.equal(isoDate('Dernière mise à jour : 24 décembre 2026'), '2026-12-24');
  assert.equal(isoDate('bientôt'), null);
  const dates = datesOf({
    version: "export const CURRENT_TERMS_VERSION = '2026-12-24';",
    mention: 'Dernière mise à jour : 24 décembre 2026',
    catalog: { strings: { 'legal.terms.lastUpdated.fr': { localizations: { fr: { stringUnit: { value: 'Dernière mise à jour : 23 décembre 2026' } } } } } },
    androidFr: '<string name="legal_last_updated">Dernière mise à jour : 24 décembre 2026</string>',
    kotlin: 'public val LAST_UPDATED: LegalDate = LegalDate(year = 2026, month = 12, day = 24)',
  });
  assert.deepEqual(Object.values(dates), ['2026-12-24', '2026-12-24', '2026-12-23', '2026-12-24', '2026-12-24']);
});

test('le dépôt : chaque section partagée est identique, et la date est la même aux cinq endroits', async () => {
  const { texts: written, dates } = await read(ROOT);
  const { compared, gaps, healed } = textGaps(written);
  assert.deepEqual({ gaps, healed }, { gaps: [], healed: [] });
  for (const title of ['My Kernel', 'Vocaux et voix', 'Appels', 'Cercle de Sang']) assert.ok(compared.includes(title), title);
  assert.equal(new Set(Object.values(dates)).size, 1, JSON.stringify(dates));
  assert.notEqual(Object.values(dates)[0], null);
  assert.equal(ALREADY_APART.length, 4);
});
