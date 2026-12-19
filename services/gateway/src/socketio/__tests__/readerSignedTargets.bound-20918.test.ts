/**
 * #20918 — `readerSignedTargets` lisait ses participants SANS `take` : une
 * lecture NUE (#4165) sur le chemin qui compose les adresses SIGNÉES par
 * lecteur d'une pièce protégée (#9646).
 *
 * Les quatre témoins exercent les quatre propriétés que ses pairs ont et qu'il
 * n'avait pas, et le DOUBLE est le partagé — celui qui refuse une lecture sans
 * borne. C'est lui qui rend le rouge : la lecture nue ne « rend pas trop de
 * lignes », elle est REFUSÉE, exactement comme elle l'a été au témoin de #20906
 * qui a signalé le défaut.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { readSigningKeys, readerFileUrlSigner } from '../../services/attachments/readerFileSignature';
import { protectionOfFullMessageRow, readerSignedPlan, readerSignedTargets } from '../readerSignedDelivery';

const SIGNING_KEY = Buffer.alloc(32, 7).toString('base64');
// `readerSignedPlan` lit sa clé dans l'ENVIRONNEMENT (`readerFileUrlSignerFromEnv`) :
// sans elle le signeur est nul, et la fonction rend `null` — le témoin du plan
// mesurerait alors l'absence de clé, pas le verdict.
process.env.ATTACHMENT_URL_SIGNING_KEY = SIGNING_KEY;

const KEYS = readSigningKeys({ ATTACHMENT_URL_SIGNING_KEY: SIGNING_KEY });
const NOW = new Date('2026-11-29T12:00:00.000Z');
const SIGNER = readerFileUrlSigner({ keys: KEYS, now: NOW });
const CONVERSATION = 'dddddddddddddddddddddd01';

const PROTECTED = protectionOfFullMessageRow({ isViewOnce: true, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE });
const ATTACHMENTS = [
  { id: 'aaaaaaaaaaaaaaaaaaaaaaa1', fileUrl: '2026/11/x/photo.jpg', thumbnailUrl: null, isViewOnce: false, isBlurred: false, effectFlags: 0 },
];

/** Une ligne VIVANTE : active, `bannedAt` absent (jamais `null` posé à la main). */
const live = (n: number) => ({
  id: `cccccccccccccccccccccc${String(n).padStart(2, '0')}`,
  userId: `bbbbbbbbbbbbbbbbbbbbbb${String(n).padStart(2, '0')}`,
  conversationId: CONVERSATION,
  isActive: true,
});

const noLinks = { findMany: async () => [] };

const ask = (participant: unknown, cap?: number) =>
  readerSignedTargets(
    { participant, conversationShareLink: noLinks } as never,
    {
      conversationId: CONVERSATION,
      message: PROTECTED,
      attachments: ATTACHMENTS,
      signer: SIGNER,
      now: NOW,
      ...(cap === undefined ? {} : { cap }),
    },
  );

describe('readerSignedTargets — la lecture est BORNÉE comme celle de ses pairs (#20918)', () => {
  it('passe le double PARTAGÉ, qui refuse toute lecture de participants sans `take`', async () => {
    const table = liveParticipantTable([live(1), live(2)]);

    const scan = await ask(table);

    expect(scan?.targets.map((target) => target.participantId)).toEqual([live(1).id, live(2).id]);
    expect(scan?.complete).toBe(true);
    expect(typeof table.lastArgs()?.take).toBe('number');
  });

  it('demande `cap + 1` — la sonde qui distingue une audience PLEINE d`une audience tronquée', async () => {
    const table = liveParticipantTable([live(1), live(2), live(3)]);

    await ask(table, 2);

    expect(table.lastArgs()?.take).toBe(3);
  });

  it('nomme ce qu`elle a vu et DIT qu`elle n`a pas tout vu quand la borne est atteinte', async () => {
    const table = liveParticipantTable([live(1), live(2), live(3)]);

    const scan = await ask(table, 2);

    // La troncature SOUS-adresse : deux lecteurs servis, le troisième perdu en
    // direct. Elle ne rend jamais `null` — ce serait une diffusion de room,
    // donc l'adresse NUE d'une pièce établie comme protégée.
    expect(scan?.targets).toHaveLength(2);
    expect(scan?.complete).toBe(false);
  });

  it('le PLAN porte le verdict — un appelant peut lire qu`il n`a pas tout adressé', async () => {
    const table = liveParticipantTable([live(1), live(2)]);

    const full = await readerSignedPlan({ participant: table, conversationShareLink: noLinks } as never, {
      conversationId: CONVERSATION,
      message: { isViewOnce: true, effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE },
      attachments: ATTACHMENTS,
    });

    // Le champ existe sur le PLAN, pas seulement sur la lecture : c'est la
    // forme sous laquelle les six appelants du plan peuvent le lire, et celle
    // que son site journalise. Un verdict qu'aucun porteur ne transporte ne
    // serait lu par personne (cycle 122).
    expect(full?.complete).toBe(true);
    expect(full?.targets).toHaveLength(2);
  });

  it('LAISSE LEVER une lecture tombée — une panne n`est pas une audience vide (#16965, #17026)', async () => {
    const boom = new Error('replica set unreachable');
    const table = liveParticipantTable([live(1)], {
      onRead: () => {
        throw boom;
      },
    });

    await expect(ask(table)).rejects.toBe(boom);
  });
});
