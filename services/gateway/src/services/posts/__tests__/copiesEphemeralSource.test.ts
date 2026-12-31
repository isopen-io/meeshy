/**
 * LA COPIE D'UNE SOURCE ÉPHÉMÈRE SE DIT PAR UN DRAPEAU QUI NE NOMME PERSONNE.
 *
 * `PostService.repostPost` recopie les octets ENTIERS des médias et la scène
 * d'une story sous l'auteur qui republie, et pose `snapshotAuthorId` = l'auteur
 * d'origine. 21 h plus tard, `detachReposts` efface `repostOfId` : la copie ne
 * se distingue plus, sur le fil, d'une œuvre propre de celui qui a republié —
 * et son Kernel lui ouvrait les fichiers BRUTS d'une scène qui n'est pas la
 * sienne (recadrage et coupe ne sont que des bornes).
 *
 * La passerelle sert donc `copiesEphemeralSource: true` au premier niveau et
 * dans `repostOf`, jamais l'identifiant : absent vaut faux, ce qui garde les
 * anciens clients et les anciennes lignes intacts.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { withMentions } from '../postReferences';
import { postScalarSelect } from '../postIncludes';
import { WIRE_BROADCAST } from '../storyEffectsV3';

const ORIGINE = '65f000000000000000000a01';
const RELAYEUR = '65f000000000000000000b02';

const author = (id: string) => ({ id, username: id, displayName: id, avatar: null });

const copie = (snapshotAuthorId: string | null) => ({
  id: 'p-copie',
  type: 'POST',
  authorId: RELAYEUR,
  author: author(RELAYEUR),
  repostOfId: null,
  originalRepostOfId: null,
  snapshotAuthorId,
  postMentions: [],
});

const repartageDeLaCopie = () => ({
  id: 'p-tiers',
  type: 'POST',
  authorId: 'tiers',
  author: author('tiers'),
  repostOfId: 'p-copie',
  postMentions: [],
  repostOf: { id: 'p-copie', type: 'POST', author: author(RELAYEUR), snapshotAuthorId: ORIGINE, media: [] },
});

describe('copiesEphemeralSource — le marqueur de copie servi sans identité', () => {
  it('test_postScalarSelect_readsTheSnapshotColumn_toDecideTheMarker', () => {
    expect(postScalarSelect).toHaveProperty('snapshotAuthorId', true);
  });

  it('test_postScalarSelect_readsTheSnapshotList_toDecideTheMarker_14279', () => {
    expect(postScalarSelect).toHaveProperty('snapshotAuthorIds', true);
  });

  it('test_withMentions_detachedCopy_servesTheFlagAndNeverTheOriginAuthor', () => {
    const served = withMentions(copie(ORIGINE)) as Record<string, unknown>;
    expect(served.copiesEphemeralSource).toBe(true);
    expect(served).not.toHaveProperty('snapshotAuthorId');
    expect(JSON.stringify(served)).not.toContain(ORIGINE);
  });

  it('test_withMentions_ownWork_omitsTheFlag', () => {
    const served = withMentions(copie(null)) as Record<string, unknown>;
    expect(served).not.toHaveProperty('copiesEphemeralSource');
    expect(served).not.toHaveProperty('snapshotAuthorId');
  });

  it('test_withMentions_repostOfACopy_flagsTheSource_withoutItsOriginAuthor', () => {
    const served = withMentions(repartageDeLaCopie()) as { repostOf: Record<string, unknown> };
    expect(served.repostOf.copiesEphemeralSource).toBe(true);
    expect(JSON.stringify(served)).not.toContain(ORIGINE);
  });

  it('test_withMentions_broadcast_keepsTheSourceDecisionColumn_andStillFlags', () => {
    const composed = withMentions(repartageDeLaCopie(), WIRE_BROADCAST) as { repostOf: Record<string, unknown> };
    expect(composed.repostOf.snapshotAuthorId).toBe(ORIGINE);
    expect(composed.repostOf.copiesEphemeralSource).toBe(true);
  });

  it('test_withMentions_broadcast_neverCarriesTheTopLevelColumn', () => {
    const composed = withMentions(copie(ORIGINE), WIRE_BROADCAST) as Record<string, unknown>;
    expect(composed).not.toHaveProperty('snapshotAuthorId');
    expect(composed.copiesEphemeralSource).toBe(true);
  });

  it('test_withMentions_ownStoryRepostedByItsAuthor_isNotACopy', () => {
    const served = withMentions({ ...copie(RELAYEUR) }) as Record<string, unknown>;
    expect(served).not.toHaveProperty('copiesEphemeralSource');
    expect(served).not.toHaveProperty('snapshotAuthorId');
  });

  it('test_withMentions_repostOfMyOwnRepost_sourceIsNotACopy', () => {
    const row = repartageDeLaCopie();
    const served = withMentions({ ...row, repostOf: { ...row.repostOf, snapshotAuthorId: RELAYEUR } }) as { repostOf: Record<string, unknown> };
    expect(served.repostOf).not.toHaveProperty('copiesEphemeralSource');
  });

  it('test_withMentions_copyWithoutAKnownAuthor_staysFlagged', () => {
    const { authorId: _a, author: _b, ...anonymous } = copie(ORIGINE);
    const served = withMentions(anonymous) as Record<string, unknown>;
    expect(served.copiesEphemeralSource).toBe(true);
  });

  it('test_withMentions_servedTwice_keepsTheFlag', () => {
    const twice = withMentions(withMentions(copie(ORIGINE))) as Record<string, unknown>;
    expect(twice.copiesEphemeralSource).toBe(true);
  });
});

describe('copiesEphemeralSource — la liste des auteurs portés (#14279)', () => {
  const copieListe = (snapshotAuthorIds: readonly string[]) => ({
    ...copie(null), snapshotAuthorId: undefined, snapshotAuthorIds,
  });

  it('test_withMentions_listOnlyOther_servesTheFlagAndNeverTheList', () => {
    const served = withMentions(copieListe([ORIGINE])) as Record<string, unknown>;
    expect(served.copiesEphemeralSource).toBe(true);
    expect(served).not.toHaveProperty('snapshotAuthorIds');
    expect(JSON.stringify(served)).not.toContain(ORIGINE);
  });

  it('test_withMentions_repostOfListOnlyCopy_flagsTheSource_withoutItsList', () => {
    const row = repartageDeLaCopie();
    const served = withMentions({
      ...row,
      repostOf: { ...row.repostOf, snapshotAuthorId: undefined, snapshotAuthorIds: [ORIGINE, RELAYEUR] },
    }) as { repostOf: Record<string, unknown> };
    expect(served.repostOf.copiesEphemeralSource).toBe(true);
    expect(served.repostOf).not.toHaveProperty('snapshotAuthorIds');
    expect(JSON.stringify(served)).not.toContain(ORIGINE);
  });

  it('test_withMentions_broadcast_keepsTheListDecisionColumn_inTheSource_only', () => {
    const row = repartageDeLaCopie();
    const composed = withMentions(
      { ...row, repostOf: { ...row.repostOf, snapshotAuthorId: undefined, snapshotAuthorIds: [ORIGINE] } },
      WIRE_BROADCAST,
    ) as { repostOf: Record<string, unknown> };
    expect(composed.repostOf.snapshotAuthorIds).toEqual([ORIGINE]);
    expect(composed.repostOf.copiesEphemeralSource).toBe(true);
  });

  it('test_withMentions_listOnlySelf_isNotACopy', () => {
    const served = withMentions(copieListe([RELAYEUR])) as Record<string, unknown>;
    expect(served).not.toHaveProperty('copiesEphemeralSource');
    expect(served).not.toHaveProperty('snapshotAuthorIds');
  });

  it('test_withMentions_listOnlyTopLevel_neverLeaksOnBroadcast', () => {
    const composed = withMentions(copieListe([ORIGINE]), WIRE_BROADCAST) as Record<string, unknown>;
    expect(composed).not.toHaveProperty('snapshotAuthorIds');
    expect(composed.copiesEphemeralSource).toBe(true);
  });
});
