import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  stickerKindOf,
  type StickerCatalogueCore,
  type StickerCatalogueLanguage,
  type StickerCatalogueLanguageDoc,
} from '../types/sticker-catalogue';
import { readStickerPackRevision, type StickerPackRevision } from '../types/sticker-pack-revision';
import { readStickerRef, stickerRefIdentity, type StickerRef } from '../types/sticker-ref';
import { stickerCombinationTable, type StickerCombination } from '../utils/sticker-combinations';
import { stickerMomentNow, type StickerMomentReading } from '../utils/sticker-moment';
import { resolveStickerPairings, type StickerHalf, type StickerPairing } from '../utils/sticker-pairing';
import {
  currentStickerPackRevisions,
  stickerCatalogueOfRevisions,
  stickerCombinationsOfRevisions,
  stickerFusionRefOf,
  stickerHalvesOfRef,
  stickerRefOfItem,
  type StickerMoodLexicon,
} from '../utils/sticker-revision-adapters';
import {
  buildStickerSearchIndex,
  searchStickers,
  stickerSemanticsIn,
  suggestStickers,
  type StickerSemanticsView,
} from '../utils/sticker-search';

type Labeled<T> = T & { readonly _label: string };
type Citation = string | { readonly manifest: string; readonly rev: number; readonly combinations?: readonly unknown[] };
type Moods = StickerCatalogueLanguageDoc['moods'];
type ExpectedDoc = Omit<StickerCatalogueLanguageDoc, 'moods'>;
type WithManifests = { readonly manifests: readonly Citation[] };
type WithLexicons = WithManifests & { readonly lexicons: readonly StickerCatalogueLanguage[] };

type SearchCase = Labeled<{
  readonly suggest?: string;
  readonly search?: string;
  readonly packs?: readonly string[];
  readonly semantics?: { readonly id: string; readonly lang: StickerCatalogueLanguage };
  readonly expected: readonly string[] | StickerSemanticsView;
}>;

type PairingMessageVector = { readonly id: string; readonly senderId: string; readonly replyToId: string | null; readonly ref: unknown };

type Vectors = {
  readonly lexicons: Readonly<Record<string, Moods>>;
  readonly manifests: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly refs: readonly Labeled<{ readonly manifest: Citation; readonly item: string; readonly expected: unknown; readonly identity: string }>[];
  readonly current: readonly Labeled<WithManifests & { readonly expected: readonly string[] }>[];
  readonly catalogue: readonly Labeled<
    WithLexicons & { readonly expected: { readonly core: StickerCatalogueCore; readonly docs: readonly ExpectedDoc[] } }
  >[];
  readonly ids: readonly Labeled<WithManifests & { readonly expected: readonly string[] }>[];
  readonly categories: readonly Labeled<
    WithLexicons & {
      readonly expected: {
        readonly of: Readonly<Record<string, string>>;
        readonly labels: Readonly<Record<string, Readonly<Record<string, string>>>>;
      };
    }
  >[];
  readonly combinations: readonly Labeled<WithManifests & { readonly expected: readonly StickerCombination[] }>[];
  readonly halves: WithManifests & { readonly cases: readonly Labeled<{ readonly ref: unknown; readonly expected: readonly StickerHalf[] }>[] };
  readonly pairing: WithManifests & {
    readonly cases: readonly Labeled<{
      readonly messages: readonly PairingMessageVector[];
      readonly expected: readonly StickerPairing[];
      readonly fusions?: Readonly<Record<string, unknown>>;
    }>[];
  };
  readonly fusion: WithManifests & {
    readonly cases: readonly Labeled<{ readonly ref: unknown; readonly key: string; readonly expected: unknown }>[];
  };
  readonly moment: WithManifests & {
    readonly cases: readonly Labeled<{ readonly reading: StickerMomentReading; readonly expected: readonly string[] }>[];
  };
  readonly search: readonly Labeled<WithLexicons & { readonly cases: readonly SearchCase[] }>[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-revision-adapters/sticker-revision-adapters.vectors.json', import.meta.url), 'utf8'),
) as Vectors;

/** Une version figée jusqu'au fond : un adaptateur qui écrirait dans ce qu'il lit lèverait. */
const deepFrozen = <T,>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFrozen);
    Object.freeze(value);
  }
  return value;
};

