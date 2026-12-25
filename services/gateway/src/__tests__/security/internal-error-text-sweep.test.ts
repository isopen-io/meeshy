/**
 * Le cliquet du #24770 : aucun 500 de la passerelle ne sert le texte d'une
 * exception interne.
 *
 * Un 500 dit « je ne m'attendais pas à ça ». Le `message` de l'exception qui
 * l'a provoqué n'a donc pas été écrit pour un client : c'est un chemin disque,
 * une contrainte Prisma, une adresse ZMQ, la phrase d'une bibliothèque. Le
 * servir publie l'intérieur du serveur dans une charge HTTP.
 *
 * ## L'inventaire DÉCLARE un rôle, il ne reporte aucune dette
 *
 * Les VINGT-HUIT sites qui fuyaient sont corrigés — ils servent un libellé
 * fixe, et le journal garde le détail. Ce qui reste dans
 * `TEXTES_NON_LITTERAUX` n'est pas une dette : ce sont les sites dont la forme
 * échappe au balayage (un paramètre de garde partagée, le champ d'un résultat
 * de service, un statut variable) et dont la RÉSOLUTION est écrite ici, une
 * par ligne. « Décidé sûr » et « pas encore instruit » ne sont pas la même
 * phrase, et un inventaire unique les confondrait ; aucune entrée ci-dessous
 * ne porte d'issue, parce qu'aucune ne porte de dette.
 *
 * Une entrée EN TROP ⇒ un site neuf sert un texte que le balayage ne sait pas
 * juger : lui donner un libellé fixe, ou écrire sa résolution. Une entrée EN
 * MOINS ⇒ un site a été resserré, et retirer sa ligne fait partie du
 * correctif. La clé est `fichier|canal|expression`, jamais un numéro de ligne :
 * une clé de ligne dérive à la première édition et transforme le cliquet en
 * bruit.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { join } from 'path';

import { isFixedLabel, scanInternalErrorTexts, sweepInternalErrorTexts } from './internal-error-text-sweep';

const SRC_DIR = join(__dirname, '..', '..');

/**
 * Les textes de 500 que le balayage ne peut pas juger, et pourquoi chacun est
 * SÛR. La raison est une affirmation comme les autres : elle se vérifie en
 * ouvrant le site, jamais en lisant la colonne de gauche.
 */
