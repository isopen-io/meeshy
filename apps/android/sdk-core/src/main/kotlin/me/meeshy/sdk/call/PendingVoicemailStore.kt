package me.meeshy.sdk.call

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.call.CallVoicemailOffer
import me.meeshy.sdk.model.call.PendingVoicemail

/**
 * Le relais de « Laisser un message » (#21180) : l'écran de fin d'appel y pose l'appel resté sans réponse, la
 * conversation le prend UNE fois à son ouverture (ou tout de suite si elle est déjà ouverte) pour enregistrer le vocal
 * qui le suivra. Une seule demande à la fois : la dernière remplace la précédente, et elle s'oublie au-delà de la
 * fenêtre de la passerelle.
 */
@Singleton
class PendingVoicemailStore internal constructor(private val clock: () -> Long) {

    @Inject constructor() : this(System::currentTimeMillis)

    private val _pending = MutableStateFlow<PendingVoicemail?>(null)

    val pending: StateFlow<PendingVoicemail?> = _pending.asStateFlow()

    fun leave(offer: CallVoicemailOffer) {
        _pending.value = PendingVoicemail(offer.conversationId, offer.callId, clock())
    }

    /** L'appel que le prochain vocal de [conversationId] suivra, ou `null` ; la demande est consommée. */
    fun take(conversationId: String): String? {
        while (true) {
            val current = _pending.value ?: return null
            if (!current.isFor(conversationId, clock())) return null
            if (_pending.compareAndSet(current, null)) return current.callId
        }
    }
}
