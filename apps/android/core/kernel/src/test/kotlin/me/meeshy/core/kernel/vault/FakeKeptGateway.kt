package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelCodeProof
import me.meeshy.core.kernel.service.KernelKeptCreated
import me.meeshy.core.kernel.service.KernelKeptDeposit
import me.meeshy.core.kernel.service.KernelKeptMove
import me.meeshy.core.kernel.service.KernelKeptPage
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.service.KernelUnlockStarted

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

    /** Un genre gardé à part : sa clé, son mode, et les sessions qui ont donné son code. */
    class Apart(var wrappedKey: String, var mode: String = "INHERITED") {
        val openIn = mutableSetOf<String>()
    }

    /** Faux : une passerelle d'avant #26896. */
    var separates = true
    val apart = mutableMapOf<String, Apart>()

    /** Où est chaque ligne ; absente, au dossier commun. */
    val places = mutableMapOf<String, String>()
    val moves = mutableListOf<Triple<String, String, List<KernelKeptMove>>>()
    var onMove: suspend () -> Unit = {}

    /** Le rangement est fait, sa réponse se perd. */
    var loseMoveAnswers = 0
    var onListApart: suspend () -> Unit = {}
    private val logins = mutableMapOf<String, String>()

    fun shown(folder: String = KernelKept.FOLDER) = rows.filter { it.id in committed && placeOf(it.id) == folder }.asReversed()

    fun placeOf(id: String) = places[id] ?: KernelKept.FOLDER

    /** Un dossier à code propre que cette session n'a pas ouvert. */
    private fun requireOpen(folder: String, session: String) {
        val held = apart[folder] ?: return
        if (held.mode == "OWN_CODE" && session !in held.openIn) throw KernelServiceError.SessionRequired
    }

    override suspend fun status(): KernelStatus {
        if (!servesFolders) return base.status()
        val status = base.status().copy(supportedFolders = listOf(KernelKept.FOLDER) + KernelSeparateFolder.entries.map { it.folder }.takeIf { separates }.orEmpty())
        if (status.state != KernelStatus.State.ACTIVE) return status
        return status.copy(
            folders = listOf(KernelStatus.Folder(KernelKept.FOLDER, folderKey != null, shown().size)) +
                apart.map { (folder, held) -> KernelStatus.Folder(folder, true, shown(folder).size, held.mode, base.recoverable(folder, held.mode == "OWN_CODE")) },
        )
    }

    override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted =
        base.unlockStart(target, startLoginRequest, session).also { logins[it.loginId] = target }

    override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?): KernelSessionGrant {
        apart[logins.getValue(loginId)]?.let { held ->
            held.openIn += session!!
            val target = logins.getValue(loginId)
            return KernelSessionGrant(session, "2999-01-01T00:00:00Z", epoch = 1, target = target, folders = listOf(KernelSessionGrant.FolderKey(target, held.wrappedKey, base.recoverable(target, held.mode == "OWN_CODE"))))
        }
        val grant = base.unlockFinish(loginId, finishLoginRequest, session, position, recover)
        if (recover != null) apart[recover]?.let { it.openIn += grant.sessionToken }
        return if (grant.target == "VAULT") grant.copy(folders = folderKey?.let { listOf(KernelSessionGrant.FolderKey(KernelKept.FOLDER, it)) }.orEmpty()) else grant
    }

    override suspend fun ensureKeptFolder(wrappedKey: String, session: String): String {
        foundings += 1
        onEnsureFolder()
        return folderKey ?: wrappedKey.also { folderKey = it }
    }

    override suspend fun ensureSeparateFolder(folder: String, wrappedKey: String, session: String): String? =
        apart.getOrPut(folder) { Apart(wrappedKey) }.takeIf { it.mode == "INHERITED" }?.wrappedKey

    override suspend fun codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?, recoveryKey: String?): KernelStatus {
        val held = apart[target] ?: return base.codeFinish(target, mode, registrationRecord, wrappedKey, session, origin, proof, codeKind, recoveryKey)
        base.onCodeFinish()
        registrationRecord?.let { base.records[target] = it }
        base.keepCopy(target, recoveryKey)
        held.wrappedKey = wrappedKey
        held.mode = mode.name
        held.openIn.clear()
        held.openIn += session
        return status()
    }

    override suspend fun moveKeptItems(items: List<KernelKeptMove>, from: String, to: String, session: String): List<String> {
        onMove()
        requireOpen(from, session)
        requireOpen(to, session)
        moves += Triple(from, to, items)
        val done = items.filter { move -> rows.any { it.id == move.id } && placeOf(move.id) in setOf(from, to) }
        done.filter { placeOf(it.id) == from }.forEach { move ->
            val at = rows.indexOfFirst { it.id == move.id }
            rows[at] = rows[at].copy(wrappedDek = move.wrappedDek)
            places[move.id] = to
        }
        if (loseMoveAnswers > 0) {
            loseMoveAnswers -= 1
            throw java.io.IOException("réponse perdue")
        }
        return done.map { it.id }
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

    override suspend fun keptItems(cursor: String?, session: String): KernelKeptPage = keptItems(KernelKept.FOLDER, cursor, session)

    override suspend fun keptItems(folder: String, cursor: String?, session: String): KernelKeptPage {
        if (folder == KernelKept.FOLDER) onList() else onListApart()
        requireOpen(folder, session)
        val from = cursor?.toInt() ?: 0
        val all = shown(folder)
        return KernelKeptPage(all.drop(from).take(pageSize).map(served), (from + pageSize).takeIf { it < all.size }?.toString().let(nextCursor))
    }

    override suspend fun keptItem(itemId: String, session: String): KernelKeptRow {
        requireOpen(placeOf(itemId), session)
        return served(rows.first { it.id == itemId })
    }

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
        requireOpen(placeOf(itemId), session)
        if (!rows.removeAll { it.id == itemId }) throw KernelServiceError.Invalid("KERNEL_INVALID_INPUT", "not-found")
        committed -= itemId
        if (loseDeleteAnswers > 0) {
            loseDeleteAnswers -= 1
            throw java.io.IOException("réponse perdue")
        }
    }
}
