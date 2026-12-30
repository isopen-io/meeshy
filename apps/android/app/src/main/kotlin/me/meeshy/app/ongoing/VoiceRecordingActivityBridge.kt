package me.meeshy.app.ongoing

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.nameChanges
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.ui.component.recording.VoiceRecordingHost
import javax.inject.Inject
import javax.inject.Singleton

/** Où va la prise en cours : le titre et l'identifiant voyagent ensemble, un titre ne se juge jamais sur un autre chat. */
internal data class VoiceTake(val title: String = "", val conversationId: String? = null)

/**
 * Le titre que la notification peut montrer : celui d'un chat à code se tait (#26800), et dès que le code est posé, même au
 * milieu de la prise.
 */
internal fun Flow<VoiceTake>.titleUnder(locks: ConversationLockStore, protectedName: () -> String): Flow<String> =
    combine(this, locks.nameChanges) { take, _ ->
        if (take.conversationId?.let(locks::sealsContentOf) == true) protectedName() else take.title
    }

/**
 * Le pont entre l'enregistreur du composeur et la notification « enregistrement en cours » :
 * l'écran PUBLIE le début de sa prise (puis la retire) et reçoit les boutons « Arrêter » et
 * « Annuler » de la notification. Aucun moteur audio ici — l'écran reste le seul à toucher le micro.
 */
@Singleton
internal class VoiceRecordingActivityBridge @Inject constructor() : VoiceRecordingHost {

    private val current = MutableStateFlow<Long?>(null)
    private val stops = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Le début de la prise en cours (epoch ms), ou `null` quand le micro est fermé. */
    val startedAt: StateFlow<Long?> = current.asStateFlow()

    private val currentTake = MutableStateFlow(VoiceTake())
    private val takeLevels = MutableStateFlow<List<Float>>(emptyList())

    /** La conversation de la prise en cours. */
    val take: StateFlow<VoiceTake> = currentTake.asStateFlow()

    /** Les dernières mesures du micro de la prise en cours. */
    val levels: StateFlow<List<Float>> = takeLevels.asStateFlow()

    private val cancels = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    @Volatile
    private var keptAlive = false

    override val stopRequests: Flow<Unit> get() = stops

    override val cancelRequests: Flow<Unit> get() = cancels

    override val keepsRecordingInBackground: Boolean get() = keptAlive

    /** Posé par la notification : le service de premier plan tient (ou ne tient plus) le micro. */
    fun setKeepsRecordingInBackground(value: Boolean) {
        keptAlive = value
    }

    override fun publish(startedAtEpochMs: Long) {
        current.value = startedAtEpochMs
    }

    override fun updateTake(title: String, levels: List<Float>, conversationId: String?) {
        currentTake.value = VoiceTake(title, conversationId)
        takeLevels.value = levels
    }

    override fun retire() {
        current.value = null
        currentTake.value = VoiceTake()
        takeLevels.value = emptyList()
    }

    /** Le bouton « Arrêter » de la notification. */
    fun requestStop() {
        stops.tryEmit(Unit)
    }

    /** Le bouton « Annuler » de la notification. */
    fun requestCancel() {
        cancels.tryEmit(Unit)
    }
}
