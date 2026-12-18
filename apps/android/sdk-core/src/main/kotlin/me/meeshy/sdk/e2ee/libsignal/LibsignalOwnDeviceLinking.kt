package me.meeshy.sdk.e2ee.libsignal

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.core.e2ee.linking.E2eePairingCandidate
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.sdk.e2ee.OwnDeviceCandidate
import me.meeshy.sdk.e2ee.OwnDeviceGeneration
import me.meeshy.sdk.e2ee.OwnDeviceLinkingProviding
import me.meeshy.sdk.e2ee.OwnDevicePairingCode
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/**
 * L'approbation de mes appareils sur l'installation libsignal de la session (#14617). Un code lu sous un compte ne
 * s'approuve jamais sous un autre : le candidat porte le compte de sa lecture. Journal : des classes d'erreur, jamais un
 * code, une clé ni un numéro d'appareil.
 */
@Singleton
internal class LibsignalOwnDeviceLinking @Inject constructor(
    private val runtime: EndToEndMessagingRuntime,
    private val session: SessionRepository,
) : OwnDeviceLinkingProviding {
    private class Candidate(val account: String, val proven: E2eePairingCandidate) : OwnDeviceCandidate {
        override val deviceId: Int get() = proven.deviceId
        override val registrationId: Int get() = proven.registrationId
    }

    override suspend fun approved(): Result<Set<OwnDeviceGeneration>> = attempt { userId ->
        runtime.ownDevices(userId).filter { it.approved }.map { OwnDeviceGeneration(it.deviceId, it.registrationId) }.toSet()
    }

    override suspend fun pairingCode(deviceId: Int): Result<OwnDevicePairingCode> = attempt { userId ->
        runtime.pairingCode(userId, deviceId).let { OwnDevicePairingCode(it.deviceId, it.displayable, it.qrPayload) }
    }

    override suspend fun candidate(qrPayload: String): Result<OwnDeviceCandidate?> = attempt { userId ->
        runtime.pairingCandidate(userId, qrPayload)?.let { Candidate(userId, it) }
    }

    override suspend fun approve(candidate: OwnDeviceCandidate): Result<Unit> = attempt { userId ->
        val read = requireNotNull(candidate as? Candidate) { "candidate not read here" }
        check(isSameAccount(read.account, userId)) { "candidate read under another account" }
        runtime.approveOwnDevice(userId, read.proven)
    }

    override suspend fun revoke(deviceId: Int): Result<Unit> = attempt { userId -> runtime.revokeOwnDevice(userId, deviceId) }

    private suspend fun <T> attempt(action: suspend (userId: String) -> T): Result<T> = try {
        Result.success(action(checkNotNull(session.currentUserId) { "no session" }))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        Timber.w("e2ee own device action failed: %s", failure.javaClass.simpleName)
        Result.failure(failure)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface OwnDeviceLinkingModule {
    @Binds
    fun bindLinking(linking: LibsignalOwnDeviceLinking): OwnDeviceLinkingProviding
}
