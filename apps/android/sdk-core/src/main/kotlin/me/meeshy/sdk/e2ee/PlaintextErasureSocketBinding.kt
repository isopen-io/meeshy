package me.meeshy.sdk.e2ee

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import me.meeshy.core.common.IoDispatcher
import me.meeshy.sdk.model.ConversationClosedSocketEvent
import me.meeshy.sdk.model.ConversationDeletedSocketEvent
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.RealtimeBinding
import me.meeshy.sdk.socket.collectArrived
import timber.log.Timber

/**
 * **Une conversation supprimée pour moi ou fermée pour tous, fil FERMÉ, vide aussi le coffre** (#14655) : cette liaison de
 * session l'inscrit dans la file durable. Elle ne touche pas aux lignes.
 *
 * Elle n'inscrit PLUS ce que la passerelle annonce d'un MESSAGE (#24341, iso iOS #13060) : `message:deleted`,
 * `message:expired`, `message:hidden-for-me`, `message:consumed` et la purge d'une vue unique masquent la ligne
 * (`MessageDeltaApplier`), et le clair reste au coffre tant qu'un signal chiffré de l'auteur ou un geste de cet appareil
 * ne l'efface pas. Modèle de menace : serveur compromis, qui annoncerait un effacement pour détruire la seule copie d'un
 * clair. Reste hors de ce modèle : l'annonce d'une conversation supprimée ou fermée, qui n'est pas authentifiée.
 */
@Singleton
internal class PlaintextErasureSocketBinding internal constructor(
    private val conversationsDeleted: SharedFlow<ConversationDeletedSocketEvent>,
    private val conversationsClosed: SharedFlow<ConversationClosedSocketEvent>,
    private val ledger: PlaintextErasureLedger,
    private val scope: CoroutineScope,
) : RealtimeBinding {

    @Inject
    constructor(
        messageSocket: MessageSocketManager,
        ledger: PlaintextErasureLedger,
        @IoDispatcher io: CoroutineDispatcher,
    ) : this(
        messageSocket.conversationDeleted,
        messageSocket.conversationClosed,
        ledger,
        CoroutineScope(SupervisorJob() + io),
    )

    private var jobs: List<Job> = emptyList()

    override fun attach() {
        detach()
        jobs = listOf(
            scope.launch { conversationsDeleted.collectArrived { guarded { ledger.recordConversation(it.conversationId) } } },
            scope.launch { conversationsClosed.collectArrived { guarded { ledger.recordConversation(it.conversationId) } } },
        )
    }

    override fun detach() {
        jobs.forEach { it.cancel() }
        jobs = emptyList()
    }

    private suspend fun guarded(block: suspend () -> Unit) {
        try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w("e2ee plaintext erasure not recorded: %s", failure.javaClass.simpleName)
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PlaintextErasureSocketModule {
    @Binds
    @IntoSet
    fun bindRealtime(binding: PlaintextErasureSocketBinding): RealtimeBinding
}
