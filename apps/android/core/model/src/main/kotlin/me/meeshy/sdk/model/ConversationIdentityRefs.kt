package me.meeshy.sdk.model

import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson

/**
 * UNE LIGNE DE LISTE DONT LES PERSONNES SONT RÉDUITES (#23275, miroir de `ConversationIdentityHydration.swift`).
 *
 * `GET /conversations` servi à un client `identity-ref` réduit le compte d'un participant à `{ id, identityVersion }`
 * (#23242). Contrat de lecture de la passerelle : un `displayName` ou un `avatar` ABSENT au niveau du participant vaut
 * celui du compte, et le contour du participant est celui de son compte. Ces fonctions disent qui est réduit et le
 * complètent depuis ce que le client sait, AVANT toute écriture en cache : aucune surface en aval n'a à le savoir.
 */

/** Le compte que le participant désigne. */
val ApiParticipant.accountId: String? get() = userId?.takeIf { it.isNotEmpty() } ?: user?.id?.takeIf { it.isNotEmpty() }

/** Réduit : une version servie, et ni pseudo, ni nom, ni avatar de compte. */
val ApiParticipant.identityRef: IdentityRef? get() {
    val account = user ?: return null
    val version = account.identityVersion ?: return null
    if (account.username != null || account.displayName != null || account.avatar != null) return null
    val id = accountId ?: return null
    return IdentityRef(id, version)
}

/** Le participant complété par ce que le client sait de son compte ; inchangé s'il n'est pas réduit ou inconnu. */
fun ApiParticipant.hydrated(lookup: (String) -> KnownPerson?): ApiParticipant {
    val ref = identityRef ?: return this
    val known = lookup(ref.id) ?: return this
    if (known.name == null && known.username == null && known.avatarUrl == null) return this
    return copy(
        displayName = displayName ?: known.name,
        username = username ?: known.username,
        avatar = avatar ?: known.avatarUrl,
        profileDecor = profileDecor ?: known.decor,
        user = user?.copy(username = known.username, displayName = known.name, avatar = known.avatarUrl),
    )
}

/** L'identité du compte servie ENTIÈRE : ce que le cache de personnes apprend de la charge. */
val ApiParticipant.servedAccountIdentity: KnownPerson? get() {
    val account = user ?: return null
    if (identityRef != null) return null
    val id = accountId ?: return null
    if (account.username == null && account.displayName == null && account.avatar == null) return null
    return KnownPerson.of(
        id = id,
        name = account.displayName,
        username = account.username,
        avatarUrl = account.avatar,
        ring = profileDecor?.avatarRing,
        identityVersion = account.identityVersion,
    )
}

/** Les personnes réduites de la ligne, une fois chacune. */
val ApiConversation.identityRefs: List<IdentityRef>
    get() = participants.mapNotNull { it.identityRef }.distinctBy { it.id }

/** Les identités servies entières par la ligne. */
val ApiConversation.servedIdentities: List<KnownPerson>
    get() = participants.mapNotNull { it.servedAccountIdentity }

fun ApiConversation.hydratingIdentities(lookup: (String) -> KnownPerson?): ApiConversation =
    if (identityRefs.isEmpty()) this else copy(participants = participants.map { it.hydrated(lookup) })
