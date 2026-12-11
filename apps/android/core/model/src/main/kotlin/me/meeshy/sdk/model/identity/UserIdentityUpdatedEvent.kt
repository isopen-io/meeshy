package me.meeshy.sdk.model.identity

import kotlinx.serialization.Serializable

/**
 * `user:identity-updated` (#23310, miroir de `UserIdentityUpdatedEvent` iOS et de
 * `UserIdentityUpdatedEventData` dans `packages/shared`).
 *
 * La charge porte l'identifiant d'une personne et la NOUVELLE version de son identité — rien d'autre, pas même le
 * contour qui vient de changer. Le client compare [identityVersion] à celle qu'il garde et ne relit que si elle
 * diffère ; la relecture se fait par lot sur `GET /users/identities`.
 *
 * Elle existe parce que le delta de liste se règle sur `Conversation.updatedAt` : une conversation dont SEULE
 * l'identité d'un participant change (nom, pseudo, avatar, contour) n'y est jamais resservie.
 */
@Serializable
data class UserIdentityUpdatedEvent(
    val userId: String,
    val identityVersion: String,
) {
    /** La référence à confronter au cache de personnes ; `null` quand la charge ne nomme pas les deux champs entiers. */
    val ref: IdentityRef?
        get() = if (userId.isEmpty() || identityVersion.isEmpty()) null else IdentityRef(userId, identityVersion)
}
