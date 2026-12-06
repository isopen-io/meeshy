package me.meeshy.app.unwell

import javax.inject.Inject
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.unwell.UnwellContract

/**
 * Le toucher d'un `circle_signal` (#18749) : la conversation directe avec la personne si le cache en a une — sans réseau
 * —, sinon son profil. Le direct se lit en cache (suspendu), d'où une route résolue HORS du routeur synchrone.
 */
class CircleSignalTapRoute internal constructor(private val cachedDirect: suspend (String) -> String?) {
    @Inject
    constructor(opener: DirectConversationOpener) : this(opener::existingDirectId)

    /** La personne d'un toucher de signal ; `null` pour tout autre toucher. */
    fun userOf(tap: PushPayload): String? = UnwellContract.signalUserId(tap)

    suspend fun route(userId: String): String =
        runCatching { cachedDirect(userId) }.getOrNull()?.let { Routes.chat(it) } ?: Routes.profile(userId)
}
