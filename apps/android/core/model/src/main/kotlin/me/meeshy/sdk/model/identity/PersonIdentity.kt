package me.meeshy.sdk.model.identity

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.TolerantServedProfileDecorSerializer

/** Une identité servie par `GET /api/v1/users/identities` (#23242) — la forme de `PersonIdentity` iOS. */
@Serializable
data class PersonIdentity(
    val id: String,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
    @Serializable(with = TolerantServedProfileDecorSerializer::class)
    val profileDecor: ServedProfileDecor? = null,
    val identityVersion: String? = null,
) {
    /** Ce que le cache garde : une identité servie est complète, donc un contour absent est un contour retiré. */
    val knownPerson: KnownPerson
        get() = KnownPerson.of(
            id = id,
            name = displayName,
            username = username,
            avatarUrl = avatar,
            ring = profileDecor?.avatarRing,
            identityVersion = identityVersion,
        )
}

@Serializable
data class PersonIdentitiesPayload(val people: List<PersonIdentity> = emptyList())
