package me.meeshy.app.relationcheck

import android.content.Intent
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import me.meeshy.app.push.LaunchIntentProof
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAnswerOutcome
import me.meeshy.sdk.model.relation.RelationCheckContract
import me.meeshy.sdk.relation.RelationCheckGateway

/** L'intent de « Appeler » sous « Dispo pour un appel ? » (#25270) : il vise `MainActivity`, prouvé par Meeshy. */
object RelationCheckCallBackIntent {
    const val ACTION = "me.meeshy.app.relationcheck.action.CALL_BACK"
    const val EXTRA_ASK_ID = "me.meeshy.app.relationcheck.extra.ASK_ID"
    const val EXTRA_USER_ID = "me.meeshy.app.relationcheck.extra.USER_ID"
    const val EXTRA_NAME = "me.meeshy.app.relationcheck.extra.NAME"
    const val EXTRA_BANNER_ID = "me.meeshy.app.relationcheck.extra.BANNER_ID"

    val EXTRAS: List<String> =
        listOf(EXTRA_ASK_ID, EXTRA_USER_ID, EXTRA_NAME, EXTRA_BANNER_ID, LaunchIntentProof.EXTRA_RELATION_CHECK_CALL_BACK_PROOF)
}

/**
 * Un « Appeler » à honorer. `MainActivity` est exportée : n'importe quelle app peut lui envoyer cet intent. Il n'est donc
 * admis que PROUVÉ ([me.meeshy.app.push.LaunchIntentProof.admitsRelationCheckCallBack]), jamais rejoué depuis les récents
 * (le geste qu'il atteste est passé), et seulement s'il nomme une demande et un demandeur lisibles — sans quoi rien n'appelle.
 */
data class RelationCheckCallBackRequest(val askId: String, val askerId: String, val name: String?, val bannerId: Int = 0) {
    companion object {
        @Suppress("LongParameterList")
        fun admit(action: String?, askId: String?, userId: String?, name: String?, replayed: Boolean, proven: Boolean): RelationCheckCallBackRequest? {
            if (action != RelationCheckCallBackIntent.ACTION || replayed || !proven) return null
            val ask = askId?.takeIf(RelationCheckContract::isAskId) ?: return null
            val asker = userId?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            return RelationCheckCallBackRequest(ask, asker, name?.trim()?.takeIf { it.isNotEmpty() })
        }

        /** Lit l'intent puis retire ses extras : une restauration ou une relecture ne rappelle jamais. */
        fun take(intent: Intent, proven: (Intent) -> Boolean): RelationCheckCallBackRequest? {
            if (intent.action != RelationCheckCallBackIntent.ACTION) return null
            val request = admit(
                action = intent.action,
                askId = runCatching { intent.getStringExtra(RelationCheckCallBackIntent.EXTRA_ASK_ID) }.getOrNull(),
                userId = runCatching { intent.getStringExtra(RelationCheckCallBackIntent.EXTRA_USER_ID) }.getOrNull(),
                name = runCatching { intent.getStringExtra(RelationCheckCallBackIntent.EXTRA_NAME) }.getOrNull(),
                replayed = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0,
                proven = runCatching { proven(intent) }.getOrDefault(false),
            )?.copy(bannerId = runCatching { intent.getIntExtra(RelationCheckCallBackIntent.EXTRA_BANNER_ID, 0) }.getOrDefault(0))
            RelationCheckCallBackIntent.EXTRAS.forEach(intent::removeExtra)
            intent.action = null
            return request
        }
    }
}

/**
 * « Appeler » (#25270), iso `callBack` (iOS, #25269) : « Oui, dispo » part vers le demandeur, puis l'appel s'ouvre sur son
 * direct (ouvert ou créé). Un direct qui ne s'ouvre pas (hors ligne, refus) mène à son profil : on ne compose rien à
 * l'aveugle. La réponse part même si l'appel ne peut pas s'ouvrir.
 */
class RelationCheckCallBackRoute internal constructor(
    private val answer: suspend (String, RelationCheckAnswer) -> RelationCheckAnswerOutcome,
    private val openDirect: suspend (String) -> DirectOpenResult,
) {
    @Inject
    constructor(checks: RelationCheckGateway, opener: DirectConversationOpener) : this(checks::answer, opener::openOrCreate)

    suspend fun route(request: RelationCheckCallBackRequest, fallbackName: String): String {
        quietly { answer(request.askId, RelationCheckAnswer.AVAILABLE) }
        val opened = quietly { openDirect(request.askerId) } as? DirectOpenResult.Opened
            ?: return Routes.profile(request.askerId)
        return CallRoute.path(opened.conversationId, request.name ?: fallbackName, isVideo = false)
    }

    private suspend fun <T> quietly(block: suspend () -> T): T? = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
}
