package me.meeshy.app.kernel

import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.opaque.KernelOpaqueLoggedIn
import me.meeshy.core.kernel.opaque.KernelOpaqueRegistered
import me.meeshy.core.kernel.opaque.KernelOpaqueStarted
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelCodeProof
import me.meeshy.core.kernel.service.KernelCodeTrial
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelSetupProposal
import me.meeshy.core.kernel.service.KernelSetupStarted
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.service.KernelUnlockStarted
import me.meeshy.core.kernel.vault.KernelStateEvent

/** Un OPAQUE de témoin : la clé d'export ne dépend que du code, comme une connexion réussie la redonne. */
internal class HostOpaque : KernelOpaqueClient {
    override suspend fun startRegistration(code: String) = KernelOpaqueStarted(state = code, request = "reg")
    override suspend fun finishRegistration(code: String, state: String, response: String) =
        KernelOpaqueRegistered(record = "rec:$code", exportKey = exportKey(code))
    override suspend fun startLogin(code: String) = KernelOpaqueStarted(state = code, request = "login")
    override suspend fun finishLogin(code: String, state: String, response: String): KernelOpaqueLoggedIn? =
        if (response == "rec:$code") KernelOpaqueLoggedIn(finishRequest = "fin", exportKey = exportKey(code)) else null

    private fun exportKey(code: String): String =
        KernelBase64Url.encode(MessageDigest.getInstance("SHA-256").digest("export:$code".encodeToByteArray()))
}

/**
 * Une passerelle en mémoire pour l'écran entier : un coffre se crée, se détruit, et sa relecture d'état peut être
 * SUSPENDUE ([holdNextStatus]) pour jouer ce que l'écran rend pendant qu'elle court, servir une pause ([lockedUntil])
 * ou ÉCHOUER ([statusFailure], l'appareil hors ligne). Aucun `kernel:state` n'est émis.
 */
internal class HostGateway : KernelServiceProviding {
    @Volatile var hasVault = false
    @Volatile var destroyedAt: String? = null
    @Volatile var statusHeld = false
    @Volatile var failures = 0
    @Volatile var nextFailureDestroys = false
    /** L'échéance ISO d'une pause imposée (N4), servie telle quelle. */
    @Volatile var lockedUntil: String? = null
    /** L'échéance ISO d'une pause due à des ouvertures interrompues (#26124). */
    @Volatile var unlockRetryAt: String? = null
    /** Posée, chaque relecture d'état lève cette erreur, comme un appareil hors ligne. */
    @Volatile var statusFailure: Exception? = null
    /** Posée, aucun code de dossier ne s'enregistre (#23876). */
    @Volatile var codeFailure: Exception? = null
    /** La forme du code du coffre que la passerelle sert (#22929). */
    @Volatile var codeKind: KernelCodeKind? = null
    /** Posée, la création échoue avant d'arriver au serveur. */
    @Volatile var setupFailure: Exception? = null
    /** Les codes partis, justes ou non. */
    val tries = AtomicInteger(0)
    /** Les sessions que l'écran a révoquées en sortant. */
    val revoked = CopyOnWriteArrayList<String>()
    @Volatile private var held: CompletableDeferred<Unit>? = null
    private var wrappedMasterKey: String? = null
    private var record: String? = null
    private val wrapped = mutableMapOf<KernelCategory, String>()

    /** La prochaine relecture d'état attend [releaseStatus]. */
    fun holdNextStatus() {
        held = CompletableDeferred()
    }

    fun releaseStatus() {
        held?.complete(Unit)
    }

