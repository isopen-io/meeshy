/**
 * Le RETRAIT d'un message, sa garde OPTIMISTE et son verdict de course
 * (#17079).
 *
 * Ces témoins portent la règle au site qui l'énonce ; les deux transports ont
 * les leurs, et un balayage garde qu'ils passent bien par ici — un témoin posé
 * sur un seul transport ne peut pas voir que l'autre écrit en direct.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { softDeleteMessage } from '../softDeleteMessage';

const MSG_ID = '507f1f77bcf86cd799439044';
const NOW = new Date('2026-11-08T19:00:00.000Z');

/** La charge que l'appelant compose — voir le doc-comment de l'unité. */
const DATA = { translations: null, deletedAt: NOW } as const;

const client = (update: jest.Mock<any>) => ({ message: { update } });

const missingRecord = () => {
  const error: Error & { code?: string } = new Error(
    'An operation failed because it depends on one or more records that were required but not found.',
  );
  error.code = 'P2025';
  return error;
};

describe('softDeleteMessage (#17079)', () => {
  it('écrit sous la garde optimiste, et vide les traductions dans la MÊME écriture', async () => {
    const update = jest.fn<any>().mockResolvedValue({});
    const outcome = await softDeleteMessage(client(update) as never, MSG_ID, DATA);

    expect(outcome).toBe('deleted');
    expect(update).toHaveBeenCalledWith({ where: { id: MSG_ID, deletedAt: null }, data: DATA });
  });

  // #9899 — l'effacement des traductions PARTAGÉES n'est PAS ici, et c'est une
  // décision : le littéral `translations: null` vit chez l'appelant, où
  // l'effacement voisin est déjà appelé. Doubler l'effacement doublait un appel
  // RÉSEAU au translator, ce qu'un témoin de comptage du dépôt a vu
  // immédiatement. Cf. le doc-comment de l'unité.

  it('un perdant de course rend `already-deleted` au lieu de lever', async () => {
    const update = jest.fn<any>().mockRejectedValue(missingRecord());

    await expect(softDeleteMessage(client(update) as never, MSG_ID, DATA)).resolves.toBe('already-deleted');
  });

  // Le discriminant, et c'est lui qui compte : confondre une base en défaut
  // avec une course perdue ferait disparaître un retrait réellement ÉCHOUÉ
  // sous un « quelqu'un d'autre l'a fait », et l'appelant répondrait
  // « introuvable » pour un message toujours là.
  it('toute AUTRE erreur est relevée — une base en défaut n’est pas une course perdue', async () => {
    const update = jest.fn<any>().mockRejectedValue(new Error('connection reset'));

    await expect(softDeleteMessage(client(update) as never, MSG_ID, DATA)).rejects.toThrow('connection reset');
  });

  it('une erreur au code VOISIN n’est pas une course perdue non plus', async () => {
    const conflict: Error & { code?: string } = new Error('unique constraint');
    conflict.code = 'P2002';
    const update = jest.fn<any>().mockRejectedValue(conflict);

    await expect(softDeleteMessage(client(update) as never, MSG_ID, DATA)).rejects.toThrow('unique constraint');
  });
});

/**
 * La COURSE elle-même, devant un monde qui ÉVALUE la garde (#19404).
 *
 * Les témoins ci-dessus pilotent un double de `update` : ils attestent la FORME
 * de l'appel et l'interprétation de `P2025`, jamais la propriété qui compte —
 * *de deux retraits concurrents, un seul applique ses effets*. Sous un
 * `jest.fn()` qui résout toujours, les DEUX réussiraient et le témoin resterait
 * vert : c'est « un témoin de VALEUR n'atteste une clause que si son double la
 * LIT », appliqué à une clause de concurrence.
 *
 * Le monde minimal qui la lit est une ligne et son `deletedAt` : l'`update`
 * n'aboutit que si la clause `deletedAt: null` est satisfaite AU MOMENT de
 * l'écriture, et jette `P2025` sinon — ce que fait MongoDB sur un
 * `findOneAndUpdate` filtré.
 */
