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
import me.meeshy.sdk.session.SessionRepository

/** Les changements de clé d'un contact tels qu'ils ont été MONTRÉS : seuls ceux-là se marquent lus. */
public data class PeerSecurityKeyChanges(public val peerUserId: String, internal val ids: Set<String>)

/**
 * La clé de sécurité d'un contact a été remplacée sur ce téléphone, et l'utilisateur ne l'a pas encore lu (#18982). Un
 * serveur qui se ferait passer pour ce contact produit cette alerte et ne peut pas l'effacer : elle vit dans le coffre.
 */
public interface PeerSecurityKeyAlerts {
    /** Ce qu'il reste à lire pour [peerUserId] ; `null` quand rien n'a changé. */
    public fun unread(peerUserId: String): Flow<PeerSecurityKeyChanges?>

    /** L'utilisateur a lu [shown] ; un changement survenu depuis reste à lire. */
    public suspend fun markRead(shown: PeerSecurityKeyChanges)
}

@Singleton
internal class LibsignalPeerSecurityKeyAlerts @Inject constructor(
    private val runtime: EndToEndMessagingRuntime,
    private val session: SessionRepository,
) : PeerSecurityKeyAlerts {

    override fun unread(peerUserId: String): Flow<PeerSecurityKeyChanges?> = runtime.identityVersion
        .map { session.currentUserId?.let { userId -> runtime.unreadIdentityChanges(userId, peerUserId) }.orEmpty() }
        .map { ids -> ids.takeIf { it.isNotEmpty() }?.let { PeerSecurityKeyChanges(peerUserId, it) } }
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
