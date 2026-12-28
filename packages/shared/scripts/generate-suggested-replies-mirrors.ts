/**
 * Régénère les MIROIRS du catalogue des réponses suggérées (#22906) depuis
 * `utils/suggested-replies/catalog.ts` et `utils/suggested-replies/prompt.ts` :
 *
 *   - `packages/MeeshySDK/Sources/MeeshySDK/Models/SuggestedReplies/SuggestedReplyCatalog.swift` (iOS)
 *   - `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/suggestedreplies/SuggestedReplyCatalog.kt` (Android)
 *
 * Usage, depuis `packages/shared` :
 *
 *   bun run suggested-replies:generate     # écrit les deux fichiers
 *   bun run suggested-replies:check        # échoue si l'un a dérivé du catalogue
 *
 * Seules les DONNÉES sont générées (phrases, lexiques, motifs, limites, prompt, schéma) ;
 * les lois (`text`, `situation`, `context`, `plan`, `output`) sont des miroirs écrits à la
 * main, tenus par les vecteurs de `fixtures/suggested-replies/`.
 * `__tests__/suggested-replies-mirrors.test.ts` exige que les fichiers committés soient
 * égaux au rendu.
 */
import { SUGGESTED_REPLY_SITUATIONS } from '../types/suggested-replies.js';
import {
  SUGGESTED_REPLY_BLOCKED,
  SUGGESTED_REPLY_CATALOG_VERSION,
  SUGGESTED_REPLY_LANGUAGES,
  SUGGESTED_REPLY_LAUGHTER_EMOJI,
  SUGGESTED_REPLY_LAUGHTER_PATTERNS,
  SUGGESTED_REPLY_LEXICON,
  SUGGESTED_REPLY_LIMITS,
  SUGGESTED_REPLY_PHRASES,
  SUGGESTED_REPLY_RULES,
  SUGGESTED_REPLY_SENSITIVE,
} from '../utils/suggested-replies/catalog.js';
import {
  SUGGESTED_REPLIES_INSTRUCTIONS_TEMPLATE,
  SUGGESTED_REPLIES_JSON_SCHEMA,
  SUGGESTED_REPLIES_PROMPT_TEMPLATE,
  SUGGESTED_REPLIES_STYLE_TEMPLATE,
  SUGGESTED_REPLIES_PROMPT_VERSION,
  SUGGESTED_REPLIES_SCHEMA_VERSION,
  SUGGESTED_REPLY_LANGUAGE_NAMES,
} from '../utils/suggested-replies/prompt.js';
import { LAW_MIRROR_REPO_ROOT, runMirrorCli, screaming, type GeneratedMirror } from './law-mirror-kit.js';

export type { GeneratedMirror };

export const SUGGESTED_REPLIES_REPO_ROOT = LAW_MIRROR_REPO_ROOT;
export const SUGGESTED_REPLIES_SWIFT_PATH =
  'packages/MeeshySDK/Sources/MeeshySDK/Models/SuggestedReplies/SuggestedReplyCatalog.swift';
export const SUGGESTED_REPLIES_KOTLIN_PATH =
  'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/suggestedreplies/SuggestedReplyCatalog.kt';

const HEADER = [
  'GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/suggested-replies/catalog.ts et prompt.ts',
  'Régénérer : `cd packages/shared && bun run suggested-replies:generate`.',
  'Fraîcheur gardée par packages/shared/__tests__/suggested-replies-mirrors.test.ts ;',
  'comportement gardé par packages/shared/fixtures/suggested-replies/*.vectors.json (vitest, Swift ET Kotlin).',
];

const swiftString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

const kotlinString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\n')}"`;

type Quote = (value: string) => string;

const strings = (values: readonly string[], quote: Quote): string => values.map(quote).join(', ');

const byLanguage = <T>(
  table: Readonly<Record<string, T>>,
  render: (value: T) => string,
  quote: Quote,
  arrow: string,
  indent: string,
): string =>
  SUGGESTED_REPLY_LANGUAGES.map((language) => `${indent}${quote(language)}${arrow}${render(table[language] as T)}`).join(',\n');

const jsonSchema = JSON.stringify(SUGGESTED_REPLIES_JSON_SCHEMA);

const LIMITS = Object.entries(SUGGESTED_REPLY_LIMITS);

