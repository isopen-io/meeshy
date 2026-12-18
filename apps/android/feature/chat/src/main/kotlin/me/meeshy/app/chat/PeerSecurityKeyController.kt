package me.meeshy.app.chat

import androidx.annotation.StringRes
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyAlerts
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyChanges
import me.meeshy.sdk.e2ee.libsignal.PeerSecurityKeyEvent
import me.meeshy.sdk.model.e2ee.PeerFirstName

/** Les phrases de la bannière : le titre avec le prénom, le titre sans nom, et ce que cela veut dire. */
data class PeerSecurityKeyWording(@StringRes val named: Int, @StringRes val anonymous: Int, @StringRes val detail: Int)

/**
 * « La clé de sécurité de X a changé » ou « X a ajouté un nouvel appareil » : le prénom du pair (vide : la phrase sans nom)
 * et ce qui est montré. Une clé remplacée l'emporte sur un appareil ajouté.
 */
data class PeerSecurityKeyBanner(val peerFirstName: String, val changes: PeerSecurityKeyChanges) {
    val wording: PeerSecurityKeyWording
        get() = when (changes.event) {
            PeerSecurityKeyEvent.KEY_REPLACED -> PeerSecurityKeyWording(
                named = R.string.chat_security_key_changed,
                anonymous = R.string.chat_security_key_changed_anonymous,
                detail = R.string.chat_security_key_changed_detail,
            )
            PeerSecurityKeyEvent.DEVICE_ADDED -> PeerSecurityKeyWording(
                named = R.string.chat_security_device_added,
                anonymous = R.string.chat_security_device_added_anonymous,
                detail = R.string.chat_security_device_added_detail,
            )
        }
}

/**
 * #18982, #24342 — dans un tête-à-tête chiffré de bout en bout, une clé de contact remplacée ou un appareil ajouté à son
 * compte se DIT, et reste dit jusqu'à ce que l'utilisateur le lise : c'est un nouveau téléphone, ou quelqu'un qui se fait
 * passer pour ce contact.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class PeerSecurityKeyController @Inject constructor(private val alerts: PeerSecurityKeyAlerts) : ChatController {
    private data class Peer(val userId: String, val name: String?)

    private val _banner = MutableStateFlow<PeerSecurityKeyBanner?>(null)
    val banner: StateFlow<PeerSecurityKeyBanner?> = _banner.asStateFlow()

    private var host: ChatControllerHost? = null

    override fun attach(host: ChatControllerHost) {
        this.host = host
        host.scope.launch {
            host.uiState
                .map { state -> state.directPeerUserId?.takeIf { state.isEndToEnd && state.isKnownDirect }?.let { Peer(it, state.conversationTitle) } }
                .distinctUntilChanged()
                .flatMapLatest { peer ->
                    if (peer == null) flowOf(null)
                    else alerts.unread(peer.userId).map { changes -> changes?.let { PeerSecurityKeyBanner(PeerFirstName.of(peer.name), it) } }
                }
                .collect { _banner.value = it }
        }
    }

    /** « Compris » : ne marque lu que ce qui était à l'écran. */
    fun markRead(shown: PeerSecurityKeyBanner) {
        host?.scope?.launch { alerts.markRead(shown.changes) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class PeerSecurityKeyControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: PeerSecurityKeyController): ChatController
}