const TEXTES_NON_LITTERAUX: ReadonlyArray<{ readonly cle: string; readonly raison: string }> = [
  {
    cle: "middleware/authorize.ts|error|message",
    raison:
      "`refuser(reply, code: 401 | 403, message)` — le TYPE du paramètre interdit 500. " +
      'Le balayage ne lit pas les types, donc il rapporte ; aucun 500 ne sort de cette porte.',
  },
  {
    cle: "routes/admin/game-seasons.ts|message|message ?? error",
    raison:
      "`fail(reply, status: number, error, message?)` sert ce que ses appelants passent. " +
      'Les vingt-deux appels du fichier passent un littéral, une entrée de `REFUSAL_MESSAGES` ' +
      "(table fixe) ou `result.reason` (union de littéraux) — jamais un `error.message`.",
  },
  {
    cle: "routes/admin/packs-registry.ts|message|message ?? error",
    raison: 'Même garde partagée que `game-seasons.ts`, mêmes appelants littéraux.',
  },
  {
    cle: "routes/admin/user-bans.ts|message|message",
    raison:
      "Le raccourci ES6 `{ message }` de `rendreErreur(fastify, reply, error, message)` : " +
      "`message` est un PARAMÈTRE, et les trois appels du fichier passent un littéral " +
      "(« Failed to ban user », « Failed to lift ban », « Failed to list bans »). Ces deux " +
      "sites-ci n'étaient pas dans l'inventaire de la première version : le balayage ne " +
      "voyait pas le raccourci, donc il ne les publiait même pas.",
  },
  {
    cle: "routes/admin/users-write.ts|message|message",
    raison:
      "Même forme, même garde partagée : quatre appels, quatre littéraux (« Failed to update " +
      "user », « … security settings », « … verifications », « … consents »).",
  },
  {
    cle: "routes/attachments/translation.ts|error|result.errorCode",
    raison:
      "Le statut est un ternaire sur `result.errorCode` qui rend 404, 403, 501 ou 400 — " +
      "jamais 500. Le balayage rapporte parce que le statut est une variable, pas un littéral.",
  },
  {
    cle: "routes/attachments/translation.ts|message|result.error",
    raison: 'Même site, même ternaire sans 500. `result.error` est le refus écrit par le service.',
  },
  {
    cle: "routes/auth/magic-link.ts|error|result.error",
    raison:
      "Servi sous `result.reason === 'error'` seulement, et cette branche a UN producteur : " +
      "`panne` dans `services/auth/email-proof.service.ts`, dont le texte est le libellé fixe " +
      "« Erreur lors de la vérification. ».",
  },
  {
    cle: "routes/call-error-reply.ts|error|fallback",
    raison:
      "`sendCallError` ne sert le texte de l'erreur que derrière un code déclaré, donc hors du 500. " +
      "Ici c'est le message de repli, une chaîne littérale écrite par chacun des six appelants (`calls-lifecycle.ts`, `calls-consultation.ts`).",
  },
  {
    cle: "routes/conversations/receipts.ts|error|servi",
    raison:
      "`servi` est un paramètre de `guarded()`, le `try/catch` des SEPT portes d'accusé écrit " +
      'une fois. Ses sept montages passent chacun un littéral français.',
  },
  {
    cle: "routes/pack-routes.ts|error|options.internalErrorMessage",
    raison:
      '`internalErrorMessage` est un champ de la fabrique `packRouteGuard`, déclaré ' +
      '`readonly … : string` et alimenté par un littéral chez chacun de ses appelants.',
  },
  {
    cle:
      'routes/translation.ts|message|`Translation service test failed - no result available ' +
      '(messageId: ${handleResult.messageId})`',
    raison:
      "Un gabarit INTERPOLÉ, donc rapporté : le balayage ne juge pas ce qu'une interpolation " +
      "transporte. Ici elle transporte l'identifiant du message que l'appelant vient lui-même " +
      "de faire créer par sa requête — aucune exception n'y entre.",
  },
  {
    cle: 'routes/voice/analysis.ts|error|error.code',
    raison:
      "La branche `error instanceof AudioTranslateError` d'`errorResponse` : une erreur TYPÉE " +
      "du produit, dont le code et la phrase sont écrits par l'application pour son client. " +
      "La branche d'en dessous — l'exception INATTENDUE — a été resserrée par ce lot.",
  },
  {
    cle: 'routes/voice/analysis.ts|message|error.message',
    raison: 'Même branche typée que ci-dessus.',
  },
  {
    cle: 'server.ts|error|parserRefusal.error',
    raison:
      "`contentTypeParserErrorResponse` rend une entrée de `REFUS_DU_PARSEUR`, table FIXE " +
      'indexée par le code du parseur (415, 400, 413) — jamais 500, jamais un texte d’exception.',
  },
  {
    cle: 'server.ts|message|parserRefusal.message',
    raison: 'Même table fixe.',
  },
  {
    cle: 'server.ts|error|rateRefusal.error',
    raison:
      '`rateLimitRefusalResponse` rend `null` dès que `error instanceof Error` ET dès que ' +
      '`statusCode !== 429` : par construction elle ne voit que l’objet nu de @fastify/rate-limit, ' +
      'jamais une exception, et son statut n’est jamais 500.',
  },
  {
    cle: 'server.ts|message|rateRefusal.message',
    raison: 'Même garde `instanceof Error` + `statusCode === 429`.',
  },
];

describe('balayage — aucun 500 ne sert le texte d’une exception', () => {
  it('ne trouve que les textes dont la résolution est écrite', () => {
    const actual = sweepInternalErrorTexts(SRC_DIR).map((s) => `${s.file}|${s.channel}|${s.expression}`);

    expect([...actual].sort()).toEqual([...TEXTES_NON_LITTERAUX.map((e) => e.cle)].sort());
  });

  it('balaie un corpus SUBSTANTIEL — un balayage vide rendrait zéro fuite', () => {
    const judged = sweepInternalErrorTexts(SRC_DIR);
    const anyProducer = scanInternalErrorTexts(
      `sendInternalError(reply, probe);`,
      'probe.ts'
    );

    expect(judged.length).toBeGreaterThan(0);
    expect(anyProducer).toHaveLength(1);
  });
});