const renderSwift = (): string => {
  const q = swiftString;
  const list = (values: readonly string[]): string => `[${strings(values, q)}]`;
  const lexicon = SUGGESTED_REPLY_RULES.map(
    ({ situation }) =>
      `        ${q(situation)}: [\n${byLanguage(SUGGESTED_REPLY_LEXICON[situation], list, q, ': ', '            ')},\n        ]`,
  ).join(',\n');
  const phrases = SUGGESTED_REPLY_SITUATIONS.map(
    (situation) =>
      `        ${q(situation)}: [\n${byLanguage(
        SUGGESTED_REPLY_PHRASES[situation],
        (entries) =>
          `[${entries.map(([stance, text]) => `SuggestedReplyPhrase(stance: ${q(stance)}, text: ${q(text)})`).join(', ')}]`,
        q,
        ': ',
        '            ',
      )},\n        ]`,
  ).join(',\n');
  return [
    ...HEADER.map((line) => `// ${line}`),
    '',
    'import Foundation',
    '',
    '/// Une phrase du plancher : sa posture (`positive`, `neutral`, `negative`) et son texte.',
    'public struct SuggestedReplyPhrase: Sendable, Equatable, Hashable {',
    '    public let stance: String',
    '    public let text: String',
    '',
    '    public init(stance: String, text: String) {',
    '        self.stance = stance',
    '        self.text = text',
    '    }',
    '}',
    '',
    '/// Une règle du classifieur : la situation, réservée ou non aux questions, et son plafond de mots.',
    'public struct SuggestedReplyRule: Sendable, Equatable {',
    '    public let situation: String',
    '    public let question: Bool',
    '    public let maxTokens: Int?',
    '}',
    '',
    '/// Le catalogue des réponses suggérées (#22906), miroir généré de `@meeshy/shared`.',
    'public enum SuggestedReplyCatalog {',
    `    public static let version = ${SUGGESTED_REPLY_CATALOG_VERSION}`,
    `    public static let promptVersion = ${SUGGESTED_REPLIES_PROMPT_VERSION}`,
    `    public static let schemaVersion = ${SUGGESTED_REPLIES_SCHEMA_VERSION}`,
    '',
    `    public static let languages: [String] = ${list(SUGGESTED_REPLY_LANGUAGES)}`,
    '',
    `    public static let situations: [String] = ${list(SUGGESTED_REPLY_SITUATIONS)}`,
    '',
    ...LIMITS.map(([name, value]) => `    public static let ${name}: Int = ${value}`),
    '',
    '    public static let rules: [SuggestedReplyRule] = [',
    ...SUGGESTED_REPLY_RULES.map(
      (rule) =>
        `        SuggestedReplyRule(situation: ${q(rule.situation)}, question: ${rule.question}, maxTokens: ${rule.maxTokens ?? 'nil'}),`,
    ),
    '    ]',
    '',
    '    public static let lexicon: [String: [String: [String]]] = [',
    `${lexicon},`,
    '    ]',
    '',
    `    public static let laughterPatterns: [String] = ${list(SUGGESTED_REPLY_LAUGHTER_PATTERNS)}`,
    '',
    `    public static let laughterEmoji: [String] = ${list(SUGGESTED_REPLY_LAUGHTER_EMOJI)}`,
    '',
    '    public static let sensitive: [String: [String]] = [',
    `${byLanguage(SUGGESTED_REPLY_SENSITIVE, list, q, ': ', '        ')},`,
    '    ]',
    '',
    '    public static let blocked: [String: [String]] = [',
    `${byLanguage(SUGGESTED_REPLY_BLOCKED, list, q, ': ', '        ')},`,
    '    ]',
    '',
    '    public static let phrases: [String: [String: [SuggestedReplyPhrase]]] = [',
    `${phrases},`,
    '    ]',
    '',
    '    public static let languageNames: [String: String] = [',
    ...Object.entries(SUGGESTED_REPLY_LANGUAGE_NAMES).map(([code, name]) => `        ${q(code)}: ${q(name)},`),
    '    ]',
    '',
    `    public static let instructionsTemplate = ${q(SUGGESTED_REPLIES_INSTRUCTIONS_TEMPLATE)}`,
    '',
    `    public static let promptTemplate = ${q(SUGGESTED_REPLIES_PROMPT_TEMPLATE)}`,
    '',
    `    public static let styleTemplate = ${q(SUGGESTED_REPLIES_STYLE_TEMPLATE)}`,
    '',
    `    public static let jsonSchema = ${q(jsonSchema)}`,
    '}',
    '',
  ].join('\n');
};

