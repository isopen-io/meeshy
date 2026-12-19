package me.meeshy.app.callavailability

import javax.inject.Inject
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.model.callavailability.CallAvailabilityContract
import me.meeshy.sdk.model.push.PushPayload

/**
 * Le toucher de « Awa est dispo pour un appel » (#18743) : la conversation directe avec la personne si le cache en a une
 * — sans réseau —, sinon son profil. Le direct se lit en cache (suspendu), d'où une route résolue HORS du routeur
 * synchrone.
 */
class CallAvailabilityTapRoute internal constructor(private val cachedDirect: suspend (String) -> String?) {
    @Inject
    constructor(opener: DirectConversationOpener) : this(opener::existingDirectId)

    /** La personne d'un toucher de pose ; `null` pour tout autre toucher, fin comprise. */
    fun userOf(tap: PushPayload): String? = CallAvailabilityContract.availableUserId(tap)

    suspend fun route(userId: String): String =
        runCatching { cachedDirect(userId) }.getOrNull()?.let { Routes.chat(it) } ?: Routes.profile(userId)
}
