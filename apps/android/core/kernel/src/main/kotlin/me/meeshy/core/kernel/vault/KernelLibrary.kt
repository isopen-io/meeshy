package me.meeshy.core.kernel.vault

import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelProvenance
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositServiceProviding
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding

/** Les manifestes déchiffrés, par dossier — jamais un contenu. `listing` : les dossiers en cours de lecture. */
public data class KernelLibraryState(
    val entries: Map<KernelCategory, List<KernelEntry>> = emptyMap(),
    val listing: Set<KernelCategory> = emptySet(),
    /** Les ajouts sans code qui ne s'ouvrent pas (#25158) : montrés, sans contenu. */
    val unreadable: Map<KernelCategory, List<KernelItemRow>> = emptyMap(),
)

/**
 * Les éléments du coffre : lister, ranger, lire, envoyer, retirer (N8 à N11, #23820 à #23824), miroir de
 * `KernelVaultModel+Items` d'iOS. Toute opération retient l'époque du coffre à son départ : quitter le Kernel
 * pendant qu'elle tourne la rend vaine, et rien de ce qu'elle a lu n'est remis à l'appelant.
 */
public class KernelLibrary internal constructor(
    private val vault: KernelVault,
    private val service: KernelServiceProviding,
    private val crypto: CoroutineDispatcher,
) {
    private val mutable = MutableStateFlow(KernelLibraryState())
    public val state: StateFlow<KernelLibraryState> = mutable.asStateFlow()

    /** Les éléments retirés, dans l'ordre, lus et écrits sous le verrou du coffre ([KernelVault.publishIfInside]). */
    private val removed = mutableListOf<String>()

    // Lister (N8, #23824)

    /**
     * Un dossier, page après page : chaque page se déchiffre hors du fil principal et paraît dès qu'elle est lue —
     * une relecture ne raccourcit jamais une liste déjà montrée, et ne ramène jamais un élément retiré pendant qu'elle
     * lisait (#24586). [pageLimit] borne les pages lues. `false` : la lecture a échoué, la liste montrée est celle d'avant.
     */
    public suspend fun loadEntries(category: KernelCategory, pageLimit: Int = Int.MAX_VALUE): Boolean {
        val startedAt = vault.epoch
        val hadKey = vault.deposits.mayJudge(category.name)
        var removedBefore = 0
        val entered = vault.publishIfInside(startedAt) {
            removedBefore = removed.size
            setListing(category, true)
        }
        if (!entered) return false
        val isRead = try {
            readEntries(category, pageLimit, startedAt, removedBefore)
        } finally {
            vault.publishIfInside(startedAt) { setListing(category, false) }
        }
        return if (isRead && !hadKey && vault.deposits.mayJudge(category.name) && hasSealed(category)) loadEntries(category, pageLimit) else isRead
    }

    private suspend fun readEntries(category: KernelCategory, pageLimit: Int, startedAt: Int, removedBefore: Int): Boolean {
        try {
            val token = vault.session()
            val collected = mutableListOf<KernelEntry>()
            val unreadable = mutableListOf<KernelItemRow>()
            var cursor: String? = null
            var pages = 0
            do {
                val page = service.items(category, cursor, token)
                if (vault.epoch != startedAt) return false
                val opened = withContext(crypto) {
                    vault.categoryKey(category).use { ck -> page.items.map { row -> row to open(row, ck) } }
                }
                collected += opened.mapNotNull { it.second }
                unreadable += opened.filter { (row, entry) -> entry == null && row.isDeposit }.map { it.first }
                val published = vault.publishIfInside(startedAt, category) {
                    val gone = removedSince(removedBefore)
                    if ((entries(category)?.size ?: 0) <= collected.count { it.id !in gone }) setEntries(category, collected, unreadable, gone)
                }
                if (!published) return false
                cursor = page.nextCursor
                pages++
            } while (cursor != null && pages < pageLimit && collected.size < LISTING_CEILING)
            return vault.publishIfInside(startedAt, category) { setEntries(category, collected, unreadable, removedSince(removedBefore)) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (vault.epoch == startedAt) vault.handle(error)
            return false
        }
    }

    /** La clé de dépôt d'un dossier est arrivée après sa liste : ce qui ne s'y ouvrait pas se relit. */
    internal suspend fun keyArrived(folder: String) {
        val category = KernelCategory.entries.firstOrNull { it.name == folder && it !in state.value.listing } ?: return
        if (hasSealed(category)) loadEntries(category)
    }

    private fun hasSealed(category: KernelCategory): Boolean = state.value.unreadable[category].orEmpty().any { it.depositSeal != null }

    /**
     * Une fois le code saisi, tout ce qu'il ouvre se déchiffre : chaque dossier lisible dont la liste manque ou dont
     * le compte servi a changé, TOUS EN MÊME TEMPS. Rien de déchiffré n'est écrit sur le disque.
     */
    public suspend fun decodeEverything(firstPagesOnly: Boolean = false, onFolderRead: (done: Int, total: Int) -> Unit = { _, _ -> }) {
        val listing = state.value.listing
        val folders = KernelCategory.entries.filter {
            vault.isReadable(it) && it !in listing && KernelFeed.needsListing(listed(it), vault.servedCount(it))
        }
        val pageLimit = if (firstPagesOnly) 1 else Int.MAX_VALUE
        val done = AtomicInteger()
        coroutineScope {
            folders.map {
                async {
                    loadEntries(it, pageLimit)
                    onFolderRead(done.incrementAndGet(), folders.size)
                }
            }.awaitAll()
        }
    }

    /** Récents : les photos et vidéos des dossiers lisibles qui héritent du code du Kernel, du plus récent au plus ancien. */
    public fun recents(): List<KernelEntry> =
        KernelFeed.merged(KernelFeed.recentFolders(vault::isReadable, vault::mode).map { entries(it).orEmpty() })

    // Ranger (N11)

    /**
     * Chiffre sur l'appareil, envoie les parts, valide. La passerelle ne reçoit que des octets scellés. La garde tient SA
     * copie de la clé et le contenu, du manifeste à la dernière part ; un média relâché ne se range plus. L'élément paraît aussitôt ; [relists] faux laisse
     * à l'appelant d'un lot UNE relecture à la fin ([relist]), au lieu d'une par élément (#24641).
     */
    public suspend fun add(incoming: KernelIncoming, relists: Boolean = true): Boolean = vault.working {
        val plain = incoming.hold() ?: return@working false
        try {
            val itemKey = incoming.itemKey.copy() ?: return@working false
            itemKey.use { add(incoming, plain, it, relists) }
        } finally {
            plain.letGo()
        }
    }

    private suspend fun add(incoming: KernelIncoming, plain: KernelIncoming.Plain, dek: ByteArray, relists: Boolean): Boolean {
        val startedAt = vault.epoch
        return try {
            if (incoming.size > KernelCrypto.MAX_PLAIN_SIZE) throw KernelServiceError.Unavailable
            val token = vault.session()
            val manifest = incoming.manifest(plain, vault.now())
            val partCount = KernelCrypto.partCount(incoming.size)
            val (sealedManifest, wrappedDek) = withContext(crypto) {
                vault.categoryKey(incoming.category).use { ck ->
                    KernelCrypto.sealManifest(manifest, dek) to KernelCrypto.wrapItemKey(dek, ck, incoming.clientItemId)
                }
            }
            incoming.provenance = KernelProvenance.Session
            val created = service.createItem(
                incoming.clientItemId, incoming.category, sealedManifest, wrappedDek,
                KernelCrypto.cipherSize(incoming.size), partCount, token,
            )
            // La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé.
            incoming.mayBeKept = false
            if (!created.isCommitted) {
                sendParts(plain.source, dek, created.id, partCount, token, startedAt)
                commit(incoming, created.id, token)
            }
            if (vault.epoch != startedAt) return true
            show(
                startedAt,
                KernelEntry(
                    created.id,
                    KernelItemRow(
                        id = created.id, clientItemId = incoming.clientItemId, category = incoming.category,
                        cipherSize = KernelCrypto.cipherSize(incoming.size), partCount = partCount, encryptedManifest = sealedManifest,
                        wrappedDek = wrappedDek, createdAt = Instant.ofEpochMilli(vault.now()).toString(),
                    ),
                    manifest,
                ),
            )
            if (relists) relist(setOf(incoming.category))
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (vault.epoch == startedAt) vault.handle(error)
            false
        }
    }

    /** En tête de son dossier s'il est déjà lu ; un dossier jamais lu reste à lire, sans se faire passer pour complet. */
    private fun show(startedAt: Int, entry: KernelEntry) {
        val category = entry.row.category
        vault.publishIfInside(startedAt, category) {
            entries(category)?.let { listed ->
                setEntries(category, listOf(entry) + listed.filter { it.id != entry.id }, state.value.unreadable[category].orEmpty(), emptySet())
            }
        }
    }

    /** Après un ajout ou un lot (#24641) : chaque dossier touché relu UNE fois, puis l'état du coffre. Rien si l'on est sorti. */
    public suspend fun relist(categories: Set<KernelCategory>) {
        val open = KernelCategory.entries.filter { it in categories && vault.isReadable(it) }
        if (open.isEmpty()) return
        open.forEach { loadEntries(it) }
        vault.refresh()
    }

    /** Une part scellée à la fois : la mémoire reste bornée à une part, quelle que soit la source. */
    private suspend fun sendParts(source: KernelPlainSource, dek: ByteArray, itemId: String, partCount: Int, token: String, startedAt: Int) {
        for (index in 0 until partCount) {
            stillInside(startedAt)
            val part = withContext(crypto) { KernelCrypto.sealPart(source, index, dek) }
            stillInside(startedAt)
            service.uploadPart(itemId, index, part, token)
        }
        stillInside(startedAt)
    }

    /** Refusée avant d'agir, la validation n'a rien rangé ; toute autre erreur, ou la garde coupée, laisse le doute. */
    private suspend fun commit(incoming: KernelIncoming, itemId: String, token: String) {
        incoming.mayBeKept = true
        try {
            service.commitItem(itemId, token)
            incoming.mayBeKept = false
        } catch (error: KernelServiceError) {
            if (error is KernelServiceError.SessionRequired || error is KernelServiceError.AccountSessionExpired) incoming.mayBeKept = false
            throw error
        }
    }

    // Lire (N10, #23824)

    /**
     * Le contenu en clair d'un élément, en mémoire. Ses parts se lisent EN MÊME TEMPS ([KernelReading.WIDTH]) et se
     * remettent dans l'ordre ; [progress] dit où en est la lecture. Quitter le Kernel la rend vaine.
     */
    public suspend fun content(entry: KernelEntry, progress: (Double) -> Unit = {}): ByteArray {
        val startedAt = vault.epoch
        val token = vault.session()
        val dek = vault.categoryKey(entry.row.category).use { vault.deposits.itemKey(entry.row, entry.row.category.name, it) }
        return dek.use {
            val total = entry.row.partCount
            val parts = try {
                downloadParts(entry.id, total, token) { done ->
                    stillInside(startedAt)
                    progress(KernelReading.fraction(done, total))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                stillInside(startedAt)
                throw error
            }
            val opened = AtomicReference<ByteArray?>(null)
            val data = try {
                withContext(crypto) { KernelCrypto.openParts(parts, dek).also(opened::set) }
            } catch (cancelled: CancellationException) {
                opened.get()?.fill(0)
                throw cancelled
            }
            if (vault.epoch != startedAt) {
                data.fill(0)
                throw KernelLeftDuringOperation()
            }
            progress(1.0)
            data
        }
    }

    private suspend fun downloadParts(itemId: String, count: Int, token: String, received: (Int) -> Unit): List<ByteArray> {
        val gate = Semaphore(KernelReading.WIDTH)
        val lock = Any()
        var done = 0
        return coroutineScope {
            (0 until count).map { index ->
                async {
                    gate.withPermit {
                        val bytes = service.downloadPart(itemId, index, token)
                        received(synchronized(lock) { ++done })
                        bytes
                    }
                }
            }.awaitAll()
        }
    }

    // Envoyer (#23822, #23823)

    /**
     * Envoyer, SANS confirmation : chaque pièce est annoncée aussitôt (nom, vignette) pour que la zone d'envoi la
     * montre, puis lue et remise en clair, en mémoire, [SEND_WIDTH] à la fois. [decoded] remet le contenu qu'une
     * visionneuse a déjà déchiffré, que l'envoi ne relit pas. [nameOf] : le nom montré, sous lequel la copie part (#26578).
     */
    public fun send(
        picked: List<KernelEntry>,
        decoded: Map<String, ByteArray> = emptyMap(),
        nameOf: (KernelManifest) -> String,
        deliver: (KernelPickEvent) -> Unit,
    ): Job {
        val arrivals = picked.map { entry ->
            UUID.randomUUID().toString().also {
                deliver(KernelPickEvent.Started(it, nameOf(entry.manifest), entry.manifest.mimeType, entry.manifest.thumbnail))
            }
        }
        return vault.launch {
            val gate = Semaphore(SEND_WIDTH)
            coroutineScope {
                picked.zip(arrivals).forEach { (entry, arrival) ->
                    gate.acquire()
                    launch {
                        try {
                            hand(entry, arrival, decoded[entry.id], nameOf, deliver)
                        } finally {
                            gate.release()
                        }
                    }
                }
            }
        }
    }

    private suspend fun hand(
        entry: KernelEntry,
        arrival: String,
        ready: ByteArray?,
        nameOf: (KernelManifest) -> String,
        deliver: (KernelPickEvent) -> Unit,
    ) {
        try {
            val data = ready ?: content(entry) { deliver(KernelPickEvent.Progressed(arrival, it)) }
            val manifest = entry.manifest
            deliver(KernelPickEvent.Delivered(arrival, data, nameOf(manifest), manifest.mimeType, manifest.thumbnail))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            deliver(KernelPickEvent.Failed(arrival))
            vault.handle(error)
        }
    }

    // Retirer

    public suspend fun delete(entry: KernelEntry): Boolean = vault.working {
        val startedAt = vault.epoch
        try {
            service.deleteItem(entry.id, vault.session())
            val category = entry.row.category
            withdraw(startedAt, category, setOf(entry.id))
            vault.refresh()
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            vault.handle(error)
            false
        }
    }

    /** Les ajouts illisibles qu'un geste peut retirer : convertis, ou que cette session sait juger, ou qu'un appareil a déjà jugés. */
    public fun discardable(category: KernelCategory): List<String> = removable(category).map { it.id }

    private fun removable(category: KernelCategory): List<KernelItemRow> {
        val judges = vault.deposits.mayJudge(category.name)
        return state.value.unreadable[category].orEmpty().filter { it.depositSeal == null || judges || it.unreadable }
    }

    /** Ce que les clés tenues À CET INSTANT n'ouvrent toujours pas. */
    private suspend fun stillUnreadable(rows: List<KernelItemRow>, category: KernelCategory, startedAt: Int): List<KernelItemRow> {
        val closed = withContext(crypto) { vault.categoryKey(category).use { ck -> rows.filter { open(it, ck) == null } } }
        stillInside(startedAt)
        return closed
    }

    /**
     * « Retirer les ajouts illisibles » : un geste pour tout le dossier, qui le RELIT d'abord ; relecture ratée, rien ne
     * s'efface et l'échec se dit. Chaque ligne se rejuge juste avant de partir : sa clé a pu arriver depuis la liste.
     */
    public suspend fun discardUnreadable(category: KernelCategory): Boolean = vault.toTheEnd {
        vault.working {
            val startedAt = vault.epoch
            try {
                if (!loadEntries(category)) return@working false
                val token = vault.session()
                val (converted, sealed) = removable(category).partition { it.depositSeal == null }
                sealed.chunked(KernelDepositServiceProviding.BATCH).forEach { batch ->
                    val closed = stillUnreadable(batch, category, startedAt)
                    withdraw(startedAt, category, vault.deposits.discard(closed.map { it.id }, closed.filterNot { it.unreadable }.map { it.id }, token))
                }
                converted.forEach { row ->
                    if (stillUnreadable(listOf(row), category, startedAt).isEmpty()) return@forEach
                    service.deleteItem(row.id, token)
                    withdraw(startedAt, category, setOf(row.id))
                }
                vault.refresh()
                true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                vault.handle(error)
                false
            }
        }
    }

    /** Retire [ids] de ce qui est montré, et de toute liste déjà partie qui les tiendrait encore. */
    private fun withdraw(startedAt: Int, category: KernelCategory, ids: Set<String>) {
        vault.publishIfInside(startedAt) { removed += ids }
        vault.publishIfInside(startedAt, category) {
            entries(category)?.let { setEntries(category, it, state.value.unreadable[category].orEmpty(), ids) }
        }
    }

    private fun removedSince(start: Int): Set<String> = removed.drop(start).toSet()

    // Mémoire

    internal fun forget() {
        removed.clear()
        mutable.value = KernelLibraryState()
    }

    internal fun drop(categories: Set<KernelCategory>) {
        mutable.update { it.copy(entries = it.entries - categories, listing = it.listing - categories, unreadable = it.unreadable - categories) }
    }

    private fun entries(category: KernelCategory): List<KernelEntry>? = state.value.entries[category]

    /** Ce que le dossier a montré, lisible ou non : le compte servi compte les deux. */
    private fun listed(category: KernelCategory): Int? = entries(category)?.let { it.size + state.value.unreadable[category].orEmpty().size }

    private fun setEntries(category: KernelCategory, list: List<KernelEntry>, unreadable: List<KernelItemRow>, gone: Set<String>) {
        val shown = list.filter { it.id !in gone }
        val sealed = unreadable.filter { it.id !in gone }
        mutable.update { it.copy(entries = it.entries + (category to shown), unreadable = it.unreadable + (category to sealed)) }
    }

    private fun setListing(category: KernelCategory, on: Boolean) {
        mutable.update { it.copy(listing = if (on) it.listing + category else it.listing - category) }
    }

    /** La DEK d'un élément est scellée sous son identifiant CLIENT : une DEK ne passe pas d'un élément à l'autre. */
    private fun open(row: KernelItemRow, categoryKey: ByteArray): KernelEntry? = runCatching {
        vault.deposits.itemKey(row, row.category.name, categoryKey).use { dek ->
            KernelEntry(row.id, row, KernelCrypto.openManifest(row.encryptedManifest, dek))
        }
    }.getOrNull()

    private fun stillInside(startedAt: Int) {
        if (vault.epoch != startedAt) throw KernelLeftDuringOperation()
    }

    private companion object {
        /** Au-delà, un dossier n'est plus lu : la mémoire reste bornée. */
        const val LISTING_CEILING = 2_000
        const val SEND_WIDTH = 2
    }
}
