/**
 * #4952 — la passerelle sert UNE forme de citation : le message CITÉ passe
 * par le même masquage de protection quel que soit le TRANSPORT qui le sert.
 *
 * SIX sites construisent un `replyTo` avec un CORPS (texte + auteur), tous par
 * `servedQuote` — le site UNIQUE qui sait qu'un message à vue unique / flouté /
 * chiffré ne doit jamais republier son texte, ses traductions ou ses pièces
 * jointes dans une citation, et qu'un message au bout de sa durée de vie n'a
 * plus de citation du tout (#26334) :
 *
 *   a) REST — `GET /conversations/:id/messages` (`messages-list-query.ts`)
 *   b) Socket.IO — `message:new` (`socketio/messageNewPayload.ts`)
 *   c) REST — `GET /links/:identifier/messages` (`links/utils/message-formatters.ts`)
 *   d) REST — `GET /conversations/:id/threads/:messageId` (`conversations/threads.ts`)
 *   e) REST — la réponse d'un envoi (`conversations/ephemeralReaderDeadlines.ts`)
 *   f) `message:edited` et la réponse d'une modification (`socketio/editedQuote.ts`)
 *
 * À l'origine de #4952, (c) et (d) répandaient la ligne CITÉE brute (`include`, pas `select`) :
 * répondre à — ou citer dans un fil de discussion — un message protégé
 * republiait son texte en clair via un lien de partage (population la plus
 * exposée : visiteurs sans compte) ou via un fil de réponses.
 *
 * Ce témoin garde les deux moitiés de la parité :
 *   1. comportementale — chaque site masque le MÊME secret
 *      (déjà couvert, par site, dans `reply-message-protection-contract.test.ts`
 *      (a/b), `message-new-producer-parity.test.ts` (b, gelé), et les
 *      nouveaux témoins de `messages-retrieval-serialization.test.ts` (c) et
 *      `threads.test.ts` (d)) ; et chacun tait un cité échu
 *      (`message-lifetime/lapsed-quote-on-mongo.test.ts`, `outputs.test.ts`) ;
 *   2. structurelle — les sites appellent bien le site UNIQUE, jamais une
 *      réimplémentation locale du masquage. Un septième qui construirait un
 *      `replyTo` en étalant `servedQuotedMessage` lui-même ne ferait tomber
 *      AUCUN des témoins comportementaux existants (chacun ne regarde que SON
 *      site), et resservirait la forme d'un cité échu — c'est cette garde-ci
 *      qui le verrait.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

const GATEWAY_SRC = join(__dirname, '../..');

const REPLY_TO_BODY_SITES = [
  {
    name: 'REST — GET /conversations/:id/messages',
    file: join(GATEWAY_SRC, 'routes/conversations/messages-list-query.ts'),
  },
  {
    name: 'Socket.IO — message:new',
    file: join(GATEWAY_SRC, 'socketio/messageNewPayload.ts'),
  },
  {
    name: 'REST — GET /links/:identifier/messages',
    file: join(GATEWAY_SRC, 'routes/links/utils/message-formatters.ts'),
  },
  {
    name: 'REST — GET /conversations/:id/threads/:messageId',
    file: join(GATEWAY_SRC, 'routes/conversations/threads.ts'),
  },
  {
    name: 'REST — la réponse d’un envoi',
    file: join(GATEWAY_SRC, 'routes/conversations/ephemeralReaderDeadlines.ts'),
  },
  {
    name: 'message:edited et la réponse d’une modification',
    file: join(GATEWAY_SRC, 'socketio/editedQuote.ts'),
  },
] as const;

const UNIQUE_SITE = 'services/messaging/servedQuotedMessage.ts';

/** Le CODE d'une source : un commentaire qui nomme la fonction ne l'appelle pas. */
const codeOf = (file: string): string => readFileSync(file, 'utf-8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');

const productionSources = (folder: string): readonly string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionSources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const callersOf = (name: RegExp): readonly string[] =>
  productionSources(GATEWAY_SRC)
    .map((file) => ({ file: relative(GATEWAY_SRC, file), code: codeOf(file) }))
    .filter(({ file, code }) => file !== UNIQUE_SITE && name.test(code))
    .map(({ file }) => file)
    .sort();

describe('#4952 — les sites qui construisent un replyTo avec un corps appellent le masquage UNIQUE', () => {
  it.each(REPLY_TO_BODY_SITES)('$name appelle servedQuote', ({ file }) => {
    const source = readFileSync(file, 'utf-8');
    expect(source).toMatch(/\bimport\s*\{[^}]*\bservedQuote\b[^}]*\}\s*from\s*['"][^'"]*servedQuotedMessage['"]/);
    expect(codeOf(file)).toMatch(/\bservedQuote(?:<[^(]*>)?\(/);
  });

  it('la liste des sites est celle des appelants, et aucun n’étale la projection lui-même (#26334)', () => {
    expect(callersOf(/\bservedQuote(?:<[^(]*>)?\(/)).toEqual(REPLY_TO_BODY_SITES.map(({ file }) => relative(GATEWAY_SRC, file)).sort());
    expect(callersOf(/\bservedQuotedMessage\(/)).toEqual([]);
  });

  /**
   * #6164 — LA MÊME PARITÉ, SUR L'AUTRE MOITIÉ DE CE QUE `servedQuote`
   * SERT : la PIÈCE NOMMÉE. Le lot l'a d'abord câblée sur (a) seulement, et les
   * trois autres sites ont servi un mois de citations qui ne disent pas quelle
   * pièce elles visent — donc une citation qui SAUTE d'une vignette à l'autre
   * selon le transport qui l'a servie.
   *
   * Cette garde est STRUCTURELLE, et elle ne se suffit pas : le COMPORTEMENT de
   * chaque site a son témoin (respectivement `attachment-reply-citation`,
   * `message-new-cited-attachment`, `messages-retrieval-serialization` et
   * `threads`). Elle existe pour le PROCHAIN site — celui qui appellerait
   * `servedQuote` sans l'instantané et ne ferait tomber aucun d'eux,
   * chacun ne regardant que le sien.
   */
  it.each(REPLY_TO_BODY_SITES)('$name passe l’instantané de la pièce NOMMÉE (#6164)', ({ file }) => {
    const source = readFileSync(file, 'utf-8');
    expect(source).toMatch(/\bimport\s*\{[^}]*\battachmentReplyToFromMetadata\b[^}]*\}\s*from\s*['"][^'"]*attachmentReplySnapshot['"]/);
    expect(source).toMatch(/attachmentReplyTo:\s*attachmentReplyToFromMetadata\(/);
  });

  it("n'existe qu'un seul module qui décide si une citation est protégée", () => {
    // `quotedMessageIsProtected` — le prédicat que `servedQuotedMessage`
    // encapsule — ne doit pas être réimplémenté site par site : un second
    // prédicat divergerait silencieusement de la loi partagée (leçon 261).
    for (const { file } of REPLY_TO_BODY_SITES) {
      const source = readFileSync(file, 'utf-8');
      expect(source).not.toMatch(/function\s+\w*[Qq]uoted\w*[Pp]rotected/);
    }
  });
});
