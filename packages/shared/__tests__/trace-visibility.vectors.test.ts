import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TRACE_KINDS,
  TRACE_PREFERENCE_KEY,
  ghostModePrivacyPatch,
  resolveTraceVisibility,
  sharesTrace,
  traceGhostState,
  tracePreferencePatch,
  type StoredTracePreferences,
  type TraceGhostState,
  type TraceKind,
  type TracePreferenceKey,
  type TraceVisibilityInput,
} from '../utils/trace-visibility';
import { PrivacyPreferenceSchema } from '../types/preferences/privacy';

type Shares = Record<TraceKind, boolean>;

type Vectors = {
  kinds: TraceKind[];
  preferenceKeys: Record<TraceKind, TracePreferenceKey>;
  sharing: Array<{ _label: string; stored: StoredTracePreferences; shares: Shares; ghostState: TraceGhostState }>;
  toggle: Array<{
    _label: string;
    stored: StoredTracePreferences;
    kind: TraceKind;
    shares: boolean;
    expected: Partial<Record<TracePreferenceKey, boolean>>;
    sharesAfter: Shares;
    ghostStateAfter: TraceGhostState;
  }>;
  ghostPatch: Array<{
    _label: string;
    stored: StoredTracePreferences;
    on: boolean;
    expected: Record<TracePreferenceKey, boolean>;
    sharesAfter: Shares;
    ghostStateAfter: TraceGhostState;
  }>;
  reciprocity: Array<TraceVisibilityInput & { visible: boolean }>;
};

const vectors = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/trace-visibility.vectors.json'), 'utf8')
) as Vectors;

const sharesOf = (stored: StoredTracePreferences): Shares =>
  Object.fromEntries(TRACE_KINDS.map((kind) => [kind, sharesTrace(stored, kind)])) as Shares;

describe('trace-visibility.vectors.json — la table rejouée par chaque miroir de la loi des traces', () => {
  it('nomme les six traces et leurs clés, dans l ordre de la loi', () => {
    expect(vectors.kinds).toEqual([...TRACE_KINDS]);
    expect(vectors.preferenceKeys).toEqual(TRACE_PREFERENCE_KEY);
  });

  it('porte assez de cas pour que chaque héritage y figure', () => {
    expect(vectors.sharing.length).toBeGreaterThanOrEqual(18);
    expect(vectors.toggle.length).toBeGreaterThanOrEqual(13);
    expect(vectors.ghostPatch.length).toBeGreaterThanOrEqual(6);
    expect(vectors.reciprocity).toHaveLength(32);
  });

  it.each(vectors.sharing.map((v) => [v._label, v] as const))('partage — %s', (_label, v) => {
    expect(sharesOf(v.stored)).toEqual(v.shares);
    expect(traceGhostState(v.stored)).toBe(v.ghostState);
  });

  it.each(vectors.toggle.map((v) => [v._label, v] as const))('réglage — %s', (_label, v) => {
    const patch = tracePreferencePatch(v.kind, v.shares, v.stored);
    expect(patch).toEqual(v.expected);
    expect(PrivacyPreferenceSchema.strict().safeParse(patch).success).toBe(true);
    const after = { ...v.stored, ...patch };
    expect(sharesOf(after)).toEqual(v.sharesAfter);
    expect(traceGhostState(after)).toBe(v.ghostStateAfter);
  });

  it('un réglage allumé partage sa trace, quel que soit le document de départ', () => {
    const offenders = vectors.sharing.flatMap((v) =>
      TRACE_KINDS.filter((kind) => {
        const after = { ...v.stored, ...tracePreferencePatch(kind, true, v.stored) };
        return !sharesTrace(after, kind);
      }).map((kind) => `${v._label} · ${kind}`)
    );
    expect(offenders).toEqual([]);
  });

  it.each(vectors.ghostPatch.map((v) => [v._label, v] as const))('interrupteur — %s', (_label, v) => {
    const patch = ghostModePrivacyPatch(v.on, v.stored);
    expect(patch).toEqual(v.expected);
    expect(PrivacyPreferenceSchema.strict().safeParse(patch).success).toBe(true);
    const after = { ...v.stored, ...patch };
    expect(sharesOf(after)).toEqual(v.sharesAfter);
    expect(traceGhostState(after)).toBe(v.ghostStateAfter);
  });

  it('éteindre ne rouvre pas la présence en conversation de qui a coupé son statut en ligne (#25149)', () => {
    const stored: StoredTracePreferences = { showOnlineStatus: false };
    const after = { ...stored, ...ghostModePrivacyPatch(true, stored) };
    const back = { ...after, ...ghostModePrivacyPatch(false, after) };
    expect(sharesTrace(back, 'conversationPresence')).toBe(false);
    expect(traceGhostState(back)).toBe('partial');
  });

  it.each(vectors.reciprocity.map((v) => [JSON.stringify(v), v] as const))('réciprocité — %s', (_label, v) => {
    const { visible, ...input } = v;
    expect(resolveTraceVisibility(input)).toBe(visible);
  });
});