describe('deux retraits CONCURRENTS (#19404)', () => {
  /** Une ligne `Message` dont l'`update` respecte la clause, comme la base. */
  const monde = (initial: Date | null) => {
    const row: { deletedAt: Date | null } = { deletedAt: initial };
    const applied: Array<Date | null> = [];

    const update = async ({ where, data }: { where: { id: string; deletedAt?: null }; data: { deletedAt?: unknown } }) => {
      // Le tour se cède AVANT la clause, jamais entre elle et l'écriture : un
      // `findOneAndUpdate` filtré évalue son filtre et applique ATOMIQUEMENT.
      // Céder au milieu modélise un check-then-write que la base ne fait pas —
      // et sous ce monde-là, les deux appels gagnent même AVEC la garde, donc
      // le témoin accuserait la garde d'un défaut qui est celui du double.
      await Promise.resolve();
      const satisfait = where.deletedAt === undefined || row.deletedAt === null;
      if (!satisfait) {
        const error: Error & { code?: string } = new Error('record not found');
        error.code = 'P2025';
        throw error;
      }
      row.deletedAt = (data.deletedAt as Date | null) ?? null;
      applied.push(row.deletedAt);
      return row;
    };

    return { row, applied, client: { message: { update } } };
  };

  it('un seul gagne — l’autre apprend « déjà retiré » et n’applique AUCUN effet', async () => {
    const { applied, client } = monde(null);

    const verdicts = await Promise.all([
      softDeleteMessage(client as never, MSG_ID, DATA),
      softDeleteMessage(client as never, MSG_ID, DATA),
    ]);

    expect(verdicts.filter((v) => v === 'deleted')).toHaveLength(1);
    expect(verdicts.filter((v) => v === 'already-deleted')).toHaveLength(1);
    // La mesure qui porte la conséquence : c'est le nombre d'écritures
    // APPLIQUÉES qui décide du nombre de décréments de `$inc` et de diffusions.
    expect(applied).toHaveLength(1);
  });

  it('SANS la garde, les deux gagnent — la mutation que ce témoin nomme', async () => {
    const { applied, client } = monde(null);
    const sansGarde = async () => {
      await client.message.update({ where: { id: MSG_ID }, data: DATA });
      return 'deleted' as const;
    };

    const verdicts = await Promise.all([sansGarde(), sansGarde()]);

    expect(verdicts).toEqual(['deleted', 'deleted']);
    expect(applied).toHaveLength(2);
  });
});

/**
 * Le CLIQUET : les TROIS transports de suppression passent par le site unique.
 *
 * L'audit ne nommait que la route REST. Le transport socket — celui que deux
 * doc-comments du dépôt appellent « primaire » — portait le même trou, et un
 * témoin écrit sur un seul des deux n'aurait rien dit de l'autre. C'est la
 * forme du cycle 147 : une règle retapée à chaque transport est une règle
 * qu'un transport finira par ne pas avoir.
 *
 * ─── Et l'inventaire en comptait DEUX là où le dépôt en nomme TROIS (#19404) ──
 *
 * `routes/messages-writes.ts` — la route qu'ANDROID appelle — était ABSENT de
 * cette liste, et écrivait `deletedAt` en direct, sans garde, tout en CITANT
 * dans son commentaire la garde qu'il n'avait pas. Le dépôt comptait pourtant
 * jusqu'à trois ailleurs : `services/messaging/atRestTranslationSource.ts`
 * (« les TROIS transports de suppression écrivent `{ translations: null,
 * deletedAt }` »). Un inventaire qui dit deux là où son voisin dit trois est une
 * affirmation, et c'est celle que personne ne relit (leçon 261) : la liste se
 * CONFRONTE donc à cette énumération plutôt que d'être seulement allongée.
 *
 * ─── Et la seconde assertion ne pouvait plus TOMBER ───────────────────────────
 *
 * Elle appariait `deletedAt:\s*(new Date\(\)|now)`, une forme qu'AUCUN des
 * transports n'écrit plus : tous composent `data: { translations: null,
 * deletedAt }`, en abrégé. Un témoin qui ne peut pas tomber n'est pas un témoin
 * — et celui-ci gardait précisément l'écriture qui portait le trou.
 *
 * Le discriminant juste n'est pas une orthographe de valeur mais un geste :
 * **un appel Prisma d'écriture dont la CHARGE pose `deletedAt`.** Il voit
 * l'abrégé comme le littéral, et ne confond pas l'appel CONFORME avec un défaut
 * — `softDeleteMessage(prisma, id, { translations: null, deletedAt })` porte lui
 * aussi l'abrégé, mais ce n'est pas un appel Prisma.
 */
