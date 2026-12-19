package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import me.meeshy.sdk.call.PendingVoicemailStore
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.AudioCaptureProvenance
import me.meeshy.sdk.model.media.UploadProvenance

/**
 * « Laisser un message » vu du fil (#21180) : quand l'écran de fin d'appel a laissé une demande pour CETTE conversation,
 * le dictaphone s'ouvre de lui-même ([autoStart]) et la prochaine prise vocale part en messagerie de cet appel
 * ([voiceProvenance]) — par le même envoi que tout vocal, donc chiffrée si la conversation l'est. Une seule prise
 * l'emporte ; les suivantes redeviennent des vocaux ordinaires.
 */
class VoicemailComposerController @Inject constructor(
    private val store: PendingVoicemailStore,
) : ChatController {

    private val armedCallId = MutableStateFlow<String?>(null)
    private val _autoStart = MutableStateFlow(false)

    /** Le dictaphone doit s'ouvrir : vrai dès qu'une demande est prise, jusqu'à [autoStartConsumed]. */
    val autoStart: StateFlow<Boolean> = _autoStart.asStateFlow()

    /** L'appel que la prochaine prise suivra ; `null` hors messagerie. */
    val callId: StateFlow<String?> = armedCallId.asStateFlow()

    override fun attach(host: ChatControllerHost) {
        host.scope.launch { store.pending.collect { arm(host.conversationId) } }
    }

    private fun arm(conversationId: String) {
        val callId = store.take(conversationId) ?: return
        armedCallId.value = callId
        _autoStart.value = true
    }

    fun autoStartConsumed() {
        _autoStart.value = false
    }

    /** Ce que la prise vocale déclare : la messagerie armée, une seule fois, sinon une capture ordinaire. */
    fun voiceProvenance(): UploadProvenance {
        val callId = armedCallId.getAndUpdateToNull() ?: return UploadProvenance(ContentOrigin.CAPTURED)
        return AudioCaptureProvenance.voicemail(callId)
    }

    private fun MutableStateFlow<String?>.getAndUpdateToNull(): String? {
        while (true) {
            val current = value ?: return null
            if (compareAndSet(current, null)) return current
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class VoicemailComposerControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: VoicemailComposerController): ChatController
}
