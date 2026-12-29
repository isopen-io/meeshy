/**
 * @jest-environment node
 *
 * Le journal masque les valeurs personnelles de son CONTEXTE (`utils/logger-enhanced.ts`), jamais celles du texte. Une
 * adresse, un numéro ou une adresse IP écrits dans la phrase partent donc en clair, dans une copie que l'effacement d'un
 * compte n'atteint pas. Elles se passent en contexte, ou enveloppées par `utils/log-redaction.ts`.
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../..');
const LOG_CALL = /\b(?:\w*[lL]ogger|log|console)\.(?:info|warn|error|debug|trace)\(\s*`((?:[^`\\]|\\.)*)`/g;
const INTERPOLATION = /\$\{([^{}]*)\}/g;
const PERSONAL = /(?:^|\.)(?:\w*[pP]honeNumber|\w*[eE]mail|ipAddress|\w*[uU]sername)$/;

const personalValuesInLogText = (source: string): string[] =>
  [...source.matchAll(LOG_CALL)].flatMap(([, text]) =>
    [...text.matchAll(INTERPOLATION)].map(([, expression]) => expression.trim()).filter((expression) => PERSONAL.test(expression)),
  );

const productionFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });

/** Comptes d'exploitation semés par la configuration, jamais une personne inscrite. */
const SEEDED_ACCOUNTS_ONLY = ['services/InitService.ts', 'services/world/worldConversation.ts'];

describe('aucune valeur personnelle dans le TEXTE d’une ligne de journal', () => {
  it('le détecteur voit la forme fautive et laisse passer les deux formes saines', () => {
    expect(personalValuesInLogText('logger.info(`envoi à ${user.email} depuis ${ipAddress}`)')).toEqual(['user.email', 'ipAddress']);
    expect(personalValuesInLogText('logger.info(`envoi à ${redactEmailForLog(user.email)}`)')).toEqual([]);
    expect(personalValuesInLogText("logger.info('envoi', { email: user.email })")).toEqual([]);
  });

  it('aucun fichier de production n’en écrit', () => {
    const files = productionFiles(SRC);
    const offenders = files.flatMap((file) => {
      const relative = path.relative(SRC, file).split(path.sep).join('/');
      if (SEEDED_ACCOUNTS_ONLY.includes(relative)) return [];
      return personalValuesInLogText(readFileSync(file, 'utf8')).map((expression) => `${relative}: ${expression}`);
    });

    expect(files.length).toBeGreaterThan(1000);
    expect(offenders).toEqual([]);
  });
});
