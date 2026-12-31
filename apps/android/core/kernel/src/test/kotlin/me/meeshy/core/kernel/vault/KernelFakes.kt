package me.meeshy.core.kernel.vault

import java.security.MessageDigest
import me.meeshy.core.kernel.KernelAttemptPolicy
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
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelSetupProposal
import me.meeshy.core.kernel.service.KernelSetupStarted
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.service.KernelUnlockFailure
import me.meeshy.core.kernel.service.KernelUnlockStarted

/**
 * Un OPAQUE de témoin : l'enregistrement retient le code, la connexion ne rend une clé d'export qu'au même code.
 * La clé d'export dépend du code seul, comme une connexion réussie la redonne.
 */
internal class FakeOpaque : KernelOpaqueClient {
    override suspend fun startRegistration(code: String) = KernelOpaqueStarted(state = code, request = "reg")
    override suspend fun finishRegistration(code: String, state: String, response: String) =
        KernelOpaqueRegistered(record = "rec:$code", exportKey = exportKey(code))
    override suspend fun startLogin(code: String) = KernelOpaqueStarted(state = code, request = "login")
    override suspend fun finishLogin(code: String, state: String, response: String): KernelOpaqueLoggedIn? =
        if (response == "rec:$code") KernelOpaqueLoggedIn(finishRequest = "fin", exportKey = exportKey(code)) else null

    companion object {
        fun exportKey(code: String): String =
            KernelBase64Url.encode(MessageDigest.getInstance("SHA-256").digest("export:$code".encodeToByteArray()))
    }
}

/** Une passerelle en mémoire, fidèle au contrat de `/me/kernel` pour ce que le coffre en lit. */
internal class FakeGateway(private val pageSize: Int = 60) : KernelServiceProviding {
    var hasVault = false
    var failures = 0
    val records = mutableMapOf<String, String>()
    var wrappedMasterKey: String? = null
    val categories = mutableMapOf<KernelCategory, Pair<KernelCategoryMode, String>>()
    /** Faux : une passerelle d'avant #26902, qui compte les codes de dossier et n'en garde aucune copie. */
    var recovers = true
    /** La copie de chaque dossier sous la clé maîtresse. */
    val copies = mutableMapOf<String, String>()
    val items = mutableListOf<KernelItemRow>()
    val parts = mutableMapOf<Pair<String, Int>, ByteArray>()
    val revoked = mutableListOf<String>()
    val committed = mutableSetOf<String>()
    var failUploads = 0
    val aborted = mutableListOf<String>()
    val origins = mutableListOf<String?>()
    /** L'époque que la création a nommée. */
    var createdEpoch: Int? = null
    var attemptRows: List<KernelAttemptRow> = emptyList()
    val attemptSessions = mutableListOf<String>()
    var onUnlockStart: suspend () -> Unit = {}
    var onUnlockFinish: suspend () -> Unit = {}
    var onDownloadPart: suspend (Int) -> Unit = {}
    var onStatus: suspend () -> Unit = {}
    var onCodeFinish: suspend () -> Unit = {}
    var onCreateItem: suspend () -> Unit = {}
    /** Posé : une destruction laisse sa trace, et l'état relu dit « détruit » plutôt que « aucun coffre ». */
    var destroyedAt: String? = null
    var destroyReason = "USER_REQUEST"
    /** Les codes partis, justes ou non. */
    val tries: Int get() = logins.size
    /** Ce que la passerelle répond à un essai faux ; `null` ⇒ le compte ordinaire, effacement compris. */
    var onUnlockAbort: suspend () -> KernelServiceError? = { null }
    /** La fin de la pause N4 que la passerelle sert, en ISO ; `null` ⇒ aucune pause. */
    var lockedUntil: String? = null
    private var sessions = 0
    private var logins = mutableMapOf<String, String>()
    private var clock = 0

    private fun grant(target: String?, withKeys: List<KernelSessionGrant.CategoryKey>, mk: String?) =
        KernelSessionGrant(sessionToken = "s${++sessions}", expiresAt = "2999-01-01T00:00:00Z", epoch = 1, target = target,
            wrappedMasterKey = mk, categories = withKeys)

    fun recoverable(target: String, hasOwnCode: Boolean): Boolean? = if (recovers && hasOwnCode) target in copies else null

