package me.meeshy.sdk.e2ee.libsignal

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.core.e2ee.store.E2eeIdentityChange
import me.meeshy.core.e2ee.store.E2eeIdentityChangeKind
import me.meeshy.sdk.session.SessionRepository

/** Ce que le fil dit d'un contact : sa clé de sécurité a changé (#18982), ou il a un appareil de plus (#24342). */
public enum class PeerSecurityKeyEvent { KEY_REPLACED, DEVICE_ADDED }

/**
 * Les événements de sécurité d'un contact tels qu'ils ont été MONTRÉS : seuls ceux-là se marquent lus. [event] est le plus
 * grave de ceux qui restent à lire : une clé remplacée l'emporte sur un appareil ajouté.
 */
public data class PeerSecurityKeyChanges(
    public val peerUserId: String,
    internal val ids: Set<String>,
    public val event: PeerSecurityKeyEvent = PeerSecurityKeyEvent.KEY_REPLACED,
) {
    internal companion object {
        /** Ce qu'il reste à lire de [unread] ; `null` quand il n'y a rien. Une nature inconnue se dit comme la plus grave. */
        fun of(peerUserId: String, unread: List<E2eeIdentityChange>): PeerSecurityKeyChanges? {
            if (unread.isEmpty()) return null
            val onlyAdditions = unread.all { it.kind == E2eeIdentityChangeKind.DEVICE_ADDED }
            val event = if (onlyAdditions) PeerSecurityKeyEvent.DEVICE_ADDED else PeerSecurityKeyEvent.KEY_REPLACED
            return PeerSecurityKeyChanges(peerUserId, unread.map { it.id }.toSet(), event)
        }
    }
}

/**
 * La clé de sécurité d'un contact a été remplacée sur ce téléphone, ou un appareil s'est ajouté à son compte, et
 * l'utilisateur ne l'a pas encore lu (#18982, #24342). Un serveur qui se ferait passer pour ce contact, ou qui lui
 * ajouterait son appareil, produit cette alerte et ne peut pas l'effacer : elle vit dans le coffre.
 */
public interface PeerSecurityKeyAlerts {
    /** Ce qu'il reste à lire pour [peerUserId] ; `null` quand rien n'a changé. */
    public fun unread(peerUserId: String): Flow<PeerSecurityKeyChanges?>

    /** L'utilisateur a lu [shown] ; un événement survenu depuis reste à lire. */
    public suspend fun markRead(shown: PeerSecurityKeyChanges)
}

@Singleton
internal class LibsignalPeerSecurityKeyAlerts @Inject constructor(
    private val runtime: EndToEndMessagingRuntime,
    private val session: SessionRepository,
) : PeerSecurityKeyAlerts {

    override fun unread(peerUserId: String): Flow<PeerSecurityKeyChanges?> = runtime.identityVersion
        .map { session.currentUserId?.let { userId -> runtime.unreadIdentityChanges(userId, peerUserId) }.orEmpty() }
        .map { unread -> PeerSecurityKeyChanges.of(peerUserId, unread) }
        .distinctUntilChanged()

    override suspend fun markRead(shown: PeerSecurityKeyChanges) {
        val userId = session.currentUserId ?: return
        runtime.acknowledgeIdentityChanges(userId, shown.peerUserId, shown.ids)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PeerSecurityKeyAlertsModule {
    @Binds
    fun bindAlerts(alerts: LibsignalPeerSecurityKeyAlerts): PeerSecurityKeyAlerts
}
