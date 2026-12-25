import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGE_ABOUT } from './about';
import { PAGE_FAQ } from './faq';
import { PAGE_HELP } from './help';
import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';

/**
 * LE CHIFFREMENT DE BOUT EN BOUT SE CHOISIT PAR CONVERSATION (#9224, #12949, #26113) : aucun texte public ne le présente
 * comme acquis. Toute phrase qui le cite parle d'une conversation donnée ou d'un choix ; seul un titre peut le nommer nu.
 */
const ROOT = join(import.meta.dirname, '../../../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

const NAMED = /bout en bout|end-to-end|extremo a extremo|ponta a ponta|Ende-zu-Ende|طرف إلى طرف/i;
const BARE_TITLE = /^(?:Le )?chiffrement de bout en bout$/i;
const QUALIFIED = [
  /conversation par conversation|chaque conversation|par conversation|(?:une|la) conversation (?:chiffrée|de votre choix)|conversations chiffrées|optionnel/i,
  /conversation by conversation|each conversation|end-to-end encrypted conversation/i,
  /conversación por conversación|cada conversación|una conversación cifrada/i,
  /conversa a conversa|cada conversa|(?:uma|numa) conversa (?:com|encriptada|cifrada)/i,
  /pro Unterhaltung/i,
  /ogni conversazione/i,
  /لكل محادثة/,
];

const strings = (value: unknown): readonly string[] =>
  typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
const literals = (source: string) => [...source.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, text = '']) => text);
const xml = (source: string) => [...source.matchAll(/<string name="[^"]*">([\s\S]*?)<\/string>/g)].map(([, text = '']) => text);

const unqualified = (texts: readonly string[]) =>
  texts.filter((text) => NAMED.test(text) && !BARE_TITLE.test(text.trim()) && !QUALIFIED.some((pattern) => pattern.test(text)));

const STORE = ['ar-SA', 'de-DE', 'en-US', 'es-ES', 'fr-FR', 'it', 'pt-BR'];
const SETTINGS = 'apps/ios/Meeshy/Features/Settings/Views';
const SURFACES: readonly (readonly [string, () => readonly string[]])[] = [
  ['web : pages publiques', () => strings([PAGE_ABOUT, PAGE_FAQ, PAGE_HELP, PAGE_PRIVACY, PAGE_TERMS])],
  ['iPhone : confidentialité', () => literals(read(`${SETTINGS}/PrivacyPolicyView.swift`))],
  ['iPhone : conditions', () => literals(read(`${SETTINGS}/TermsOfServiceView.swift`))],
  ...['values', 'values-fr', 'values-es', 'values-pt'].map(
    (dir) => [`Android : ${dir}`, () => xml(read(`apps/android/feature/settings/src/main/res/${dir}/legal.xml`))] as const,
  ),
  ...STORE.map((locale) => [`App Store : ${locale}`, () => read(`apps/ios/fastlane/metadata/${locale}/description.txt`).split('\n')] as const),
];

describe('le chiffrement de bout en bout se dit par conversation (#26113)', () => {
  for (const [label, texts] of SURFACES) {
    test(label, () => {
      const all = texts();
      expect(all.some((text) => NAMED.test(text))).toBe(true);
      expect(unqualified(all)).toEqual([]);
    });
  }

  test('la garde refuse les phrases retirées', () => {
    const removed = [
      'Les conversations privées sont chiffrées de bout en bout.',
      'Chiffrement de bout en bout - vos conversations restent privées',
      'We use end-to-end encryption (E2E) to protect your messages.',
      'Direktnachrichten Ende-zu-Ende-verschlüsselt',
    ];
    expect(unqualified(removed)).toEqual(removed);
  });
});
