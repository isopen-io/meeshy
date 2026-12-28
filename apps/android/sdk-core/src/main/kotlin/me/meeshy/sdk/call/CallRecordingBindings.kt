package me.meeshy.sdk.call

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.conversation.readFact
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.model.ConversationClearance
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.CallSocialSignalManager
import javax.inject.Inject
import javax.inject.Singleton

/** Les verbes d'enregistrement sur le socket des appels. */
@Singleton
class SocketCallRecordingSignals @Inject constructor(
    private val manager: CallSocialSignalManager,
) : CallRecordingSignals {
    override val events: Flow<CallRecordingSocketEvent> get() = manager.recordingEvents

    override suspend fun request(callId: String, kind: CallRecordingKind): Result<String> =
        manager.requestCallRecording(callId, kind)

    override suspend fun answer(callId: String, recordingId: String, accepted: Boolean): Result<Unit> =
        manager.answerCallRecording(callId, recordingId, accepted)

    override suspend fun stop(callId: String, recordingId: String): Result<Unit> =
        manager.stopCallRecording(callId, recordingId)
}

/** Le lecteur est l'utilisateur de la session ouverte. */
@Singleton
class SessionCallRecordingViewer @Inject constructor(
    private val session: SessionRepository,
) : CallRecordingViewer {
    override fun id(): String? = session.currentUserId
}

/**
 * FAIL-CLOSED : le registre d'abord (une conversation vue chiffrée ne redevient pas claire, #12949), sinon le mode
 * se relit à la passerelle. Ce qui ne se lit pas rend `null`, et la demande est refusée comme en bout en bout.
 */
@Singleton
class ConversationCallRecordingEncryptionGate @Inject constructor(
    private val conversations: ConversationApi,
    private val ledger: EndToEndRegimeLedger,
) : CallRecordingEncryptionGate {
    override fun remembersEndToEnd(conversationId: String?): Boolean =
        !conversationId.isNullOrBlank() && ledger.isSealed(conversationId)

    override suspend fun isEndToEnd(conversationId: String?): Boolean? {
        if (conversationId.isNullOrBlank()) return null
        if (ledger.isSealed(conversationId)) return true
        val served = try {
            conversations.readFact(conversationId, ConversationFact.ENCRYPTION_MODE).getOrNull()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            null
        } ?: return null
        val sealed = ConversationClearance.ofServed(served.encryptionMode) == ConversationClearance.END_TO_END
        if (EndToEndRegime.isEndToEnd(served.encryptionMode)) ledger.learn(conversationId)
        return sealed
    }
}