    override suspend fun status(): KernelStatus {
        held?.let {
            statusHeld = true
            it.await()
            held = null
        }
        statusFailure?.let { throw it }
        return when {
            hasVault -> KernelStatus(
                codeKind = codeKind,
                state = KernelStatus.State.ACTIVE, ready = true, epoch = 1, consecutiveFailures = failures, lockedUntil = lockedUntil, unlockRetryAt = unlockRetryAt,
                attemptsBeforeNextConsequence = if (nextFailureDestroys) 1 else 3, nextFailureDestroys = nextFailureDestroys,
                categories = KernelCategory.entries.map { KernelStatus.Category(it, KernelCategoryMode.INHERITED, 0) },
            )
            destroyedAt != null -> KernelStatus(state = KernelStatus.State.DESTROYED, destroyedAt = destroyedAt, reason = "USER_REQUEST")
            else -> KernelStatus(state = KernelStatus.State.NO_VAULT)
        }
    }

    override suspend fun setupTrial(proposal: KernelSetupProposal, startLoginRequest: String): KernelCodeTrial? =
        KernelCodeTrial(proposal.wrappedMasterKey, loginResponse = proposal.registrationRecord, trialToken = "trial", categories = proposal.categories)

    override suspend fun codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String, startLoginRequest: String, session: String, recoveryKey: String?): KernelCodeTrial? =
        KernelCodeTrial(wrappedKey, loginResponse = registrationRecord, trialToken = "trial")

    override suspend fun setupStart(registrationRequest: String): KernelSetupStarted {
        setupFailure?.let { throw it }
        return KernelSetupStarted("setup-response")
    }

    override suspend fun setupFinish(proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?): KernelSessionGrant {
        hasVault = true
        codeKind = proposal.codeKind
        record = proposal.registrationRecord
        wrappedMasterKey = proposal.wrappedMasterKey
        proposal.categories.forEach { wrapped[it.category] = it.wrappedKey }
        return grant()
    }

    private fun grant() = KernelSessionGrant(
        sessionToken = "s1", expiresAt = "2999-01-01T00:00:00Z", epoch = 1, target = "VAULT", wrappedMasterKey = wrappedMasterKey,
        categories = wrapped.map { (category, key) -> KernelSessionGrant.CategoryKey(category, KernelCategoryMode.INHERITED, key) },
    )

    override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted {
        tries.incrementAndGet()
        return KernelUnlockStarted(loginId = "login", loginResponse = record.orEmpty(), expiresAt = "2999-01-01T00:00:00Z")
    }

    override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?) = grant()

    override suspend fun unlockAbort(loginId: String, position: KernelAlertPosition?): KernelServiceError = KernelServiceError.SessionRequired

    override suspend fun setAlertPosition(enabled: Boolean, session: String): KernelStatus = status()

    override suspend fun lock(session: String) {
        revoked += session
    }

    override suspend fun codeStart(target: String, registrationRequest: String, session: String) = "code-response"

    override suspend fun codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?, recoveryKey: String?): KernelStatus {
        codeFailure?.let { throw it }
        this.codeKind = codeKind
        return status()
    }

    override suspend fun keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) = Unit

    override suspend fun createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String, cipherSize: Long, partCount: Int, session: String) =
        KernelService.CreatedItem(clientItemId, isCommitted = true)

    override suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String) = Unit

    override suspend fun commitItem(itemId: String, session: String) = Unit

    override suspend fun items(category: KernelCategory, cursor: String?, session: String) = KernelService.ItemPage(emptyList(), null)

    override suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray = ByteArray(0)

    override suspend fun deleteItem(itemId: String, session: String) = Unit

    override suspend fun attempts(session: String): List<KernelAttemptRow> = emptyList()

    override suspend fun destroy(accountPassword: String) {
        if (accountPassword != "pw") throw KernelServiceError.InvalidPassword
        hasVault = false
        destroyedAt = "2026-12-18T10:00:00Z"
    }
}

internal class HostClients : KernelClientProviding {
    override suspend fun client(): KernelOpaqueClient = HostOpaque()
}

/** Aucun `kernel:state` : la destruction doit se rendre sans son écho. */
internal object SilentStateEvents : KernelStateEvents {
    override val events: Flow<KernelStateEvent> = emptyFlow()
}

internal object StillForeground : KernelForeground {
    override fun observe(onBackground: () -> Unit, onForeground: () -> Unit): () -> Unit = {}
}