const renderKotlin = (): string => {
  const q = kotlinString;
  const list = (values: readonly string[]): string => `listOf(${strings(values, q)})`;
  const lexiconFunctions = SUGGESTED_REPLY_RULES.map(
    ({ situation }, index) =>
      `private fun lexicon${index}(): Map<String, List<String>> = mapOf(\n${byLanguage(
        SUGGESTED_REPLY_LEXICON[situation],
        list,
        q,
        ' to ',
        '    ',
      )},\n)`,
  );
  const phraseFunctions = SUGGESTED_REPLY_SITUATIONS.map(
    (situation, index) =>
      `private fun phrases${index}(): Map<String, List<SuggestedReplyPhrase>> = mapOf(\n${byLanguage(
        SUGGESTED_REPLY_PHRASES[situation],
        (entries) =>
          `listOf(${entries.map(([stance, text]) => `SuggestedReplyPhrase(${q(stance)}, ${q(text)})`).join(', ')})`,
        q,
        ' to ',
        '    ',
      )},\n)`,
  );
  return [
    ...HEADER.map((line) => `// ${line}`),
    '',
    'package me.meeshy.sdk.model.suggestedreplies',
    '',
    '/** Une phrase du plancher : sa posture (`positive`, `neutral`, `negative`) et son texte. */',
    'public data class SuggestedReplyPhrase(val stance: String, val text: String)',
    '',
    '/** Une règle du classifieur : la situation, réservée ou non aux questions, et son plafond de mots. */',
    'public data class SuggestedReplyRule(val situation: String, val question: Boolean, val maxTokens: Int?)',
    '',
    '/** Le catalogue des réponses suggérées (#22906), miroir généré de `@meeshy/shared`. */',
    'public object SuggestedReplyCatalog {',
    `    public const val VERSION: Int = ${SUGGESTED_REPLY_CATALOG_VERSION}`,
    `    public const val PROMPT_VERSION: Int = ${SUGGESTED_REPLIES_PROMPT_VERSION}`,
    `    public const val SCHEMA_VERSION: Int = ${SUGGESTED_REPLIES_SCHEMA_VERSION}`,
    ...LIMITS.map(([name, value]) => `    public const val ${screaming(name)}: Int = ${value}`),
    '',
    `    public val LANGUAGES: List<String> = ${list(SUGGESTED_REPLY_LANGUAGES)}`,
    '',
    `    public val SITUATIONS: List<String> = ${list(SUGGESTED_REPLY_SITUATIONS)}`,
    '',
    '    public val RULES: List<SuggestedReplyRule> = listOf(',
    ...SUGGESTED_REPLY_RULES.map(
      (rule) => `        SuggestedReplyRule(${q(rule.situation)}, ${rule.question}, ${rule.maxTokens ?? 'null'}),`,
    ),
    '    )',
    '',
    '    public val LEXICON: Map<String, Map<String, List<String>>> = mapOf(',
    ...SUGGESTED_REPLY_RULES.map(({ situation }, index) => `        ${q(situation)} to lexicon${index}(),`),
    '    )',
    '',
    `    public val LAUGHTER_PATTERNS: List<String> = ${list(SUGGESTED_REPLY_LAUGHTER_PATTERNS)}`,
    '',
    `    public val LAUGHTER_EMOJI: List<String> = ${list(SUGGESTED_REPLY_LAUGHTER_EMOJI)}`,
    '',
    '    public val SENSITIVE: Map<String, List<String>> = mapOf(',
    `${byLanguage(SUGGESTED_REPLY_SENSITIVE, list, q, ' to ', '        ')},`,
    '    )',
    '',
    '    public val BLOCKED: Map<String, List<String>> = mapOf(',
    `${byLanguage(SUGGESTED_REPLY_BLOCKED, list, q, ' to ', '        ')},`,
    '    )',
    '',
    '    public val PHRASES: Map<String, Map<String, List<SuggestedReplyPhrase>>> = mapOf(',
    ...SUGGESTED_REPLY_SITUATIONS.map((situation, index) => `        ${q(situation)} to phrases${index}(),`),
    '    )',
    '',
    '    public val LANGUAGE_NAMES: Map<String, String> = mapOf(',
    ...Object.entries(SUGGESTED_REPLY_LANGUAGE_NAMES).map(([code, name]) => `        ${q(code)} to ${q(name)},`),
    '    )',
    '',
    `    public const val INSTRUCTIONS_TEMPLATE: String = ${q(SUGGESTED_REPLIES_INSTRUCTIONS_TEMPLATE)}`,
    '',
    `    public const val PROMPT_TEMPLATE: String = ${q(SUGGESTED_REPLIES_PROMPT_TEMPLATE)}`,
    '',
    `    public const val STYLE_TEMPLATE: String = ${q(SUGGESTED_REPLIES_STYLE_TEMPLATE)}`,
    '',
    `    public const val JSON_SCHEMA: String = ${q(jsonSchema)}`,
    '}',
    '',
    ...lexiconFunctions.flatMap((fn) => [fn, '']),
    ...phraseFunctions.flatMap((fn) => [fn, '']),
  ].join('\n');
};

export const renderSuggestedRepliesMirrors = (): readonly GeneratedMirror[] => [
  { path: SUGGESTED_REPLIES_SWIFT_PATH, content: renderSwift() },
  { path: SUGGESTED_REPLIES_KOTLIN_PATH, content: renderKotlin() },
];

runMirrorCli({ moduleUrl: import.meta.url, render: renderSuggestedRepliesMirrors, command: 'bun run suggested-replies:generate' });
