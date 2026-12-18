package me.meeshy.app.settings

import java.io.IOException
import me.meeshy.sdk.e2ee.OwnDeviceCandidate
import me.meeshy.sdk.e2ee.OwnDeviceGeneration
import me.meeshy.sdk.e2ee.OwnDeviceLinkingProviding
import me.meeshy.sdk.e2ee.OwnDevicePairingCode

internal data class FakeCandidate(override val deviceId: Int, override val registrationId: Int) : OwnDeviceCandidate

/** L'approbation de mes appareils, sans libsignal : un code est le texte `code-<numéro>`. */
internal class FakeOwnDeviceLinking(
    var approvedNow: Set<OwnDeviceGeneration> = emptySet(),
    var isOffline: Boolean = false,
) : OwnDeviceLinkingProviding {
    val approvals = mutableListOf<Int>()
    var candidateReads = 0

    private fun <T> served(value: () -> T): Result<T> = if (isOffline) Result.failure(IOException("offline")) else Result.success(value())

    override suspend fun approved(): Result<Set<OwnDeviceGeneration>> = served { approvedNow }

    override suspend fun pairingCode(deviceId: Int): Result<OwnDevicePairingCode> =
        served { OwnDevicePairingCode(deviceId, "12345".repeat(12), "code-mine-for-$deviceId") }

    override suspend fun candidate(qrPayload: String): Result<OwnDeviceCandidate?> {
        candidateReads += 1
        return served { qrPayload.removePrefix("code-").toIntOrNull()?.let { FakeCandidate(it, 100 + it) } }
    }

    override suspend fun approve(candidate: OwnDeviceCandidate): Result<Unit> = served {
        approvals += candidate.deviceId
        approvedNow = approvedNow + OwnDeviceGeneration(candidate.deviceId, candidate.registrationId)
    }

    override suspend fun revoke(deviceId: Int): Result<Unit> = served { approvedNow = approvedNow.filterNot { it.deviceId == deviceId }.toSet() }
}
