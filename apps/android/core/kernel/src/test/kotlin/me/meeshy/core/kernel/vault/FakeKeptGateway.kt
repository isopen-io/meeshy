package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelKeptCreated
import me.meeshy.core.kernel.service.KernelKeptDeposit
import me.meeshy.core.kernel.service.KernelKeptPage
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelStatus

/** La passerelle en mémoire, avec le dossier `KEPT` : une seule clé par dossier, dépôt idempotent, liste validée seule. */
internal class FakeKeptGateway(val base: FakeGateway = FakeGateway(), private val pageSize: Int = 60) :
    KernelServiceProviding by base, KernelKeptServiceProviding {
    var servesFolders = true
    var folderKey: String? = null
    var foundings = 0
    val rows = mutableListOf<KernelKeptRow>()
    val deposits = mutableListOf<KernelKeptDeposit>()
    val committed = mutableSetOf<String>()
    val downloads = mutableListOf<Int>()
    var onUpload: suspend () -> Unit = {}
    var onCreate: suspend () -> Unit = {}
    var onList: suspend () -> Unit = {}
    var onEnsureFolder: suspend () -> Unit = {}
    var onCommit: suspend () -> Unit = {}
    var nextCursor: (String?) -> String? = { it }

    /** Le retrait n'atteint pas la passerelle. */
    var failDeletes = 0

    /** La passerelle répond [refusal] au retrait, sans l'exécuter. */
    var refuseDeletes = 0
    var refusal: KernelServiceError = KernelServiceError.SessionRequired
    var onDelete: suspend () -> Unit = {}

    /** Le retrait est fait, sa réponse se perd. */
    var loseDeleteAnswers = 0
    var uploads = 0
    var loseCommitAnswer = false
    var served: (KernelKeptRow) -> KernelKeptRow = { it }

    private fun shown() = rows.filter { it.id in committed }.asReversed()

    override suspend fun status(): KernelStatus {
        if (!servesFolders) return base.status()
        val status = base.status().copy(supportedFolders = listOf(KernelKept.FOLDER))
        if (status.state != KernelStatus.State.ACTIVE) return status
        return status.copy(folders = listOf(KernelStatus.Folder(KernelKept.FOLDER, folderKey != null, shown().size)))
    }

    override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?): KernelSessionGrant {
        val grant = base.unlockFinish(loginId, finishLoginRequest, session, position)
        return if (grant.target == "VAULT") grant.copy(folders = folderKey?.let { listOf(KernelSessionGrant.FolderKey(KernelKept.FOLDER, it)) }.orEmpty()) else grant
    }

    override suspend fun ensureKeptFolder(wrappedKey: String, session: String): String {
        foundings += 1
        onEnsureFolder()
        return folderKey ?: wrappedKey.also { folderKey = it }
    }

    override suspend fun createKeptItem(item: KernelKeptDeposit, session: String): KernelKeptCreated {
        deposits += item
        val row = rows.firstOrNull { it.clientItemId == item.clientItemId }
            ?: KernelKeptRow("k${rows.size}", item.clientItemId, item.partCount, item.encryptedManifest, item.wrappedDek, "2026-12-23T10:%02d:00.000Z".format(rows.size))
                .also { rows += it }
        onCreate()
        return KernelKeptCreated(row.id, row.id in committed, row.wrappedDek)
    }

    override suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String) {
        onUpload()
        uploads += 1
        base.uploadPart(itemId, index, bytes, session)
    }

    override suspend fun commitItem(itemId: String, session: String) {
        committed += itemId
        onCommit()
        if (loseCommitAnswer) {
            loseCommitAnswer = false
            throw java.io.IOException("réponse perdue")
        }
    }

    override suspend fun keptItems(cursor: String?, session: String): KernelKeptPage {
        onList()
        val from = cursor?.toInt() ?: 0
        val all = shown()
        return KernelKeptPage(all.drop(from).take(pageSize).map(served), (from + pageSize).takeIf { it < all.size }?.toString().let(nextCursor))
    }

    override suspend fun keptItem(itemId: String, session: String): KernelKeptRow = served(rows.first { it.id == itemId })

    override suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray {
        downloads += index
        return base.downloadPart(itemId, index, session)
    }

    override suspend fun deleteItem(itemId: String, session: String) {
        onDelete()
        if (refuseDeletes > 0) {
            refuseDeletes -= 1
            throw refusal
        }
        if (failDeletes > 0) {
            failDeletes -= 1
            throw java.io.IOException("coupure")
        }
        if (!rows.removeAll { it.id == itemId }) throw KernelServiceError.Invalid("KERNEL_INVALID_INPUT", "not-found")
        committed -= itemId
        if (loseDeleteAnswers > 0) {
            loseDeleteAnswers -= 1
            throw java.io.IOException("réponse perdue")
        }
    }
}
