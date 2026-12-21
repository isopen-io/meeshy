/**
 * UNE MESSAGERIE N'EST JAMAIS LISIBLE AVANT D'AVOIR ÉTÉ JUGÉE (#21241).
 *
 * `handleAttachments` liait d'abord les pièces, puis jugeait les messageries.
 * Entre les deux écritures, une pièce déclarée `voicemail` était déjà liée avec
 * la nature et l'appel **DEMANDÉS par l'expéditeur**, non encore jugés : une
 * lecture REST tombée dans cette fenêtre servait `audioKind: 'voicemail'` et un
 * `voicemailCallId` que l'expéditeur avait choisi — un identifiant qui NOMME un
 * appel — et aucun événement ne corrigeait ensuite le cache du client.
 *
 * LA FORME RETENUE : lier au DÉFAUT SÛR, puis PROMOUVOIR. Avant la liaison, les
 * candidates sont ramenées à `audioKind: 'voice', voicemailCallId: null` — le
 * défaut que porte déjà l'état d'avant-liaison — et la demande qu'elles
 * portaient est gardée EN MÉMOIRE. Le jugement promeut la seule admise, après
 * la liaison. Pendant la fenêtre, une lecture voit `voice` parce que c'est
 * l'état ÉCRIT, pas parce qu'un champ serait caché.
 *
 * Deux formes avaient été instruites et écartées :
 *   (a) juger AVANT la liaison en rescopant la rétrogradation — l'écriture
 *       perdrait sa borne `messageId` et porterait sur des identifiants fournis
 *       par l'appelant ; sûr seulement en reportant `unsetOrNull('messageId')`,
 *       la clause que la liaison applique elle-même ;
 *   (b) un champ « nature demandée » jamais servi — un champ de plus au schéma,
 *       et une seconde source de vérité sur la même question.
 *
 * La forme retenue ne touche NI la réservation conditionnelle de l'appel
 * (`CallSession.voicemailMessageId`, donc « deux envois concurrents ne gagnent
 * pas tous deux » et le rejeu du même message sont inchangés), NI le schéma.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { neutralizeVoicemailCandidates } from '../voicemailAdmission';
import { MESSAGE_ATTACHMENT_ORDER } from '../../attachments/attachmentOrder';

const CALL_ID = '65a1b2c3d4e5f60718293a4b';
const SAFE_DEFAULT = { audioKind: 'voice', voicemailCallId: null };
const UNLINKED = { OR: [{ messageId: null }, { messageId: { isSet: false } }] };

const fake = (pieces: ReadonlyArray<{ id: string; voicemailCallId: string | null }>) => {
  const updateMany = jest.fn(async (_args: unknown) => ({ count: pieces.length }));
  const findMany = jest.fn(async (_args: unknown) => pieces);
  return { prisma: { messageAttachment: { findMany, updateMany } }, findMany, updateMany };
};

describe('les candidates d’une messagerie sont neutralisées AVANT la liaison (#21241)', () => {
  it('ne lit que les pièces de l’appelant déclarées `voicemail` et NON ENCORE LIÉES, dans l’ordre du composeur', async () => {
    const f = fake([{ id: 'att-1', voicemailCallId: CALL_ID }]);

    await neutralizeVoicemailCandidates(f.prisma as never, { attachmentIds: ['att-1', 'att-2'] });

    expect(f.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['att-1', 'att-2'] }, audioKind: 'voicemail', ...UNLINKED },
      select: { id: true, voicemailCallId: true },
      orderBy: MESSAGE_ATTACHMENT_ORDER,
    });
  });

  it('les écrit au défaut SÛR, sous la même borne de non-liaison, et rend la demande qu’elles portaient', async () => {
    const f = fake([
      { id: 'att-1', voicemailCallId: CALL_ID },
      { id: 'att-2', voicemailCallId: null },
    ]);

    const candidates = await neutralizeVoicemailCandidates(f.prisma as never, { attachmentIds: ['att-1', 'att-2'] });

    expect(f.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['att-1', 'att-2'] }, audioKind: 'voicemail', ...UNLINKED },
      data: SAFE_DEFAULT,
    });
    expect(candidates).toEqual([
      { id: 'att-1', voicemailCallId: CALL_ID },
      { id: 'att-2', voicemailCallId: null },
    ]);
  });

  it('n’écrit rien quand aucune pièce n’est déclarée `voicemail` — le cas de presque tous les envois', async () => {
    const f = fake([]);

    const candidates = await neutralizeVoicemailCandidates(f.prisma as never, { attachmentIds: ['att-1'] });

    expect(candidates).toEqual([]);
    expect(f.updateMany).not.toHaveBeenCalled();
  });

  it('ne lit rien du tout sans pièce à lier', async () => {
    const f = fake([]);

    expect(await neutralizeVoicemailCandidates(f.prisma as never, { attachmentIds: [] })).toEqual([]);
    expect(f.findMany).not.toHaveBeenCalled();
  });

  it('ne lève jamais : une neutralisation en échec dégrade vers le comportement d’avant le lot', async () => {
    const f = fake([{ id: 'att-1', voicemailCallId: CALL_ID }]);
    f.updateMany.mockRejectedValueOnce(new Error('mongo down') as never);

    // Rendre `[]` serait PIRE que de rendre les candidates : le jugement
    // n'admettrait plus rien, donc une messagerie légitime deviendrait un vocal
    // ordinaire à chaque accroc. La dégradation est MONOTONE — on retombe sur
    // l'état d'avant #21241, fenêtre comprise — et elle est journalisée.
    await expect(
      neutralizeVoicemailCandidates(f.prisma as never, { attachmentIds: ['att-1'] })
    ).resolves.toEqual([{ id: 'att-1', voicemailCallId: CALL_ID }]);
  });
});

/**
 * LE CÂBLAGE, et ce que ce témoin ne prouve PAS.
 *
 * Ce qu'il prouve : le processeur neutralise AVANT de lier, et remet les
 * candidates au jugement. Un lot qui remettrait la neutralisation après la
 * liaison, ou qui l'oublierait, le fait tomber.
 *
 * Ce qu'il ne prouve pas : le comportement. C'est un balayage de source, pas
 * une exécution — les deux `describe` au-dessus attestent la loi, là où elle
 * vit.
 *
 * Et la STRUCTURE en dit plus que ce témoin : `candidates` est REQUIS dans
 * `VoicemailSettlementInput`, donc un appelant qui oublie la neutralisation ne
 * peut passer qu'une liste vide — aucune messagerie n'est alors admise. La
 * feature se perd BRUYAMMENT au lieu de rouvrir la fenêtre en silence.
 */
describe('le processeur neutralise avant de lier (#21241)', () => {
  const source = readFileSync(join(__dirname, '../MessageProcessor.ts'), 'utf8');

  it('appelle la neutralisation, la liaison, puis le jugement — dans cet ordre', () => {
    const neutralisation = source.indexOf('await neutralizeVoicemailCandidates(this.prisma');
    const liaison = source.indexOf('await this.attachmentService.associateAttachmentsToMessage(data.attachmentIds');
    const jugement = source.indexOf('await settleVoicemailAttachments(this.prisma');

    expect(neutralisation).toBeGreaterThan(-1);
    expect(liaison).toBeGreaterThan(neutralisation);
    expect(jugement).toBeGreaterThan(liaison);
  });

  it('remet les candidates au jugement, plutôt que de le laisser les relire', () => {
    expect(source).toContain('candidates: voicemailCandidates');
  });
});
