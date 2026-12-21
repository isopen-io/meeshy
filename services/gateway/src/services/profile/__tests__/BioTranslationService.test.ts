/**
 * #19395 — la bio part au translator vers le Prisme d'un lecteur, et la traduction
 * revient se ranger sur la ligne de son auteur, étiquetée du hachage de la bio.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { EventEmitter } from 'events';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

import { BIO_ANNOUNCE_WINDOW_S, BioTranslationService, coalescingBioAnnounce } from '../BioTranslationService';
import { bioSourceHash } from '../bioTranslation';

const AUTEUR = '507f1f77bcf86cd799439011';
const BIO = 'Je suis une designeuse et je vis à Lyon.';

const monter = (bioActuelle: string | null = BIO) => {
  const zmq = Object.assign(new EventEmitter(), { translateToMultipleLanguages: jest.fn<any>(async () => 'task-1') });
  const prisma = {
    user: { findUnique: jest.fn<any>(async () => (bioActuelle === null ? null : { bio: bioActuelle })) },
    $runCommandRaw: jest.fn<any>(async () => ({ ok: 1, n: 1 })),
  };
  const annonce = jest.fn<any>();
  const service = BioTranslationService.init(prisma as never, zmq as never, annonce);
  return { zmq, prisma, annonce, service };
};
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('#19395 — traduire la bio vers le Prisme d’un lecteur', () => {
  it('envoie la bio aux langues demandées, sous une cible qui porte le hachage de la bio', async () => {
    const { zmq, service } = monter();
    await service.trigger({ userId: AUTEUR, bio: BIO, source: 'fr', targets: ['it'] });
    const [texte, source, cibles, cible] = zmq.translateToMultipleLanguages.mock.calls[0] as unknown[];
    expect([texte, source, cibles]).toEqual([BIO, 'fr', ['it']]);
    expect(cible).toBe(`user-bio:${AUTEUR}:${bioSourceHash(BIO)}`);
  });

  it('range la traduction revenue sur l’utilisateur, avec le hachage de la bio traduite, puis annonce', async () => {
    const { zmq, prisma, annonce } = monter();
    zmq.emit('translationCompleted', {
      type: 'translation_completed', taskId: 't', targetLanguage: 'it', timestamp: 0,
      result: { messageId: `user-bio:${AUTEUR}:${bioSourceHash(BIO)}`, translatedText: 'Sono una designer.', translatorModel: 'nllb', confidenceScore: 0.9 },
    });
    await flush();
    const commande = JSON.stringify(prisma.$runCommandRaw.mock.calls[0][0]);
    expect(commande).toContain('"update":"User"');
    expect(commande).toContain('bioTranslations');
    expect(commande).toContain('Sono una designer.');
    expect(commande).toContain(bioSourceHash(BIO));
    expect(annonce).toHaveBeenCalledWith(AUTEUR);
  });

  it('n’écrit la traduction que sur la bio qu’elle traduit : la garde voyage dans le filtre de l’écriture', async () => {
    const { zmq, prisma } = monter();
    zmq.emit('translationCompleted', {
      type: 'translation_completed', taskId: 't', targetLanguage: 'it', timestamp: 0,
      result: { messageId: `user-bio:${AUTEUR}:${bioSourceHash(BIO)}`, translatedText: 'Sono una designer.' },
    });
    await flush();
    const [{ updates: [{ q }] }] = prisma.$runCommandRaw.mock.calls[0] as [{ updates: [{ q: Record<string, unknown> }] }];
    expect(q).toEqual({ _id: { $oid: AUTEUR }, bio: BIO });
  });

  it('une traduction revenue APRÈS un changement de bio n’écrase rien et n’annonce rien', async () => {
    const { zmq, prisma, annonce } = monter('Nouvelle bio, réécrite pendant la traduction.');
    zmq.emit('translationCompleted', {
      type: 'translation_completed', taskId: 't', targetLanguage: 'it', timestamp: 0,
      result: { messageId: `user-bio:${AUTEUR}:${bioSourceHash(BIO)}`, translatedText: 'Sono una designer.' },
    });
    await flush();
    expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
    expect(annonce).not.toHaveBeenCalled();
  });

  it('ignore les traductions d’une autre famille', async () => {
    const { zmq, prisma } = monter();
    zmq.emit('translationCompleted', {
      type: 'translation_completed', taskId: 't', targetLanguage: 'it', timestamp: 0,
      result: { messageId: `friend-request:${AUTEUR}`, translatedText: 'x' },
    });
    await flush();
    expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
  });

  it('refuse une langue malformée avant de bâtir le chemin de champ', async () => {
    const { zmq, prisma } = monter();
    zmq.emit('translationCompleted', {
      type: 'translation_completed', taskId: 't', targetLanguage: 'a.b$x', timestamp: 0,
      result: { messageId: `user-bio:${AUTEUR}:${bioSourceHash(BIO)}`, translatedText: 'x' },
    });
    await flush();
    expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
  });
});

describe('#24912 — les langues d’une même bio s’annoncent EN UNE FOIS', () => {
  const monde = (opts: { claimFails?: boolean } = {}) => {
    const claimed = new Set<string>();
    const scheduled: Array<{ run: () => void; ms: number }> = [];
    const announced: string[] = [];
    const annonce = coalescingBioAnnounce({
      claim: async (key) => {
        if (opts.claimFails) throw new Error('redis down');
        if (claimed.has(key)) return false;
        claimed.add(key);
        return true;
      },
      announce: (userId) => announced.push(userId),
      later: (run, ms) => scheduled.push({ run, ms }),
    });
    return { annonce, scheduled, announced };
  };

  it('trois langues revenues dans la fenêtre font UNE annonce, à la fin de la fenêtre — chaque lecteur recompose sa fiche une fois', async () => {
    const { annonce, scheduled, announced } = monde();
    annonce(AUTEUR);
    annonce(AUTEUR);
    annonce(AUTEUR);
    await flush();
    expect(announced).toEqual([]);
    expect(scheduled.map(({ ms }) => ms)).toEqual([BIO_ANNOUNCE_WINDOW_S * 1000]);
    scheduled[0].run();
    expect(announced).toEqual([AUTEUR]);
  });

  it('deux sujets ne se retiennent pas l’un l’autre', async () => {
    const { annonce, scheduled, announced } = monde();
    annonce(AUTEUR);
    annonce('507f1f77bcf86cd799439099');
    await flush();
    scheduled.forEach(({ run }) => run());
    expect(announced).toEqual([AUTEUR, '507f1f77bcf86cd799439099']);
  });

  it('un verrou injoignable n’éteint pas l’annonce : elle part aussitôt, comme avant le regroupement', async () => {
    const { annonce, scheduled, announced } = monde({ claimFails: true });
    annonce(AUTEUR);
    await flush();
    expect(scheduled).toEqual([]);
    expect(announced).toEqual([AUTEUR]);
  });
});
