import type { RelationLevel } from '@meeshy/shared/types/relation';
import { isCityCircle } from '@meeshy/shared/utils/profile-city';

/**
 * CE QUE LA PASSERELLE SERT POUR LA VITRINE (#19342, #19337) — la voix, la ville, les langues, le fuseau.
 *
 * Un champ absent, vide ou d'un autre type reste ABSENT : la fiche n'invente rien et ne dit pas « privée »
 * d'une voix dont le serveur n'a rien dit. Chaque porte a son filtre côté passerelle (`own-voice.ts`,
 * `own-city.ts`, `public-profile.ts`) ; ce module ne juge aucun accès.
 */

type Wire = Readonly<Record<string, unknown>>;

export type ServedVoice = {
  readonly voicePublic?: boolean;
  readonly voiceSampleUrl?: string;
  readonly voiceSampleDurationMs?: number;
};

export type OwnVitrineFields = ServedVoice & { readonly city?: string; readonly cityCircle?: RelationLevel };

export type PublicVitrineFields = ServedVoice & {
  readonly city?: string;
  readonly timezone?: string;
  readonly languages?: readonly string[];
};

const wireOf = (raw: unknown): Wire => (typeof raw === 'object' && raw !== null ? (raw as Wire) : {});

const textOf = (value: unknown): string | undefined => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? undefined : text;
};

const durationOf = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

const present = <T extends object>(fields: T): { readonly [K in keyof T]?: Exclude<T[K], undefined> } =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as { readonly [K in keyof T]?: Exclude<T[K], undefined> };

const sampleOf = (wire: Wire) => {
  const voiceSampleUrl = textOf(wire.voiceSampleUrl);
  return { voiceSampleUrl, voiceSampleDurationMs: voiceSampleUrl === undefined ? undefined : durationOf(wire.voiceSampleDurationMs) };
};

/** Ma ville et ma voix, publique ou non : la lecture de soi est la seule à servir un échantillon privé. */
export function ownVitrineFieldsOf(raw: unknown): OwnVitrineFields {
  const wire = wireOf(raw);
  return present({
    city: textOf(wire.city),
    cityCircle: isCityCircle(wire.cityCircle) ? wire.cityCircle : undefined,
    voicePublic: typeof wire.voicePublic === 'boolean' ? wire.voicePublic : undefined,
    ...sampleOf(wire),
  });
}

/** La vitrine d'un autre. Un échantillon sans `voicePublic: true` ne passe pas, et `cityCircle` (son réglage) n'entre jamais. */
export function publicVitrineFieldsOf(raw: unknown): PublicVitrineFields {
  const wire = wireOf(raw);
  const languages = Array.isArray(wire.languages) ? wire.languages.flatMap((code) => textOf(code) ?? []) : [];
  return present({
    ...(wire.voicePublic === true ? { voicePublic: true, ...sampleOf(wire) } : {}),
    city: textOf(wire.city),
    timezone: textOf(wire.timezone),
    languages: languages.length === 0 ? undefined : languages,
  });
}

const OWN_KEYS = ['city', 'cityCircle', 'voicePublic', 'voiceSampleUrl', 'voiceSampleDurationMs'] as const satisfies readonly (keyof OwnVitrineFields)[];

/** Seule `GET /me` compose ces champs : la réponse d'un `PATCH` qui n'en sert AUCUN garde ceux du cache. */
export function keepOwnVitrine<T extends OwnVitrineFields>(served: T, held: OwnVitrineFields | undefined): T {
  if (held === undefined || OWN_KEYS.some((key) => served[key] !== undefined)) return served;
  return { ...served, ...present(Object.fromEntries(OWN_KEYS.map((key) => [key, held[key]]))) };
}

/**
 * Un instantané `profile:updated` (#19399) posé sur ce que le cache tient : une clé PRÉSENTE remplace, `null` y veut
 * dire effacé ; une clé absente (serveur d'avant, écriture qui n'y touche pas) ne dit rien et garde la sienne.
 */
export function overOwnVitrine(held: OwnVitrineFields, snapshot: Wire): OwnVitrineFields {
  const said = OWN_KEYS.filter((key) => snapshot[key] !== undefined);
  const kept = Object.fromEntries(OWN_KEYS.filter((key) => !said.includes(key)).map((key) => [key, held[key]]));
  return { ...present<OwnVitrineFields>(kept), ...ownVitrineFieldsOf(snapshot) };
}
