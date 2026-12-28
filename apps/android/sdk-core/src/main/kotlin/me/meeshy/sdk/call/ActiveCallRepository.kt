package me.meeshy.sdk.call

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.model.call.ActiveCallProbe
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
     * de la passerelle (appel fini) ; une exception ou un `success=false` est une sonde qui n'a pas répondu. Une annulation
     * (écran quitté pendant la sonde) reste une annulation : jamais un « Impossible de rejoindre » après coup.
     */
    suspend fun probeFor(conversationId: String): ActiveCallProbe {
        val response = try {
            activeCallApi.activeCallForConversation(conversationId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return ActiveCallProbe.Unreachable
        }
        if (!response.success) return ActiveCallProbe.Unreachable
        return response.data?.let(ActiveCallProbe::Live) ?: ActiveCallProbe.Ended
    }

    /**
     * The caller's OWN live call whatever the conversation (`GET /calls/active`, iOS `ownActiveCall`) — read at the
     * first connected socket to resume a call the server still holds (#9111). « Aucun appel » is asked as an answer and
     * read in `data: null` (#26649); the 404 `NO_ACTIVE_CALL` of a gateway that predates it, and every failure,
     * degrade to `null`. A cancellation stays one: the caller learned nothing.
     */
    suspend fun ownActiveCall(): ActiveCallSession? {
        val response = try {
            activeCallApi.activeCall()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return null
        }
        return response.takeIf { it.success }?.data
    }
}
