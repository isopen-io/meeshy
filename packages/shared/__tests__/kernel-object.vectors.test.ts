import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { paddedKeptManifestSize, readKernelKept, type KernelFolder } from '../types/kernel-kept';
import {
  kernelContentDigest,
  kernelObjectOf,
  kernelPartDigest,
  sameVersion,
  supersededBy,
  type KernelObjectLine,
  type KernelObjectReading,
} from '../types/kernel-object';

type Part = { readonly octet: number; readonly longueur: number };
type Manifest = { readonly folder: KernelFolder; readonly json: string; readonly partCount: number; readonly contentDigest?: string };
type Line = Manifest & { readonly id: string; readonly clientItemId: string; readonly openedBy?: 'dek:' | 'dek-deposited:' | 'depositSeal' };
type Vectors = {
  readonly digests: readonly { readonly label: string; readonly parts: readonly Part[]; readonly partDigestsHex: readonly string[]; readonly digest: string }[];
  readonly refusedDigests: readonly { readonly label: string; readonly partDigestsHex: readonly string[] }[];
  readonly objects: readonly (Manifest & { readonly label: string; readonly expected: Pick<KernelObjectReading, 'object' | 'mark' | 'whole'> | null })[];
  readonly versions: readonly { readonly label: string; readonly a: string; readonly b: string; readonly same: boolean }[];
  readonly superseded: readonly { readonly label: string; readonly lines: readonly Line[]; readonly cedes: Readonly<Record<string, string>> }[];
  readonly padded: { readonly json: string; readonly jsonBytes: number; readonly paddedBytes: number; readonly object: string };
};

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const vectors: Vectors = JSON.parse(readFileSync(path('../fixtures/kernel-object.vectors.json'), 'utf8'));
const labelled = <T extends { readonly label: string }>(list: readonly T[]) => list.map((vector) => [vector.label, vector] as const);

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const hex = (value: Uint8Array) => Buffer.from(value).toString('hex');
const permutations = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  items.length < 2 ? [items] : items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));

const opened = ({ id, clientItemId, folder, openedBy, ...manifest }: Line): KernelObjectLine => ({
  id, clientItemId, folder, withCode: openedBy === undefined ? undefined : openedBy === 'dek:', reading: kernelObjectOf({ folder, ...manifest }),
});
const messageBody = (json: string) => {
  const reading = readKernelKept(json, 1);
  if (reading.state !== 'ok' || reading.kind !== 'message') throw new Error('le vecteur doit être un message lisible');
  return reading.body;
};