const manifestOf = (citation: Citation): unknown => {
  const name = typeof citation === 'string' ? citation : citation.manifest;
  const manifest = vectors.manifests[name];
  if (manifest === undefined) throw new Error(`aucun manifeste « ${name} » dans les vecteurs`);
  if (typeof citation === 'string') return manifest;
  const { rev, combinations } = citation;
  return combinations === undefined ? { ...manifest, rev } : { ...manifest, rev, combinations };
};

const revisionOf = (citation: Citation): StickerPackRevision => {
  const reading = readStickerPackRevision(manifestOf(citation));
  if (!reading.ok) throw new Error(`${JSON.stringify(citation)} refusé par le juge : ${JSON.stringify(reading.problems)}`);
  return deepFrozen(reading.revision);
};

const revisionsOf = ({ manifests }: WithManifests): readonly StickerPackRevision[] => manifests.map(revisionOf);

const lexiconsOf = ({ lexicons }: WithLexicons): readonly StickerMoodLexicon[] =>
  lexicons.map((lang) => {
    const moods = vectors.lexicons[lang];
    if (moods === undefined) throw new Error(`aucun lexique « ${lang} » dans les vecteurs`);
    return { lang, moods };
  });

const refOf = (value: unknown): StickerRef => {
  const ref = readStickerRef(value);
  if (ref === null) throw new Error(`${JSON.stringify(value)} n'est pas une référence`);
  return ref;
};

const tablesOf = (doc: StickerCatalogueLanguageDoc): readonly object[] => [doc.categories, doc.packs, doc.titles, doc.keywords];

describe('les manifestes des vecteurs', () => {
  it.each(Object.keys(vectors.manifests))('« %s » passe le juge du manifeste', (name) => {
    expect(readStickerPackRevision(manifestOf(name)).ok).toBe(true);
  });
});

describe('la référence d’un item (#23141)', () => {
  it.each(vectors.refs.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const revision = revisionOf(vector.manifest);
    const item = revision.items.find((candidate) => candidate.key === vector.item);
    if (item === undefined) throw new Error(`aucun item « ${vector.item} »`);
    const ref = stickerRefOfItem(revision, item);
    expect(ref).toEqual(vector.expected);
    expect(stickerRefIdentity(ref)).toBe(vector.identity);
    expect(readStickerRef(ref)).toEqual(ref);
  });
});

describe('une version par pack', () => {
  it.each(vectors.current.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const current = currentStickerPackRevisions(revisionsOf(vector));
    expect(current.map(({ pack, rev }) => `${pack}@${rev}`)).toEqual(vector.expected);
  });

  it('la même version passée deux fois n’entre qu’une fois, items et combinaisons compris', () => {
    const revision = revisionOf('chats-mignons');
    expect(currentStickerPackRevisions([revision, revision])).toEqual([revision]);
    expect(stickerCatalogueOfRevisions([revision, revision], []).core.count).toBe(revision.items.length);
    expect(stickerCombinationsOfRevisions([revision, revision])).toHaveLength(revision.combinations.length);
  });
});

describe('le catalogue que lisent la recherche et le moment (#23144)', () => {
  it.each(vectors.catalogue.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const lexicons = lexiconsOf(vector);
    const { core, docs } = stickerCatalogueOfRevisions(revisionsOf(vector), lexicons);
    expect(core).toEqual(vector.expected.core);
    expect(docs.map(({ moods: _moods, ...rest }) => rest)).toEqual(vector.expected.docs);
    docs.forEach((doc, i) => expect(doc.moods).toBe(lexicons[i]?.moods));
  });

  it.each(vectors.ids.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const { core } = stickerCatalogueOfRevisions(revisionsOf(vector), []);
    expect(core.stickers.map((entry) => entry.id)).toEqual(vector.expected);
  });

  it.each(vectors.categories.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const { core, docs } = stickerCatalogueOfRevisions(revisionsOf(vector), lexiconsOf(vector));
    expect(Object.fromEntries(core.stickers.map((entry) => [entry.id, entry.c]))).toEqual(vector.expected.of);
    expect(Object.fromEntries(docs.map((doc) => [doc.lang, { ...doc.categories }]))).toEqual(vector.expected.labels);
  });

  it('chaque table d’un document est sans prototype', () => {
    [...vectors.catalogue, ...vectors.categories, ...vectors.search].forEach((vector) => {
      const { docs } = stickerCatalogueOfRevisions(revisionsOf(vector), lexiconsOf(vector));
      docs.forEach((doc) => tablesOf(doc).forEach((table) => expect(Object.getPrototypeOf(table), vector._label).toBeNull()));
    });
  });

  it('un item ne se combine que s’il porte u, et aucun ne devient un Instant (#23160)', () => {
    vectors.catalogue.forEach((vector) => {
      const { core } = stickerCatalogueOfRevisions(revisionsOf(vector), []);
      core.stickers.forEach((entry) => expect(stickerKindOf(entry), entry.id).toBe(entry.u === undefined ? 'normal' : 'duo'));
    });
  });
});

