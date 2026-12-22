package me.meeshy.sdk.call

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.net.api.ActiveCallApi

/**
 * Active-call discovery — port of iOS `ActiveCallService` (parité rejoin
 * 2026-07-12). Reconciles a screen's local idea of « pas d'appel » with the
 * server's after the local call session was lost (app relaunch, crash) while
 * the call is still ongoing server-side.
 *
 * Probe semantics: any failure — transport, 4xx, `success=false` — degrades to
 * `null` (« pas d'appel actif »). The affordance simply doesn't show; the
 * surface that probes is never broken by its probe.
 */
@Singleton
class ActiveCallRepository @Inject constructor(
    private val activeCallApi: ActiveCallApi,
) {
    /** The conversation's active call, or null if none / unreachable. */
    suspend fun activeCallFor(conversationId: String): ActiveCallSession? =
        runCatching { activeCallApi.activeCallForConversation(conversationId) }
            .getOrNull()
            ?.takeIf { it.success }
            ?.data

    /**
     * La sonde qui DISTINGUE (iOS `ActiveCallService.activeCall`, qui lève là où [activeCallFor] se tait) : « Rejoindre »
     * ne peut pas traiter « plus d'appel » et « sonde en échec » de la même façon (#25892). Un `data` nul est la parole
     * de la passerelle (appel fini) ; une exception ou un `success=false` est une sonde qui n'a pas répondu.
     */
    suspend fun probeFor(conversationId: String): ActiveCallProbe {
        val response = runCatching { activeCallApi.activeCallForConversation(conversationId) }.getOrNull()
            ?: return ActiveCallProbe.Unreachable
        if (!response.success) return ActiveCallProbe.Unreachable
        return response.data?.let(ActiveCallProbe::Live) ?: ActiveCallProbe.Ended
    }

    /**
     * The caller's OWN live call whatever the conversation (`GET /calls/active`, iOS `ownActiveCall`) — read at the
     * first connected socket to resume a call the server still holds (#9111). 404 `NO_ACTIVE_CALL` and every failure
     * degrade to `null`.
     */
    suspend fun ownActiveCall(): ActiveCallSession? =
        runCatching { activeCallApi.activeCall() }
            .getOrNull()
            ?.takeIf { it.success }
            ?.data
}

/** Ce que la passerelle a répondu à la sonde de la conversation (#25892). */
sealed interface ActiveCallProbe {
    data class Live(val session: ActiveCallSession) : ActiveCallProbe
    data object Ended : ActiveCallProbe
    data object Unreachable : ActiveCallProbe
}