describe('les trois transports de suppression passent par le site unique', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const { join } = require('node:path') as typeof import('node:path');
  const SRC = join(__dirname, '..', '..', '..');

  const TRANSPORTS = [
    'routes/conversations/messages-advanced-delete.ts',
    'socketio/handlers/MessageHandler.ts',
    'routes/messages-writes.ts',
  ] as const;

  /**
   * Le QUATRIÈME écrivain de `deletedAt`, écarté avec sa raison — jamais en
   * silence.
   *
   * #19404 annonçait « le dépôt en compte trois ailleurs » en citant DEUX
   * fichiers. Mesuré : `atRestTranslationSource.ts` dit « trois transports », et
   * `messageRemovalEffects.ts` dit « QUATRE écrivains ». Les deux ont raison —
   * ils ne comptent pas la même chose, et c'est la distinction qui fixe la
   * portée de ce cliquet.
   *
   * Le balayage des messages vides de `MaintenanceService` écrit bien
   * `deletedAt`, en LOT, et sans garde optimiste. Il n'est pourtant pas de cette
   * classe, pour une raison de FOND : il n'appelle pas
   * `applyMessageRemovalEffects`, donc aucun `$inc` non idempotent ne le suit,
   * et il ne diffuse rien. Là où les trois transports DÉCRÉMENTENT, il
   * RECALCULE (`recomputeConversationLastMessageAt`) — idempotent par
   * construction, et son commentaire dit pourquoi. Une double application n'y
   * coûte qu'un horodatage avancé sur une ligne déjà retirée.
   *
   * Il est donc EXCLU, et une exclusion est une affirmation comme les autres :
   * le témoin ci-dessous vérifie qu'il n'a pas rejoint la famille en silence —
   * le jour où ce balayage appelle les effets ou diffuse, il devient un
   * transport et son absence de garde redevient le défaut de #19404.
   */
  const QUATRIEME_ECRIVAIN = 'services/MaintenanceService.ts' as const;

  const source = (file: string): string => readFileSync(join(SRC, file), 'utf8');

  /** Le corps d'un appel, lu par ÉQUILIBRAGE des parenthèses — jamais par une regex qui coupe. */
  const callBody = (text: string, from: number): string => {
    let depth = 0;
    for (let i = from; i < text.length; i += 1) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') {
        depth -= 1;
        if (depth === 0) return text.slice(from, i + 1);
      }
    }
    return text.slice(from);
  };

  /** Le corps d'un objet, lu par ÉQUILIBRAGE des accolades. */
  const braceBody = (text: string, from: number): string => {
    let depth = 0;
    for (let i = from; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') {
        depth -= 1;
        if (depth === 0) return text.slice(from, i + 1);
      }
    }
    return text.slice(from);
  };

  /**
   * La CHARGE d'un appel d'écriture — son `data:`, et rien d'autre.
   *
   * C'est le discriminant qui compte, et il a dû être resserré : juger le corps
   * ENTIER de l'appel condamnait la route d'ÉDITION du même fichier, dont le
   * `where: { id, deletedAt: null }` est précisément la garde que ce cliquet
   * existe pour exiger. **Une garde LUE et une garde ÉCRITE portent le même nom
   * de champ** ; seule leur position dans l'appel les distingue.
   */
  const writePayload = (callBodyText: string): string => {
    const m = /\bdata\s*:\s*\{/.exec(callBodyText);
    return m === null ? '' : braceBody(callBodyText, m.index + m[0].length - 1);
  };

  /** Les écritures Prisma sur `message` d'un fichier, commentaires dépouillés. */
  const prismaMessageWrites = (file: string): readonly string[] => {
    const text = source(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');

    const found: string[] = [];
    const pattern = /\.message\s*\.\s*(update|updateMany|upsert)\s*\(/g;
    for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
      found.push(callBody(text, m.index + m[0].length - 1));
    }
    return found;
  };

  it('chacun appelle `softDeleteMessage`', () => {
    const silent = TRANSPORTS.filter((file) => !source(file).includes('softDeleteMessage('));
    expect(silent).toEqual([]);
  });

  it('aucun n’écrit plus `deletedAt` en direct — c’est l’écriture qui portait le trou', () => {
    const direct = TRANSPORTS.filter((file) =>
      prismaMessageWrites(file).some((body) => /\bdeletedAt\b/.test(writePayload(body))));

    expect(direct).toEqual([]);
  });

  // La garde du cliquet lui-même : un discriminant qui ne voit plus aucune
  // charge d'écriture certifierait CONFORMES les trois transports pour la
  // mauvaise raison — « il n'y en a pas » et « aucune ne pose `deletedAt` »
  // rendent le même vert.
  it('le discriminant voit bien des charges d’écriture à juger', () => {
    const charges = TRANSPORTS.flatMap((file) => prismaMessageWrites(file))
      .map(writePayload)
      .filter((payload) => payload !== '');

    expect(charges.length).toBeGreaterThan(0);
  });

  // #19404 — la liste se confronte à ce que le dépôt COMPTE ailleurs, plutôt
  // que d'être seulement allongée.
  it('l’énumération voisine compte le même nombre de transports', () => {
    expect(source('services/messaging/atRestTranslationSource.ts')).toMatch(/trois\s+transports/i);
    expect(TRANSPORTS).toHaveLength(3);
  });

  // L'exclusion du quatrième écrivain est VÉRIFIÉE, pas supposée : ce qui la
  // justifie est qu'il n'applique aucun effet non idempotent et ne diffuse
  // rien. Le jour où l'une des deux cesse d'être vraie, il rejoint la famille —
  // et c'est ce témoin, pas une relecture, qui l'obligera à le dire.
  it('le quatrième écrivain n’applique aucun effet non idempotent et ne diffuse rien', () => {
    const text = source(QUATRIEME_ECRIVAIN);

    expect(text).toContain('deletedAt: new Date()');
    expect(text).not.toContain('applyMessageRemovalEffects(');
    expect(text).not.toContain('broadcastMessageMutation(');
    expect(text).toContain('recomputeConversationLastMessageAt(');
  });
});