it('le fichier de vecteurs est celui que rend son générateur', () => {
  expect(() => execFileSync('node', [path('../scripts/generate-kernel-object-vectors.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
});

describe("l'empreinte d'un média se calcule part par part (#26485)", () => {
  it.each(labelled(vectors.digests))('%s', async (_label, { parts, partDigestsHex, digest }) => {
    const partDigests = await Promise.all(parts.map(({ octet, longueur }) => kernelPartDigest(new Uint8Array(longueur).fill(octet))));

    expect(partDigests.map(hex)).toEqual(partDigestsHex);
    expect(await kernelContentDigest(partDigests)).toBe(digest);
  });

  it('chaque contenu différent a son empreinte', () => {
    expect(new Set(vectors.digests.map(({ digest }) => digest)).size).toBe(vectors.digests.length);
  });

  it.each(labelled(vectors.refusedDigests))('refuse %s', async (_label, { partDigestsHex }) => {
    await expect(kernelContentDigest(partDigestsHex.map(bytes))).rejects.toThrow(TypeError);
  });

  it('refuse une part de plus de 7 Mio : un autre découpage donnerait une autre empreinte', async () => {
    await expect(kernelPartDigest(new Uint8Array(7 * 1024 * 1024 + 1))).rejects.toThrow(TypeError);
  });

  it("la loi se charge dans un navigateur : elle n'importe que le contrat des gardés", () => {
    const source = readFileSync(path('../types/kernel-object.ts'), 'utf8');
    expect([...source.matchAll(/(?:from|import\(?)\s*'([^']+)'/g)].map(([, module]) => module)).toEqual(['./kernel-kept.js']);
  });
});

describe('un élément a une seule identité, et sa marque se vérifie', () => {
  it.each(labelled(vectors.objects))('%s', (_label, { expected, label: _name, ...input }) => {
    const reading = kernelObjectOf(input);

    expect(reading && { object: reading.object, mark: reading.mark, whole: reading.whole }).toEqual(expected);
  });

  it('un manifeste marqué se lit comme avant avec le lecteur actuel', () => {
    const marked = vectors.objects.filter(({ folder, json }) => folder === 'KEPT' && json.includes('"object":'));
    expect(marked.length).toBeGreaterThan(10);
    marked.forEach(({ json, partCount }) => {
      const { object: _object, ...before } = JSON.parse(json);
      expect(readKernelKept(json, partCount)).toEqual(readKernelKept(JSON.stringify(before), partCount));
    });
  });

  it('un signet marqué tient dans 8 Kio, marque comptée', () => {
    const { json, jsonBytes, paddedBytes, object } = vectors.padded;
    expect(paddedKeptManifestSize(jsonBytes)).toBe(paddedBytes);
    expect(Buffer.byteLength(json)).toBe(paddedBytes);
    expect(readKernelKept(json, 1).state).toBe('ok');
    expect(kernelObjectOf({ folder: 'KEPT', json, partCount: 1 })).toMatchObject({ object, mark: 'held', whole: true });
  });
});

describe('deux gardes du même message sont-elles la même version', () => {
  it.each(labelled(vectors.versions))('%s', (_label, { a, b, same }) => {
    expect(sameVersion(messageBody(a), messageBody(b))).toBe(same);
    expect(sameVersion(messageBody(b), messageBody(a))).toBe(same);
  });

  it('un lien ou un média n’a qu’une version, jamais celle d’un message', () => {
    const body = messageBody(vectors.versions[0]!.a);
    expect(sameVersion(null, null)).toBe(true);
    expect(sameVersion(null, body)).toBe(false);
    expect(sameVersion(body, null)).toBe(false);
  });
});

describe('la ligne qui cède est la même quel que soit l’ordre de lecture', () => {
  it.each(labelled(vectors.superseded))('%s', (_label, { lines, cedes }) => {
    permutations(lines.map(opened)).forEach((order) => {
      const verdicts = order.flatMap((line) => {
        const survivor = supersededBy(line, order);
        return survivor === null ? [] : [[line.id, survivor.id]];
      });
      expect(Object.fromEntries(verdicts)).toEqual(cedes);
    });
  });

  it('la ligne désignée ne cède jamais elle-même', () => {
    vectors.superseded.forEach(({ lines }) => {
      const list = lines.map(opened);
      list.map((line) => supersededBy(line, list)).forEach((survivor) => {
        if (survivor !== null) expect(supersededBy(survivor, list)).toBeNull();
      });
    });
  });

  /** L'un ne comprend pas une marque ou ignore une origine que l'autre connaît : à eux deux, ils ne retirent jamais tout. */
  it('deux appareils qui ne savent pas la même chose gardent toujours une copie', () => {
    const template = opened(vectors.superseded.find(({ label }) => label === 'une seule ligne, marquée')!.lines[0]!);
    const reading = template.reading!;
    type View = { readonly withCode: boolean | undefined; readonly mark: KernelObjectReading['mark'] };
    const pairsOf = <T>(views: readonly T[]) => views.flatMap((first) => views.map((second) => [first, second] as const));
    const kinds = [true, false].flatMap((withCode) => {
      const known = (mark: View['mark']): readonly View[] => [{ withCode, mark }, { withCode: undefined, mark }];
      return [...pairsOf(known('absent')), ...pairsOf([...known('held'), ...known('doubtful')])];
    });
    const sets = kinds.flatMap((a) => kinds.map((b) => [a, b]));

    sets.forEach((set) => {
      const removed = ([0, 1] as const).flatMap((device) => {
        const lines = set.map((views, index): KernelObjectLine => ({
          ...template, id: `64f0c0ffee0000000000010${index}`, clientItemId: `item-${index}`, withCode: views[device].withCode, reading: { ...reading, mark: views[device].mark },
        }));
        return lines.filter((line) => supersededBy(line, lines) !== null).map(({ id }) => id);
      });
      expect(new Set(removed).size).toBeLessThan(set.length);
    });
  });
});

it('un manifeste de 1 Mio se juge sans lever', () => {
  const json = JSON.stringify({ name: 'a\\"'.repeat(50_000), mimeType: 'image/jpeg', plainSize: 1, addedAt: 1, thumbnail: 'A'.repeat(700_000) });
  expect(kernelObjectOf({ folder: 'IMAGE', json, partCount: 1, contentDigest: 'A'.repeat(43) })?.mark).toBe('absent');
  expect(kernelObjectOf({ folder: 'IMAGE', json: '['.repeat(500_000), partCount: 1, contentDigest: 'A'.repeat(43) })).toBeNull();
});