    private fun keys() = categories.map { (c, v) -> KernelSessionGrant.CategoryKey(c, v.first, v.second, recoverable(c.name, v.first == KernelCategoryMode.OWN_CODE)) }

    override suspend fun status(): KernelStatus {
        onStatus()
        return currentStatus()
    }

    private fun currentStatus(): KernelStatus =
        if (!hasVault) destroyedAt?.let { KernelStatus(state = KernelStatus.State.DESTROYED, destroyedAt = it, reason = destroyReason) }
            ?: KernelStatus(state = KernelStatus.State.NO_VAULT)
        else KernelStatus(
            state = KernelStatus.State.ACTIVE, ready = true, epoch = 1, consecutiveFailures = failures, alertPosition = alertPosition,
            lockedUntil = lockedUntil, attemptsBeforeNextConsequence = 3 - failures % 3,
            nextFailureDestroys = KernelAttemptPolicy.nextFailureDestroys(failures),
            categories = KernelCategory.entries.map { c ->
                KernelStatus.Category(c, categories[c]?.first ?: KernelCategoryMode.INHERITED, items.count { it.category == c }, recoverable(c.name, categories[c]?.first == KernelCategoryMode.OWN_CODE))
            },
        )

    /** Vrai : la clé arrive altérée d'un bit. [knowsTrials] faux : une passerelle d'avant #26067. */
    var altersWrappedKeys = false
    var knowsTrials = true
    var onCodeTrial: suspend () -> Unit = {}
    var onItems: suspend (KernelCategory) -> Unit = {}
    val proofs = mutableListOf<KernelCodeProof?>()

    /** Le réglage servi (`null` : une passerelle d'avant #22777) et la position jointe à chaque essai. */
    var alertPosition: Boolean? = false
    val positions = mutableListOf<KernelAlertPosition?>()

    /** La forme déclarée avec chaque code posé (#22929), dans l'ordre. */
    val codeKinds = mutableListOf<Pair<String, KernelCodeKind?>>()

    /** Vrai : seule une clé de dossier arrive altérée à la création (#26438). */
    var altersOneFolder = false

    private fun oneBitOff(wrapped: String) = KernelBase64Url.encode(KernelBase64Url.decode(wrapped)!!.also { it[20] = (it[20].toInt() xor 1).toByte() })

    private fun trial(record: String, wrapped: String): KernelCodeTrial? {
        if (!knowsTrials) return null
        val received = if (altersWrappedKeys) oneBitOff(wrapped) else wrapped
        return KernelCodeTrial(received, loginResponse = record, trialToken = "trial")
    }

    override suspend fun setupTrial(proposal: KernelSetupProposal, startLoginRequest: String) =
        trial(proposal.registrationRecord, proposal.wrappedMasterKey)?.copy(
            categories = proposal.categories.map { if (altersOneFolder && it.category == KernelCategory.DOCUMENT) it.copy(wrappedKey = oneBitOff(it.wrappedKey)) else it },
        )

