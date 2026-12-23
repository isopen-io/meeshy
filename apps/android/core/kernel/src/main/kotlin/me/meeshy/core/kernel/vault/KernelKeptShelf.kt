package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptReading
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.service.KernelKeptCreated
import me.meeshy.core.kernel.service.KernelKeptDeposit
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding

/**
 * Les messages gardés : garder, lister, ouvrir, supprimer (#26055). Comme [KernelLibrary], toute opération retient
 * l'époque du coffre à son départ, et quitter le Kernel la rend vaine. Rien ne s'efface sur la parole de la passerelle :
 * une ligne illisible ou introuvable se montre, seul [delete] en retire une.
 */
public class KernelKeptShelf internal constructor(
    private val vault: KernelVault,
    private val service: KernelServiceProviding,
    private val keptService: KernelKeptServiceProviding?,
    private val crypto: CoroutineDispatcher,
) {
    private val mutable = MutableStateFlow(KernelKeptState())
    public val state: StateFlow<KernelKeptState> = mutable.asStateFlow()

    private val listing = Mutex()
    private val founding = Mutex()
    private var cursor: String? = null

    /** Cette passerelle sait garder un message, que le Kernel existe ou non. `false` : l'entrée « Ajouter au Kernel » est ABSENTE. */
    public val isAvailable: Boolean get() = keptService != null && vault.state.value.status?.supportedFolders?.contains(KernelKept.FOLDER) == true

    /** Le compte servi, lisible avant l'ouverture ; `null` sans Kernel actif. */
    public val servedCount: Int? get() = folder()?.itemCount

    private fun folder() = vault.state.value.status?.folders?.firstOrNull { it.folder == KernelKept.FOLDER }

    // Clé du dossier

    /** Pose la clé du dossier, coffre ouvert. À appeler avant [KernelVault.narrowKeys], qui efface la clé maîtresse. */
    public suspend fun prepare(): Boolean = guarded(false) {
        folderKey(vault.epoch, vault.session()).fill(0)
        true
    }

    /**
     * La clé du dossier, créée au premier message gardé. La passerelle rend celle qui est EN PLACE : un autre appareil a
     * pu la poser le premier, et la sienne est la seule bonne.
     */
    private suspend fun folderKey(startedAt: Int, token: String): ByteArray = founding.withLock {
        stillInside(startedAt)
        vault.ring.keptKey()?.let { return it }
        val remote = keptService ?: throw KernelServiceError.Unavailable
        val masterKey = vault.ring.masterKey() ?: throw KernelServiceError.SessionRequired
        masterKey.use { mk ->
            val wrapped = KernelCrypto.randomKey().use { KernelCrypto.wrapCategoryKey(it, mk, KernelKept.FOLDER) }
            val key = KernelCrypto.unwrapCategoryKey(remote.ensureKeptFolder(wrapped, token), mk, KernelKept.FOLDER)
            if (!vault.ring.addKept(startedAt, key)) {
                key.fill(0)
                throw KernelLeftDuringOperation()
            }
            key
        }
    }

    // Garder

    /**
     * Garde [draft]. [recheck] relit le portillon ([me.meeshy.core.kernel.kept.KernelKeptGate]) sur l'état LOCAL juste
     * avant la validation : un message supprimé pendant l'envoi n'est pas gardé, et son dépôt est retiré. Un échec se
     * rejoue avec le MÊME brouillon ; sinon, [abandon]. Deux gardes du même brouillon n'en font qu'une.
     */
    public suspend fun keep(draft: KernelKeptDraft, progress: (Double) -> Unit = {}, recheck: suspend () -> KernelKeptRefusal?): KernelKeepOutcome =
        vault.working {
            val startedAt = vault.epoch
            draft.turn.withLock {
                draft.keptId?.let { return@working KernelKeepOutcome.Kept(it) }
                var token: String? = null
                try {
                    val outcome = coroutineScope {
                        if (!draft.begin(currentCoroutineContext().job)) return@coroutineScope KernelKeepOutcome.Abandoned
                        send(draft, startedAt, vault.session().also { token = it }, progress, recheck)
                    }
                    draft.end()
                    outcome
                } catch (cancelled: CancellationException) {
                    if (!draft.end()) throw cancelled
                    withContext(NonCancellable) { withdraw(draft, token) }
                    currentCoroutineContext().ensureActive()
                    KernelKeepOutcome.Abandoned
                } catch (error: Exception) {
                    if (draft.end()) {
                        withdraw(draft, token)
                        KernelKeepOutcome.Abandoned
                    } else {
                        KernelKeepOutcome.Failed(failed(error, startedAt))
                    }
                } finally {
                    draft.end()
                }
            }.also {
                if (it is KernelKeepOutcome.Kept && vault.epoch == startedAt) {
                    reload()
                    vault.refresh()
                }
            }
        }

    /** Dépose, envoie, relit le portillon, valide. Renoncer annule ce travail ; l'appelant retire alors le dépôt. */
    private suspend fun send(
        draft: KernelKeptDraft,
        startedAt: Int,
        token: String,
        progress: (Double) -> Unit,
        recheck: suspend () -> KernelKeptRefusal?,
    ): KernelKeepOutcome {
        val created = deposit(draft, startedAt, token)
        if (!created.isCommitted) {
            sendParts(draft, created, startedAt, token, progress)
            val refusal = recheck()
            stillInside(startedAt)
            currentCoroutineContext().ensureActive()
            if (refusal != null) {
                draft.refuse()
                withContext(NonCancellable) { withdraw(draft, token) }
                return KernelKeepOutcome.Refused(refusal)
            }
            withContext(NonCancellable) { service.commitItem(created.id, token) }
        }
        if (!draft.kept(created.id)) throw CancellationException()
        return KernelKeepOutcome.Kept(created.id)
    }

    /**
     * Renonce à [draft], garde en cours comprise : sa clé s'efface et son dépôt se retire, ou expire sous 24 heures si le
     * Kernel est fermé. Un message DÉJÀ gardé reste : seul [delete] en efface un.
     */
    public fun abandon(draft: KernelKeptDraft) {
        draft.abandon() ?: return
        val token = vault.ring.session(vault.now())
        vault.launch { withdraw(draft, token) }
    }

    /**
     * Le résumé ET l'enveloppe sous UNE copie privée de la clé, qu'un renoncement ne peut pas effacer en cours de route.
     * Un dépôt parti va au bout, pour connaître l'élément à retirer si l'on a renoncé entre-temps.
     */
    private suspend fun deposit(draft: KernelKeptDraft, startedAt: Int, token: String): KernelKeptCreated {
        val remote = keptService ?: throw KernelServiceError.Unavailable
        val sealed = folderKey(startedAt, token).use { key ->
            (draft.itemKey.copy() ?: throw CancellationException()).use { dek ->
                withContext(crypto) {
                    KernelKeptDeposit(
                        clientItemId = draft.clientItemId,
                        encryptedManifest = KernelCrypto.sealManifestJson(draft.manifestJson, dek),
                        wrappedDek = KernelCrypto.wrapItemKey(dek, key, draft.clientItemId),
                        cipherSize = KernelCrypto.cipherSize(draft.content.size),
                        partCount = KernelCrypto.partCount(draft.content.size),
                    )
                }
            }
        }
        stillInside(startedAt)
        currentCoroutineContext().ensureActive()
        val created = withContext(NonCancellable) { remote.createKeptItem(sealed, token).also { draft.depositId = it.id } }
        currentCoroutineContext().ensureActive()
        return created
    }

    /** Les parts se scellent sous la clé que la passerelle TIENT pour cet élément, relue dans l'enveloppe qu'elle rend. */
    private suspend fun sendParts(draft: KernelKeptDraft, created: KernelKeptCreated, startedAt: Int, token: String, progress: (Double) -> Unit) {
        val dek = folderKey(startedAt, token).use { KernelCrypto.unwrapItemKey(created.wrappedDek, it, draft.clientItemId) }
        dek.use {
            val count = KernelCrypto.partCount(draft.content.size)
            for (index in 0 until count) {
                stillInside(startedAt)
                val part = withContext(crypto) { KernelCrypto.sealPart(draft.content, index, dek) }
                stillInside(startedAt)
                service.uploadPart(created.id, index, part, token)
                progress((index + 1).toDouble() / count)
            }
        }
        stillInside(startedAt)
    }

    /** Un dépôt jamais validé que la passerelle ne retire pas ici, elle le balaie d'elle-même sous 24 heures. */
    private suspend fun withdraw(draft: KernelKeptDraft, token: String?) {
        val itemId = draft.depositId ?: return
        try {
            service.deleteItem(itemId, token ?: return)
            draft.depositId = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            return
        }
    }

    // Lister

    /** Relit le dossier depuis le début, sans vider ce qui est montré. [preferredLanguages] : le prisme du lecteur, ordonné. */
    public suspend fun reload(preferredLanguages: List<String> = languages): Unit = page(preferredLanguages, fromStart = true)

    /** La page suivante, au défilement. Aucun plafond : seule la fin du dossier arrête. */
    public suspend fun loadMore(): Unit = page(languages, fromStart = false)

    @Volatile
    private var languages: List<String> = emptyList()

    private suspend fun page(preferredLanguages: List<String>, fromStart: Boolean) = listing.withLock {
        val startedAt = vault.epoch
        languages = preferredLanguages
        if (!fromStart && state.value.isComplete) return@withLock
        if (!vault.publishIfInside(startedAt) { mutable.update { it.copy(isLoading = true, problem = null) } }) return@withLock
        try {
            if (folder()?.ready != true && vault.ring.keptKey() == null) {
                vault.publishIfInside(startedAt) { mutable.value = KernelKeptState(isComplete = true) }
                return@withLock
            }
            val remote = keptService ?: throw KernelServiceError.Unavailable
            val token = vault.session()
            val asked = if (fromStart) null else cursor
            val page = remote.keptItems(asked, token)
            val read = folderKey(startedAt, token).use { key -> withContext(crypto) { page.items.map { entry(it, key, preferredLanguages) } } }
            vault.publishIfInside(startedAt) {
                cursor = page.nextCursor
                val before = if (fromStart) emptyList() else state.value.entries
                val known = before.mapTo(HashSet()) { it.id }
                mutable.value = KernelKeptState(
                    entries = before + read.filter { known.add(it.id) },
                    isComplete = page.nextCursor == null || page.nextCursor == asked,
                )
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val problem = failed(error, startedAt)
            vault.publishIfInside(startedAt) { mutable.update { it.copy(problem = problem) } }
        } finally {
            vault.publishIfInside(startedAt) { mutable.update { it.copy(isLoading = false) } }
        }
    }

    private fun entry(row: KernelKeptRow, key: ByteArray, preferredLanguages: List<String>): KernelKeptEntry {
        val summary = when (val reading = reading(row, key)) {
            is KernelKeptReading.Message -> summary(reading.message, preferredLanguages)
            KernelKeptReading.Newer -> KernelKeptSummary.Newer
            KernelKeptReading.Unreadable -> KernelKeptSummary.Unreadable
        }
        return KernelKeptEntry(row.id, KernelPhases.epochMs(row.createdAt), summary, row.clientItemId)
    }

    private fun summary(message: KernelKeptMessage, preferredLanguages: List<String>) = KernelKeptSummary.Message(
        author = message.author.displayName,
        sentAtEpochMs = KernelPhases.epochMs(message.sentAt),
        messageType = message.messageType,
        excerpt = message.text?.served(preferredLanguages)?.takeIf { it.isNotBlank() }?.let(::excerpt),
        pieceCount = message.pieces.size,
    )

    /** Sans couper un caractère en deux. */
    private fun excerpt(text: String): String =
        if (text.codePointCount(0, text.length) <= EXCERPT_LENGTH) text else text.substring(0, text.offsetByCodePoints(0, EXCERPT_LENGTH))

    /** Une clé, un manifeste ou un corps refusés : illisible. La passerelle n'y peut rien changer sans que cela se voie. */
    private fun reading(row: KernelKeptRow, key: ByteArray): KernelKeptReading = try {
        KernelCrypto.unwrapItemKey(row.wrappedDek, key, row.clientItemId)
            .use { KernelKept.read(KernelCrypto.openManifestJson(row.encryptedManifest, it), row.partCount) }
    } catch (_: KernelCryptoException) {
        KernelKeptReading.Unreadable
    }

    // Ouvrir

    /** Relit l'élément entier. Une ligne servie pour un AUTRE élément est illisible. */
    public suspend fun open(entry: KernelKeptEntry): KernelKeptOpening {
        val startedAt = vault.epoch
        return try {
            val remote = keptService ?: throw KernelServiceError.Unavailable
            val token = vault.session()
            val row = remote.keptItem(entry.id, token)
            val reading = folderKey(startedAt, token).use { key -> withContext(crypto) { reading(row, key) } }
            stillInside(startedAt)
            when {
                row.id != entry.id || row.clientItemId != entry.clientItemId -> KernelKeptOpening.Unreadable
                reading is KernelKeptReading.Message -> KernelKeptOpening.Opened(KernelKeptContents(reading.message, row, reading.plainSize))
                reading is KernelKeptReading.Newer -> KernelKeptOpening.Newer
                else -> KernelKeptOpening.Unreadable
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            KernelKeptOpening.Failed(failed(error, startedAt))
        }
    }

    /**
     * Les octets de [piece], remis dans l'ordre à [sink], part après part : seules les parts qui la portent se
     * téléchargent. Chaque morceau est authentifié avant d'être remis, et s'efface au retour de [sink]. Un échec lève
     * une exception ([KernelPhases.problem] la dit) ; ce que [sink] a déjà écrit est alors à jeter.
     */
    public suspend fun read(contents: KernelKeptContents, piece: KernelKeptPiece, progress: (Double) -> Unit = {}, sink: suspend (ByteArray) -> Unit) {
        require(piece in contents.message.pieces)
        val startedAt = vault.epoch
        val token = vault.session()
        val dek = folderKey(startedAt, token).use { KernelCrypto.unwrapItemKey(contents.row.wrappedDek, it, contents.row.clientItemId) }
        val span = KernelKeptSpan.of(piece)
        dek.use {
            span.parts.forEachIndexed { rank, part ->
                stillInside(startedAt)
                val sealed = service.downloadPart(contents.id, part, token)
                val plain = withContext(crypto) { KernelCrypto.openPart(sealed, part, contents.plainSize, dek) }
                plain.use {
                    stillInside(startedAt)
                    plain.copyOfRange(span.within(part, plain.size)).use { chunk -> sink(chunk) }
                }
                progress((rank + 1).toDouble() / span.parts.count())
            }
        }
    }

    private fun ByteArray.copyOfRange(range: IntRange): ByteArray = copyOfRange(range.first, range.last + 1)

    // Supprimer

    /** Le seul geste qui efface un message gardé. Un élément déjà absent de la passerelle quitte aussi la liste. */
    public suspend fun delete(entry: KernelKeptEntry): Boolean = vault.working {
        val startedAt = vault.epoch
        try {
            try {
                service.deleteItem(entry.id, vault.session())
            } catch (error: KernelServiceError.Invalid) {
                if (error.reason != "not-found") throw error
            }
            vault.publishIfInside(startedAt) { mutable.update { s -> s.copy(entries = s.entries.filter { it.id != entry.id }) } }
            vault.refresh()
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failed(error, startedAt)
            false
        }
    }

    // Mémoire

    internal fun forget() {
        cursor = null
        mutable.value = KernelKeptState()
    }

    private fun stillInside(startedAt: Int) {
        if (vault.epoch != startedAt) throw KernelLeftDuringOperation()
    }

    /** Ce que l'échec dit. Une session perdue referme le coffre, comme partout ailleurs. */
    private fun failed(error: Exception, startedAt: Int): KernelProblem {
        if (vault.epoch != startedAt || error is KernelLeftDuringOperation) return KernelProblem.LOCKED
        vault.handle(error)
        return KernelPhases.problem(error)
    }

    private suspend fun <T> guarded(otherwise: T, block: suspend () -> T): T {
        val startedAt = vault.epoch
        return try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failed(error, startedAt)
            otherwise
        }
    }

    private companion object {
        const val EXCERPT_LENGTH = 200
    }
}
