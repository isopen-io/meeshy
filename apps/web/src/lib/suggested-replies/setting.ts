/**
 * LE RÉGLAGE DES RÉPONSES SUGGÉRÉES (#22911, D4 #22886) — `message.suggestedRepliesEnabled`,
 * le réglage synchronisé du COMPTE. Pas encore lu, absent d'un cache d'avant le réglage, ou
 * servi par un serveur qui l'ignore, il vaut ACTIVÉ ; seul un `false` servi les éteint.
 *
 * Ce module reste SANS IMPORT (#26795) : la garde #22905 interdit à tout fichier nommé
 * « suggested-replies » de citer `@/lib/api/*`. La lecture du cache des préférences vit
 * dans `@/lib/api/app-preferences-live.ts`, qui appelle cette fonction PURE ; la barre du
 * fil (`ThreadComposerChrome`) la lit là et passe `enabled` par `SuggestedRepliesSource`.
 */
export const suggestedRepliesEnabledIn = (preferences: { readonly suggestedRepliesEnabled?: boolean } | undefined): boolean =>
  preferences?.suggestedRepliesEnabled !== false;
