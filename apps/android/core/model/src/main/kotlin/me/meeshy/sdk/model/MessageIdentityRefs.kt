package me.meeshy.sdk.model

import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson

/**
 * UNE PAGE DE MESSAGES DONT LES AUTEURS SONT RÉDUITS (#23294, miroir de `SurfaceIdentityHydration.swift`). L'auteur d'un message
 * est un PARTICIPANT : son compte est `userId`, à défaut son identifiant. Un nom ou un avatar local à la conversation part entier.
 */

/** Réduit : une version servie, et ni pseudo, ni nom, ni avatar, ni contour. */
val ApiMessageSender.identityRef: IdentityRef? get() {
    val version = identityVersion ?: return null
    if (username != null || displayName != null || avatar != null || profileDecor != null) return null
    val account = resolvedUserId ?: id
    return account?.takeIf { it.isNotEmpty() }?.let { IdentityRef(it, version) }
}

fun ApiMessageSender.hydrated(lookup: (String) -> KnownPerson?): ApiMessageSender {
    val known = identityRef?.let { lookup(it.id) } ?: return this
    return copy(
        username = known.username,
        displayName = known.name,
        avatar = known.avatarUrl,
        profileDecor = known.ring?.let { ServedProfileDecor(avatarRing = it) },
    )
}

fun ApiMessage.hydratingSender(lookup: (String) -> KnownPerson?): ApiMessage =
    if (sender?.identityRef == null) this else copy(sender = sender.hydrated(lookup))
