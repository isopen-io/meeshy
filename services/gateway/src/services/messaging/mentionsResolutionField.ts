import type { ResolvedMentions } from './messageMentions';

/**
 * **LE FAIT « LES MENTIONS N'ONT PAS PU ÊTRE ÉTABLIES », SUR L'ACCUSÉ** — les
 * deux formes de fil qui expriment les TROIS états du contrat (#23639).
 *
 * Pourquoi ce module existe. #23587 a fermé le côté serveur : une liste de
 * mentionnables illisible n'établit plus rien et ne détruit plus les mentions
 * d'un message édité. **Mais l'abstention est SILENCIEUSE** — l'auteur voit son
 * message partir, et rien ne lui dit que son `@Alice Dupont` n'a atteint
 * personne. Le seul signal est une ABSENCE de surlignage, et une absence n'est
 * pas un message : le web met la réponse en cache (`staleTime: Infinity`).
 *
 * ─── LES TROIS ÉTATS, ET CE QUE CHACUN ORDONNE ──────────────────────────────
 *
 * | ce que l'accusé porte | phrase | le client |
 * |---|---|---|
 * | `validatedMentions: [...]`, pas de marqueur | j'ai calculé : voici | écrit |
 * | `validatedMentions: []`, pas de marqueur | j'ai calculé : aucune | efface |
 * | `mentionsUnresolved: true` | **je n'ai pas pu calculer** | garde, et le DIT à l'auteur |
 * | ni l'un ni l'autre | muet (serveur d'avant #23639) | garde |
 *
 * **Le destinataire est l'AUTEUR SEUL**, donc ce champ vit sur l'ACCUSÉ — la
 * réponse REST et l'ack socket — et jamais sur la diffusion : un lecteur tiers
 * n'a rien à faire d'une mention non résolue, et la diffuser la lui
 * apprendrait.
 *
 * ─── POURQUOI UN CHAMP NEUF, ET NON UNE FORME ÉLARGIE ───────────────────────
 *
 * Faire de `validatedMentions` un type somme exprimerait les trois états d'un
 * seul champ — et **ferait échouer le décodage chez tout client livré**. Le
 * dépôt a déjà payé ce prix : *un décodeur strict rend l'élargissement plus
 * cher que le nom neuf* (cycle 128, `UserPreferencesReorderedEventData`). Un
 * champ ADDITIF est ignoré par les clients livrés, donc aucune bascule (#9223)
 * — et son ABSENCE continue de vouloir dire ce qu'elle veut dire aujourd'hui :
 * rien.
 *
 * ─── LE SEUL ÉTAT QUI PARLE EST CELUI QU'ON ÉCRIT ───────────────────────────
 *
 * Même raison que `bridgeComputed` / `bridgeNotComputed`
 * (`socketio/unreadBridgeField.ts`), dont ce module est le jumeau de forme : un
 * émetteur qui ne sait rien de la résolution ne doit pas pouvoir AFFIRMER
 * quelque chose par omission. Les deux fonctions ci-dessous sont les seules
 * façons d'écrire ce champ ; un appelant ne construit jamais l'objet à la main.
 */

/** Ce que l'accusé porte quand la résolution N'A RIEN pu établir. */
export type MentionsUnresolvedField = { readonly mentionsUnresolved: true };

/**
 * « JE N'AI PAS PU CALCULER. » Le marqueur part, et le client garde les
 * mentions qu'il avait — en le disant à l'auteur.
 *
 * Réservé au verdict `reconciled === false` : service absent, ensemble
 * précédent illisible, résolution en échec.
 */
export function mentionsUnresolved(): MentionsUnresolvedField {
  return { mentionsUnresolved: true };
}

/**
 * « J'AI CALCULÉ. » Aucun marqueur ne part, et `validatedMentions` fait foi —
 * y compris vide, qui ordonne l'effacement.
 *
 * Rend un objet VIDE plutôt qu'un `mentionsUnresolved: false` : un faux
 * explicite demanderait à chaque client de le distinguer de l'absence, ce qui
 * est précisément la confusion que ce module existe pour supprimer.
 */
export function mentionsResolved(): Record<string, never> {
  return {};
}

/**
 * Le champ que ce verdict ordonne — le site d'appel n'a pas à relire
 * `reconciled` lui-même, et ne peut donc pas se tromper de polarité.
 *
 * Prend le verdict ENTIER et non son seul booléen : c'est ce qui rend
 * impossible d'appeler la fonction avec la bonne valeur tirée du mauvais
 * verdict (les chemins d'édition en portent DEUX — les mentions et les liens).
 */
export function mentionsResolutionField(
  resolved: Pick<ResolvedMentions, 'reconciled'>,
): MentionsUnresolvedField | Record<string, never> {
  return resolved.reconciled ? mentionsResolved() : mentionsUnresolved();
}
