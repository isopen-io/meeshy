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
import me.meeshy.sdk.model.e2ee.SafetyNumber
import me.meeshy.sdk.model.e2ee.SafetyNumberScan
import me.meeshy.sdk.session.SessionRepository

/**
 * Les numéros de sécurité d'un contact et leur vérification par QR (#12520, #24451), comme l'app iOS
 * (`EndToEndSafetyNumberProviding`). Chaque numéro est calculé sur la clé que CE téléphone utilise pour l'appareil du
 * contact (celle de son coffre), jamais sur une clé relue à l'annuaire : un serveur ne choisit pas ce qui se compare.
 * Chaque appel vaut pour le compte de la session ouverte ; rien ne part au serveur.
 */
public interface PeerSafetyNumbers {
    /**
     * Un numéro par appareil de [peerUserId] avec lequel ce téléphone a une session, relu dès que le coffre a pu apprendre
     * un changement (clé remplacée, appareil ajouté, code comparé). `null` : on ne peut pas le savoir.
     */
    public fun numbers(peerUserId: String): Flow<List<SafetyNumber>?>

    /**
     * Compare le texte d'un QR lu aux numéros de [peerUserId] ; seul un code qui correspond marque un appareil vérifié.
     * `null` : rien n'a été comparé.
     */
    public suspend fun verify(peerUserId: String, qrPayload: String): SafetyNumberScan?
}

@Singleton
internal class LibsignalPeerSafetyNumbers @Inject constructor(
    private val runtime: EndToEndMessagingRuntime,
    private val session: SessionRepository,
) : PeerSafetyNumbers {

    override fun numbers(peerUserId: String): Flow<List<SafetyNumber>?> = runtime.identityVersion
        .map { session.currentUserId?.let { userId -> runtime.safetyNumbers(userId, peerUserId) } }
        .distinctUntilChanged()

    override suspend fun verify(peerUserId: String, qrPayload: String): SafetyNumberScan? =
        session.currentUserId?.let { userId -> runtime.verifySafetyNumber(userId, peerUserId, qrPayload) }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PeerSafetyNumbersModule {
    @Binds
    fun bindSafetyNumbers(numbers: LibsignalPeerSafetyNumbers): PeerSafetyNumbers
}