describe('balayage — ce qu’il discrimine', () => {
  it('rapporte la forme que le relevé de l’issue cherchait', () => {
    const source = `sendInternalError(reply, error.message || 'Voice analysis failed');`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([
      { file: 'x.ts', line: 1, channel: 'error', expression: "error.message || 'Voice analysis failed'" },
    ]);
  });

  it('rapporte la forme qui a l’air GARDÉE, que ce relevé manquait', () => {
    const source = `sendInternalError(reply, error instanceof Error ? error.message : 'Nope');`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([
      { file: 'x.ts', line: 1, channel: 'error', expression: "error instanceof Error ? error.message : 'Nope'" },
    ]);
  });

  it('voit le canal `message`, que l’issue ne nomme pas', () => {
    const source = `sendInternalError(reply, 'FETCH_ERROR', { message: error.message || 'Failed' });`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([
      { file: 'x.ts', line: 1, channel: 'message', expression: "error.message || 'Failed'" },
    ]);
  });

  it('rapporte les DEUX canaux d’un même appel quand les deux fuient', () => {
    const source = `sendInternalError(reply, error.message, { message: error.message });`;

    expect(scanInternalErrorTexts(source, 'x.ts').map((s) => s.channel)).toEqual(['error', 'message']);
  });

  it('résout une variable locale, que nul grep ancré sur l’appel ne voit', () => {
    const source = [
      `const errorMessage = error instanceof Error ? error.message : 'Unknown error';`,
      `return sendInternalError(reply, errorMessage);`,
    ].join('\n');

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([
      { file: 'x.ts', line: 2, channel: 'error', expression: 'errorMessage' },
    ]);
  });

  it('absout une variable locale qui tient un libellé FIXE', () => {
    const source = [`const servi = 'Upload failed';`, `return sendInternalError(reply, servi);`].join('\n');

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([]);
  });

  it('voit la porte BRUTE, qui ne passe par aucun producteur', () => {
    const source = `reply.status(500).send({ success: false, error: error.message });`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([
      { file: 'x.ts', line: 1, channel: 'error', expression: 'error.message' },
    ]);
  });

  it('rapporte une porte brute au statut VARIABLE au lieu de la supposer innocente', () => {
    const source = `reply.status(statusCode).send({ success: false, message: texte });`;

    expect(scanInternalErrorTexts(source, 'x.ts').map((s) => s.channel)).toEqual(['message']);
  });

  it('laisse passer un 4xx brut : ce lot porte sur le 500', () => {
    const source = `reply.status(400).send({ success: false, error: error.message });`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([]);
  });

  it('laisse passer un `sendError` dont le statut n’est pas 500', () => {
    const source = `sendError(reply, 503, error.message, { code: error.code });`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([]);
  });

  it('laisse passer un libellé fixe, apostrophe échappée comprise', () => {
    const source = `sendInternalError(reply, 'Erreur lors de l\\'envoi de l\\'email');`;

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([]);
  });

  it('ne compte pas un appel cité dans un COMMENTAIRE', () => {
    const source = [
      `// sendInternalError(reply, error.message);`,
      `sendInternalError(reply, 'Upload failed');`,
    ].join('\n');

    expect(scanInternalErrorTexts(source, 'x.ts')).toEqual([]);
  });
});

describe('le libellé fixe — la liste est BLANCHE', () => {
  it('reconnaît les trois formes de littéral', () => {
    expect(isFixedLabel("'Upload failed'")).toBe(true);
    expect(isFixedLabel('"Upload failed"')).toBe(true);
    expect(isFixedLabel('`Upload failed`')).toBe(true);
  });

  it('refuse un gabarit INTERPOLÉ — elle ne juge pas ce qu’une interpolation transporte', () => {
    expect(isFixedLabel('`Upload failed: ${error.message}`')).toBe(false);
  });

  it('refuse une concaténation, même de deux littéraux', () => {
    expect(isFixedLabel("'Upload' + ' failed'")).toBe(false);
  });
});