describe('la table des combinaisons', () => {
  it.each(vectors.combinations.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const combinations = stickerCombinationsOfRevisions(revisionsOf(vector));
    expect(combinations).toEqual(vector.expected);
    expect(stickerCombinationTable(combinations).refused).toEqual([]);
  });
});

describe('les moitiés d’un message, lues dans la version qu’il cite', () => {
  it.each(vectors.halves.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(stickerHalvesOfRef(revisionsOf(vectors.halves), refOf(vector.ref))).toEqual(vector.expected);
  });
});

describe('l’appariement des moitiés envoyées', () => {
  it.each(vectors.pairing.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const revisions = revisionsOf(vectors.pairing);
    const messages = vector.messages.map(({ id, senderId, replyToId, ref }) => ({
      id,
      senderId,
      replyToId,
      halves: ref === null ? [] : stickerHalvesOfRef(revisions, refOf(ref)),
    }));
    const pairings = resolveStickerPairings(messages);
    expect(pairings).toEqual(vector.expected);
    const fusions = pairings.flatMap((pairing, i) => {
      const message = vector.messages[i];
      return pairing.kind !== 'fusion' || message === undefined || message.ref === null
        ? []
        : [[message.id, stickerFusionRefOf(revisions, refOf(message.ref), pairing.key)] as const];
    });
    expect(Object.fromEntries(fusions)).toEqual(vector.fusions ?? {});
  });
});

describe('le sticker entier qu’affiche une fusion', () => {
  it.each(vectors.fusion.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(stickerFusionRefOf(revisionsOf(vectors.fusion), refOf(vector.ref), vector.key)).toEqual(vector.expected);
  });
});

describe('le sticker du moment', () => {
  it.each(vectors.moment.cases.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    const { core } = stickerCatalogueOfRevisions(revisionsOf(vectors.moment), []);
    expect(stickerMomentNow(core.stickers, vector.reading).map((entry) => entry.id)).toEqual(vector.expected);
  });
});

describe('la recherche et la suggestion, nourries des manifestes', () => {
  describe.each(vectors.search.map((group) => [group._label, group] as const))('%s', (_label, group) => {
    it.each(group.cases.map((vector) => [vector._label, vector] as const))('%s', (_caseLabel, vector) => {
      const { core, docs } = stickerCatalogueOfRevisions(revisionsOf(group), lexiconsOf(group));
      const index = buildStickerSearchIndex(core, docs);
      if (vector.semantics !== undefined) {
        expect(stickerSemanticsIn(index, vector.semantics.id, vector.semantics.lang)).toEqual(vector.expected);
        return;
      }
      const options = vector.packs === undefined ? {} : { packs: new Set(vector.packs) };
      const matches =
        vector.suggest !== undefined ? suggestStickers(index, vector.suggest, options) : searchStickers(index, vector.search ?? '', options);
      expect(matches.map((match) => match.entry.id)).toEqual(vector.expected);
    });
  });
});

describe('des adaptateurs purs', () => {
  it('les mêmes versions rendent deux fois les mêmes entrées, sans rien écrire dans ce qu’ils lisent', () => {
    const revisions = revisionsOf({ manifests: ['chats-mignons', 'mee', 'chiens-fous'] });
    const lexicons = lexiconsOf({ manifests: [], lexicons: ['fr', 'en'] });
    expect(stickerCatalogueOfRevisions(revisions, lexicons)).toEqual(stickerCatalogueOfRevisions(revisions, lexicons));
    expect(stickerCombinationsOfRevisions(revisions)).toEqual(stickerCombinationsOfRevisions(revisions));
    expect(Object.isFrozen(revisions[0]?.items[0]?.meaning.keywords)).toBe(true);
  });
});