    override suspend fun codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String, startLoginRequest: String, session: String, recoveryKey: String?): KernelCodeTrial? {
        onCodeTrial()
        return trial(registrationRecord, wrappedKey)
    }

    override suspend fun setupStart(registrationRequest: String) = KernelSetupStarted("setup-response", epoch = 4)

    override suspend fun setupFinish(proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?): KernelSessionGrant {
        createdEpoch = proposal.epoch
        proofs += proof
        if (hasVault) throw KernelServiceError.AlreadyExists
        hasVault = true
        origins += origin
        records["VAULT"] = proposal.registrationRecord
        wrappedMasterKey = proposal.wrappedMasterKey
        codeKinds += "VAULT" to proposal.codeKind
        proposal.categories.forEach { this.categories[it.category] = KernelCategoryMode.INHERITED to it.wrappedKey }
        return grant("VAULT", keys(), wrappedMasterKey)
    }

    override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted {
        onUnlockStart()
        val id = "login${logins.size}"
        logins[id] = target
        return KernelUnlockStarted(loginId = id, loginResponse = records.getValue(target), expiresAt = "2999-01-01T00:00:00Z")
    }

    override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?): KernelSessionGrant {
        positions += position
        onUnlockFinish()
        val target = logins.getValue(loginId)
        if (target == "VAULT" || !recovers) failures = 0
        if (recovers && recover != null) {
            return KernelSessionGrant(session!!, "2999-01-01T00:00:00Z", epoch = 1, target = target, wrappedMasterKey = wrappedMasterKey,
                recovery = copies[recover]?.let { KernelSessionGrant.Recovery(recover, it) })
        }
        if (target == "VAULT") return grant("VAULT", keys(), wrappedMasterKey)
        val category = KernelCategory.valueOf(target)
        return grant(target, keys().filter { it.category == category }, null)
    }

    override suspend fun unlockAbort(loginId: String, position: KernelAlertPosition?): KernelServiceError {
        aborted += loginId
        positions += position
        if (recovers && logins[loginId] != "VAULT") {
            return KernelServiceError.WrongCode(KernelUnlockFailure(0, null, destroyed = false, attemptsBeforeNextConsequence = 3, nextFailureDestroys = false))
        }
        failures += 1
        onUnlockAbort()?.let { return it }
        if (failures >= KernelAttemptPolicy.DESTROY_AT) erasedByFailures()
        return KernelServiceError.WrongCode(
            KernelUnlockFailure(failures, null, destroyed = !hasVault, 3 - failures % 3, KernelAttemptPolicy.nextFailureDestroys(failures)),
        )
    }

    fun erasedByFailures() {
        hasVault = false
        destroyedAt = "2027-01-15T08:00:00Z"
        destroyReason = "FAILURES"
    }

    override suspend fun setAlertPosition(enabled: Boolean, session: String): KernelStatus {
        alertPosition = enabled
        return currentStatus()
    }

    override suspend fun lock(session: String) { revoked += session }

    override suspend fun codeStart(target: String, registrationRequest: String, session: String) = "code-response"

    override suspend fun codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?, recoveryKey: String?): KernelStatus {
        onCodeFinish()
        proofs += proof
        origins += origin
        codeKinds += target to codeKind
        if (target == "VAULT") {
            records["VAULT"] = registrationRecord!!
            wrappedMasterKey = wrappedKey
        } else {
            registrationRecord?.let { records[target] = it }
            categories[KernelCategory.valueOf(target)] = mode to wrappedKey
        }
        keepCopy(target, recoveryKey)
        return currentStatus()
    }

    /** Sans copie, l'ancienne s'efface : elle ne survit jamais à un changement de code. */
    fun keepCopy(target: String, recoveryKey: String?) {
        if (recoveryKey == null) copies -= target else if (recovers) copies[target] = recoveryKey
    }

    override suspend fun keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) {
        if (!recovers) throw KernelServiceError.Unavailable
        copies.getOrPut(folder) { recoveryKey }
    }

    override suspend fun createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String, cipherSize: Long, partCount: Int, session: String): KernelService.CreatedItem {
        items.firstOrNull { it.clientItemId == clientItemId }?.let { return KernelService.CreatedItem(it.id, isCommitted = it.id in committed) }
        onCreateItem()
        val id = "it${items.size}"
        clock += 1
        items += KernelItemRow(id, clientItemId, category, cipherSize, partCount, encryptedManifest, wrappedDek,
            createdAt = "2026-12-13T10:%02d:00Z".format(clock))
        return KernelService.CreatedItem(id, isCommitted = false)
    }

    override suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String) {
        if (failUploads > 0) {
            failUploads -= 1
            throw java.io.IOException("coupure")
        }
        parts[itemId to index] = bytes
    }

    override suspend fun commitItem(itemId: String, session: String) {
        committed += itemId
    }

    override suspend fun items(category: KernelCategory, cursor: String?, session: String): KernelService.ItemPage {
        onItems(category)
        val all = items.filter { it.category == category }.sortedByDescending { it.createdAt }
        val from = cursor?.toInt() ?: 0
        val page = all.drop(from).take(pageSize)
        val next = (from + pageSize).takeIf { it < all.size }?.toString()
        return KernelService.ItemPage(page, next)
    }

    override suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray {
        onDownloadPart(index)
        return parts.getValue(itemId to index)
    }

    override suspend fun deleteItem(itemId: String, session: String) { items.removeAll { it.id == itemId } }

    override suspend fun attempts(session: String): List<KernelAttemptRow> = attemptRows.also { attemptSessions += session }

    override suspend fun destroy(accountPassword: String) {
        if (accountPassword != "pw") throw KernelServiceError.InvalidPassword
        hasVault = false
    }
}