/**
 * L'ORDRE du transport REST d'Android : la garde AVANT la destruction d'octets
 * (#19404).
 *
 * `softDeleteMessage` seul ne suffit pas à ce transport. Sa boucle de
 * suppression des pièces jointes fait des E/S fichier et objet, et elle
 * s'exécutait AVANT l'écriture : le perdant de la course détruisait les
 * attachements du gagnant, puis apprenait qu'il avait perdu. Les octets, eux,
 * ne reviennent pas.
 *
 * Ce témoin porte sur une propriété de SOURCE parce que c'est là qu'elle vit —
 * un témoin de route ne verrait que l'ordre d'UNE requête, jamais celui des deux.
 */
describe('le retrait REST garde avant de détruire (#19404)', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  const { join } = require('node:path') as typeof import('node:path');
  const SRC = join(__dirname, '..', '..', '..');

  /**
   * La PORTÉE est une affirmation, et celle-ci a d'abord été fausse : lire les
   * positions sur le FICHIER entier comparait le `softDeleteMessage` du retrait
   * aux `applyMessageRemovalEffects` et `broadcastMessageMutation` de la route
   * d'ÉDITION, trois cents lignes plus haut — le témoin tombait en nommant un
   * ordre qui n'existe pas. Il se porte donc sur le CORPS du gestionnaire de
   * `DELETE /messages/:messageId`, borné par l'enregistrement suivant.
   */
  const handlerBody = (): string => {
    const file = readFileSync(join(SRC, 'routes/messages-writes.ts'), 'utf8');
    const start = file.indexOf('fastify.delete<');
    expect(start).toBeGreaterThan(-1);
    const next = file.indexOf('fastify.', file.indexOf('>(', start));
    return next > start ? file.slice(start, next) : file.slice(start);
  };

  const text = handlerBody();

  it('la garde optimiste précède la boucle de suppression des pièces jointes', () => {
    const guard = text.indexOf('softDeleteMessage(');
    const destruction = text.indexOf('attachmentService.deleteAttachment(');

    expect(guard).toBeGreaterThan(-1);
    expect(destruction).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(destruction);
  });

  it('le perdant répond « introuvable » et n’applique AUCUN effet', () => {
    const guard = text.indexOf('softDeleteMessage(');
    const effets = text.indexOf('applyMessageRemovalEffects(');
    const diffusion = text.indexOf('broadcastMessageMutation(');

    expect(guard).toBeLessThan(effets);
    expect(guard).toBeLessThan(diffusion);
    expect(text.slice(guard, effets)).toContain("code: 'MESSAGE_NOT_FOUND'");
  });
});
