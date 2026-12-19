/**
 * #24775 — la diffusion d'une publication ne transporte ses compteurs de
 * LECTURE (vues, impressions, ouvertures, ventilations) que vers la salle de
 * son AUTEUR. Les amis, la salle de la publication et ses spectateurs
 * reçoivent la même charge, chaque compteur de lecture à 0 : la clé reste
 * (les trois clients REMPLACENT la publication par la charge reçue), la valeur
 * ne dit plus rien.
 *
 * Les charges de diffusion sont composées en `WIRE_BROADCAST` : la décision
 * par destinataire appartient à `emitPostToAudience`, comme pour la liste
 * d'audience (#7407).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SocialEventsHandler } from '../SocialEventsHandler';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const AUTEUR = 'auteur-24775';
const AMI = 'ami-24775';
const EXCLU = 'exclu-24775';
const SPECTATEUR = 'spectateur-24775';
const POST_ID = '507f191e810c19729de84775';

type Emission = { readonly salles: readonly string[]; readonly sauf: readonly string[]; readonly evenement: string; readonly charge: Record<string, any> };

function fauxIo() {
  const emissions: Emission[] = [];
  const liste = (r: string | readonly string[]) => (Array.isArray(r) ? [...r] : [r as string]);
  const operateur = (salles: readonly string[], sauf: readonly string[]): any => ({
    to: (r: string | string[]) => operateur([...salles, ...liste(r)], sauf),
    except: (r: string | string[]) => operateur(salles, [...sauf, ...liste(r)]),
    emit: (evenement: string, data: unknown) => {
      emissions.push({ salles, sauf, evenement, charge: JSON.parse(JSON.stringify(data)) });
      return true;
    },
  });
  return { io: { to: (r: string | string[]) => operateur(liste(r), []) }, emissions };
}

/** Ce qu'un socket reçoit, selon les salles où il se tient. */
function recuPar(emissions: readonly Emission[], sallesDuSocket: readonly string[]): Emission[] {
  return emissions.filter((e) =>
    e.salles.some((s) => sallesDuSocket.includes(s)) && !e.sauf.some((s) => sallesDuSocket.includes(s)),
  );
}

function monter() {
  const prisma = {
    userRelation: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
    friendRequest: {
      findMany: jest.fn(async () => [
        { senderId: AUTEUR, receiverId: AMI },
        { senderId: EXCLU, receiverId: AUTEUR },
      ]),
    },
    user: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
  } as unknown as PrismaClient;
  const { io, emissions } = fauxIo();
  return { handler: new SocialEventsHandler({ io: io as any, prisma }), emissions };
}

function publicationRestreinte(extra: Record<string, unknown> = {}): any {
  return {
    id: POST_ID,
    authorId: AUTEUR,
    type: 'POST',
    visibility: 'EXCEPT',
    visibilityUserIds: [EXCLU],
    repostOfId: null,
    content: 'Pas pour tout le monde',
    ...extra,
  };
}

const SOCKET_AUTEUR = [`feed:${AUTEUR}`, `post:${POST_ID}`];
const SOCKET_AMI = [`feed:${AMI}`, `post:${POST_ID}`];
const SOCKET_SPECTATEUR = [`post:${POST_ID}`];

const cle = (evenement: string) => (evenement.startsWith('story') ? 'story' : evenement.startsWith('status') ? 'status' : 'post');

const VUES = { viewCount: 41, impressionCount: 120, uniqueViewCount: 30, postOpenCount: 9, viewCountByProvenance: { direct: 6 } };
const MUETTES = { viewCount: 0, impressionCount: 0, uniqueViewCount: 0, postOpenCount: 0, viewCountByProvenance: {} };

describe('#24775 — la diffusion ne transporte les compteurs de lecture que vers l’auteur', () => {
  const diffusions: ReadonlyArray<readonly [string, string, (h: SocialEventsHandler, p: any) => Promise<void>]> = [
    ['post:created', 'POST', (h, p) => h.broadcastPostCreated(p, AUTEUR)],
    ['post:updated', 'POST', (h, p) => h.broadcastPostUpdated(p, AUTEUR)],
    ['story:created', 'STORY', (h, p) => h.broadcastStoryCreated(p, AUTEUR)],
    ['story:updated', 'STORY', (h, p) => h.broadcastStoryUpdated(p, AUTEUR)],
    ['status:created', 'STATUS', (h, p) => h.broadcastStatusCreated(p, AUTEUR)],
    ['status:updated', 'STATUS', (h, p) => h.broadcastStatusUpdated(p, AUTEUR)],
  ];

  it.each(diffusions)('%s : l’ami reçoit la publication avec chaque compteur de lecture à zéro, et l’engagement public intact', async (evenement, type, diffuser) => {
    const { handler, emissions } = monter();

    await diffuser(handler, publicationRestreinte({ type, ...VUES, likeCount: 4 }));

    const recues = recuPar(emissions, SOCKET_AMI);
    expect(recues.map((e) => e.evenement)).toEqual([evenement]);
    expect(recues[0].charge[cle(evenement)]).toMatchObject({ ...MUETTES, likeCount: 4 });
  });

  it.each(diffusions)('%s : l’auteur reçoit ses compteurs tels quels', async (evenement, type, diffuser) => {
    const { handler, emissions } = monter();

    await diffuser(handler, publicationRestreinte({ type, ...VUES }));

    const recues = recuPar(emissions, SOCKET_AUTEUR);
    expect(recues.map((e) => e.evenement)).toEqual([evenement]);
    expect(recues[0].charge[cle(evenement)]).toMatchObject(VUES);
  });

  it('post:updated : le spectateur de la salle de la publication reçoit les compteurs à zéro', async () => {
    const { handler, emissions } = monter();

    await handler.broadcastPostUpdated(publicationRestreinte(VUES), AUTEUR);

    const recues = recuPar(emissions, SOCKET_SPECTATEUR);
    expect(recues).toHaveLength(1);
    expect(recues[0].charge.post).toMatchObject(MUETTES);
  });

  it('post:reposted : le republieur lit ses compteurs, jamais ceux de l’original imbriqué', async () => {
    const { handler, emissions } = monter();
    const republication = publicationRestreinte({
      ...VUES,
      repostOfId: '507f191e810c19729de80000',
      repostOf: { id: '507f191e810c19729de80000', author: { id: AMI }, ...VUES },
    });

    await handler.broadcastPostReposted({ originalPostId: '507f191e810c19729de80000', repost: republication } as any, AUTEUR);

    const parAuteur = recuPar(emissions, SOCKET_AUTEUR);
    const parAmi = recuPar(emissions, SOCKET_AMI);
    expect(parAuteur[0].charge.repost).toMatchObject({ ...VUES, repostOf: MUETTES });
    expect(parAmi[0].charge.repost).toMatchObject(MUETTES);
  });
});
