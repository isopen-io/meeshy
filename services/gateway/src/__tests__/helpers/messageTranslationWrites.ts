/**
 * Ce que MongoDB rend à `MessageTranslationStore`, pour les doubles de test (#26467).
 * Le comportement réel de la commande est prouvé par `translationOnArrival.mongo.test.ts`.
 */
export const messageFound = (senderId?: string) => ({ ok: 1, value: senderId ? { senderId: { $oid: senderId } } : {} });

export const MESSAGE_GONE = { ok: 1, value: null } as const;

type TranslationCommand = {
  readonly update: readonly [{ readonly $set: { readonly translations: { readonly $mergeObjects: readonly [string, Record<string, { readonly $mergeObjects: readonly [{ readonly $literal: object }, object] }>] } } }];
};

/** Les traductions qu'une commande ÉMISE écrit, langue par langue. */
export const translationsWrittenBy = (command: unknown): Record<string, Record<string, unknown>> => {
  const [, languages] = (command as TranslationCommand).update[0].$set.translations.$mergeObjects;
  return Object.fromEntries(Object.entries(languages).map(([language, merged]) => [language, { ...merged.$mergeObjects[0].$literal }]));
};
