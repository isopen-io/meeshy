package me.meeshy.app.calls

import android.content.Context
import android.widget.Toast
import androidx.annotation.StringRes
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.conversationOrNull
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.friend.OutboxFlushScheduler
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.call.CallDeclineReplyPlan
import me.meeshy.sdk.model.call.CallDeclineReplyRule
import me.meeshy.feature.calls.R
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.theme.otherParticipantUserId
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

/** Ce qu'est devenu un message de refus (miroir de `CallDeclineMessenger.send`, iOS). */
sealed interface CallDeclineOutcome {
    /** Bulle optimiste posée et envoi mis en file (scellé si la conversation est chiffrée) : l'outbox le livrera. */
    data object Queued : CallDeclineOutcome

    /** Chiffrée et non scellable ici : le texte est gardé sur l'appareil, sous une bulle en échec (#22297). */
    data object EndToEndKept : CallDeclineOutcome

    /** Chiffrée et le coffre n'a pas pris le texte : rien n'est écrit, rien n'est parti. */
    data object EndToEndLost : CallDeclineOutcome

    /** Pas de session, pas de conversation, ou la mise en file a échoué. */
    data object Failed : CallDeclineOutcome
}

/** L'avis qui dit ce qu'est devenu un texte né pour une conversation chiffrée ; `null` : rien à dire hors de l'envoi. */
@StringRes
internal fun CallDeclineOutcome.noticeRes(): Int? = when (this) {
    CallDeclineOutcome.EndToEndKept -> R.string.call_decline_e2ee_kept
    CallDeclineOutcome.EndToEndLost -> R.string.call_decline_e2ee_unkept
    CallDeclineOutcome.Queued, CallDeclineOutcome.Failed -> null
}

/**
 * Envoie le message d'un refus d'appel dans la conversation directe de l'appelant, par la file
 * d'envoi existante (bulle optimiste puis `SEND_MESSAGE` sur la voie de la conversation). Il vit
 * au-delà de l'écran d'appel, qui se ferme dès le refus : l'envoi a sa propre portée.
 *
 * Vers une conversation chiffrée de bout en bout — registre du compte et mode de la ligne en
 * cache lus AVANT toute écriture, conversation absente du cache relue au serveur —, aucun clair
 * ne s'écrit ni ne part : une directe part SCELLÉE par la file chiffrée ; le reste (groupe,
 * correspondant inconnu) se garde sur l'appareil et cela se dit ([notifyRefusal], un toast :
 * l'écran d'appel est déjà fermé — iOS `FeedbackToastManager`).
 */
@Singleton
class CallDeclineMessenger internal constructor(
    private val messages: MessageRepository,
    private val conversations: ConversationRepository,
    private val session: SessionRepository,
    private val ledger: EndToEndRegimeLedger,
    private val flush: OutboxFlushScheduler,
    private val endToEnd: EndToEndThreadAccess,
    private val scope: CoroutineScope,
    private val notifyRefusal: suspend (CallDeclineOutcome) -> Unit,
) {
    @Inject
    constructor(
        messages: MessageRepository,
        conversations: ConversationRepository,
        session: SessionRepository,
        ledger: EndToEndRegimeLedger,
        flush: OutboxFlushScheduler,
        endToEnd: EndToEndThreadAccess,
        @ApplicationContext context: Context,
    ) : this(
        messages, conversations, session, ledger, flush, endToEnd,
        CoroutineScope(SupervisorJob() + Dispatchers.Default),
        notifyRefusal = { outcome ->
            outcome.noticeRes()?.let { notice ->
                withContext(Dispatchers.Main) { Toast.makeText(context, notice, Toast.LENGTH_LONG).show() }
            }
        },
    )

    /** Lance l'envoi hors de l'écran appelant ; le résultat n'attend personne. */
    fun sendInBackground(peerId: String, conversationId: String, text: String) {
        scope.launch { send(peerId, conversationId, text) }
    }

    suspend fun send(peerId: String, conversationId: String, text: String): CallDeclineOutcome {
        val user = session.currentUser.value ?: return CallDeclineOutcome.Failed.also {
            Timber.w("decline reply without an active user — ignoring")
        }
        val target = conversationId.ifBlank { directWith(peerId) }
        val language = ComposerLanguage.current()
        val plan = CallDeclineReplyRule.plan(true, target, text, language) ?: return CallDeclineOutcome.Failed
        val held = conversations.cachedById(plan.conversationId)
        if (ledger.isSealed(plan.conversationId) || EndToEndRegime.isEndToEnd(modeOf(plan.conversationId, held))) {
            // Sceller demande le correspondant : là seulement, la fiche entière et ses membres (#26658).
            return sealedReply(plan, language, user, held ?: conversations.getById(plan.conversationId).getOrNull())
        }
        return try {
            messages.sendOptimistic(
                conversationId = plan.conversationId,
                content = plan.content,
                originalLanguage = plan.originalLanguage.orEmpty().ifBlank { language },
                sender = user,
            )
            flush.schedule()
            CallDeclineOutcome.Queued
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "decline reply could not be queued")
            CallDeclineOutcome.Failed
        }
    }

    /** Le mode de la ligne tenue ; sans ligne, ce seul fait se demande au serveur. */
    private suspend fun modeOf(conversationId: String, held: ApiConversation?): String? =
        if (held != null) held.encryptionMode
        else conversations.fact(conversationId, ConversationFact.ENCRYPTION_MODE).getOrNull()?.encryptionMode

    private suspend fun directWith(peerId: String): String? {
        if (peerId.isBlank()) return null
        return conversations.directConversationWith(peerId).conversationOrNull?.id
    }

    /** Aucun chemin d'ici ne porte le texte en clair : la file chiffrée, sinon le coffre, sinon rien. */
    private suspend fun sealedReply(
        plan: CallDeclineReplyPlan,
        language: String,
        user: MeeshyUser,
        known: ApiConversation?,
    ): CallDeclineOutcome {
        val original = plan.originalLanguage.orEmpty().ifBlank { language }
        val peer = known?.otherParticipantUserId(user.id)?.takeIf { it.isNotBlank() }
        val queued = peer != null && attempt("sealed") {
            endToEnd.sendSealedOnly(plan.conversationId, peer, plan.content, original, user) != null
        }
        if (queued) {
            flush.schedule()
            return CallDeclineOutcome.Queued
        }
        val kept = attempt("kept") { endToEnd.keepUnsent(plan.conversationId, plan.content, original, user) }
        val outcome = if (kept) CallDeclineOutcome.EndToEndKept else CallDeclineOutcome.EndToEndLost
        notifyRefusal(outcome)
        return outcome
    }

    private suspend fun attempt(step: String, block: suspend () -> Boolean): Boolean = try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        Timber.w("decline reply not %s: %s", step, failure.javaClass.simpleName)
        false
    }
}
