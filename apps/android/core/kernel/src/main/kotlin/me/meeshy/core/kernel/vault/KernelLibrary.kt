package me.meeshy.core.kernel.vault

import java.util.UUID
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
import me.meeshy.core.kernel.deposit.KernelProvenance
import me.meeshy.core.kernel.service.KernelCategory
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

    // Lister (N8, #23824)

    /**
     * Un dossier, page après page : chaque page se déchiffre hors du fil principal et paraît dès qu'elle est lue —
     * une relecture ne raccourcit jamais une liste déjà montrée. [pageLimit] borne les pages lues. `false` : la lecture a
     * échoué, la liste montrée est celle d'avant.
     */
    public suspend fun loadEntries(category: KernelCategory, pageLimit: Int = Int.MAX_VALUE): Boolean {
        val startedAt = vault.epoch
        val hadKey = vault.deposits.mayJudge(category.name)
        if (!vault.publishIfInside(startedAt) { setListing(category, true) }) return false
        val isRead = try {
            readEntries(category, pageLimit, startedAt)
        } finally {
            vault.publishIfInside(startedAt) { setListing(category, false) }
        }
        return if (isRead && !hadKey && vault.deposits.mayJudge(category.name) && hasSealed(category)) loadEntries(category, pageLimit) else isRead
    }

    private suspend fun readEntries(category: KernelCategory, pageLimit: Int, startedAt: Int): Boolean {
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
                    if ((entries(category)?.size ?: 0) <= collected.size) setEntries(category, collected.toList(), unreadable.toList())
                }
                if (!published) return false
                cursor = page.nextCursor
                pages++
            } while (cursor != null && pages < pageLimit && collected.size < LISTING_CEILING)
            return vault.publishIfInside(startedAt, category) { setEntries(category, collected.toList(), unreadable.toList()) }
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
    public suspend fun decodeEverything(firstPagesOnly: Boolean = false) {
        val listing = state.value.listing
        val folders = KernelCategory.entries.filter {
            vault.isReadable(it) && it !in listing && KernelFeed.needsListing(listed(it), vault.servedCount(it))
        }
        val pageLimit = if (firstPagesOnly) 1 else Int.MAX_VALUE
        coroutineScope { folders.map { async { loadEntries(it, pageLimit) } }.awaitAll() }
    }

    /** Récents : les photos et vidéos des dossiers lisibles qui héritent du code du Kernel, du plus récent au plus ancien. */
    public fun recents(): List<KernelEntry> =
        KernelFeed.merged(KernelFeed.recentFolders(vault::isReadable, vault::mode).map { entries(it).orEmpty() })

    // Ranger (N11)

    /**
     * Chiffre sur l'appareil, envoie les parts, valide. La passerelle ne reçoit que des octets scellés. La garde tient SA
     * copie de la clé, du manifeste à la dernière part ; un média relâché ne se range plus.
     */
    public suspend fun add(incoming: KernelIncoming): Boolean = vault.working {
        val itemKey = incoming.itemKey.copy() ?: return@working false
        itemKey.use { add(incoming, it) }
    }

    private suspend fun add(incoming: KernelIncoming, dek: ByteArray): Boolean {
        val startedAt = vault.epoch
        return try {
            if (incoming.source.size > KernelCrypto.MAX_PLAIN_SIZE) throw KernelServiceError.Unavailable
            val token = vault.session()
            val manifest = incoming.manifest(vault.now())
            val partCount = KernelCrypto.partCount(incoming.source.size)
            val (sealedManifest, wrappedDek) = withContext(crypto) {
                vault.categoryKey(incoming.category).use { ck ->
                    KernelCrypto.sealManifest(manifest, dek) to KernelCrypto.wrapItemKey(dek, ck, incoming.clientItemId)
                }
            }
            incoming.provenance = KernelProvenance.Session
            val created = service.createItem(
                incoming.clientItemId, incoming.category, sealedManifest, wrappedDek,
                KernelCrypto.cipherSize(incoming.source.size), partCount, token,
            )
            if (!created.isCommitted) sendParts(incoming, dek, created.id, partCount, token, startedAt)
            if (vault.epoch != startedAt) return true
            loadEntries(incoming.category)
            vault.refresh()
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (vault.epoch == startedAt) vault.handle(error)
            false
        }
    }

    /** Une part scellée à la fois, puis la validation : la mémoire reste bornée à une part, quelle que soit la source. */
    private suspend fun sendParts(incoming: KernelIncoming, dek: ByteArray, itemId: String, partCount: Int, token: String, startedAt: Int) {
        for (index in 0 until partCount) {
            stillInside(startedAt)
            val part = withContext(crypto) { KernelCrypto.sealPart(incoming.source, index, dek) }
            stillInside(startedAt)
            service.uploadPart(itemId, index, part, token)
        }
        stillInside(startedAt)
        service.commitItem(itemId, token)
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
     * visionneuse a déjà déchiffré, que l'envoi ne relit pas.
     */
    public fun send(picked: List<KernelEntry>, decoded: Map<String, ByteArray> = emptyMap(), deliver: (KernelPickEvent) -> Unit): Job {
        val arrivals = picked.map { entry ->
            UUID.randomUUID().toString().also {
                deliver(KernelPickEvent.Started(it, entry.manifest.name, entry.manifest.mimeType, entry.manifest.thumbnail))
            }
        }
        return vault.launch {
            val gate = Semaphore(SEND_WIDTH)
            coroutineScope {
                picked.zip(arrivals).forEach { (entry, arrival) ->
                    gate.acquire()
                    launch {
                        try {
                            hand(entry, arrival, decoded[entry.id], deliver)
                        } finally {
                            gate.release()
                        }
                    }
                }
            }
        }
    }

    private suspend fun hand(entry: KernelEntry, arrival: String, ready: ByteArray?, deliver: (KernelPickEvent) -> Unit) {
        try {
            val data = ready ?: content(entry) { deliver(KernelPickEvent.Progressed(arrival, it)) }
            val manifest = entry.manifest
            deliver(KernelPickEvent.Delivered(arrival, data, manifest.name, manifest.mimeType, manifest.thumbnail))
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
            vault.publishIfInside(startedAt, category) {
                mutable.update { s -> s.copy(entries = s.entries + (category to s.entries[category].orEmpty().filter { it.id != entry.id })) }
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

    /** Les ajouts illisibles qu'un geste peut retirer : convertis, ou que cette session sait juger, ou qu'un appareil a déjà jugés. */
    public fun discardable(category: KernelCategory): List<String> = discardable(category, vault.deposits.mayJudge(category.name)).map { it.id }

    private fun discardable(category: KernelCategory, judges: Boolean): List<KernelItemRow> =
        state.value.unreadable[category].orEmpty().filter { it.depositSeal == null || judges || it.unreadable }

    /**
     * « Retirer les ajouts illisibles » : un geste pour tout le dossier, qui le RELIT d'abord. La clé a pu arriver depuis la
     * liste montrée ; seule une liste lue clé en main dit ce qui ne s'ouvrira jamais.
     */
    public suspend fun discardUnreadable(category: KernelCategory): Boolean = vault.toTheEnd {
        vault.working {
            val startedAt = vault.epoch
            try {
                val judges = vault.deposits.mayJudge(category.name)
                if (!loadEntries(category)) return@working false
                val token = vault.session()
                val (converted, sealed) = discardable(category, judges).partition { it.depositSeal == null }
                val gone = vault.deposits.discard(sealed.map { it.id }, sealed.filterNot { it.unreadable }.map { it.id }, token).toMutableSet()
                converted.forEach { row ->
                    service.deleteItem(row.id, token)
                    gone += row.id
                }
                vault.publishIfInside(startedAt, category) {
                    mutable.update { s -> s.copy(unreadable = s.unreadable + (category to s.unreadable[category].orEmpty().filter { it.id !in gone })) }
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

    // Mémoire

    internal fun forget() {
        mutable.value = KernelLibraryState()
    }

    internal fun drop(categories: Set<KernelCategory>) {
        mutable.update { it.copy(entries = it.entries - categories, listing = it.listing - categories, unreadable = it.unreadable - categories) }
    }

    private fun entries(category: KernelCategory): List<KernelEntry>? = state.value.entries[category]

    /** Ce que le dossier a montré, lisible ou non : le compte servi compte les deux. */
    private fun listed(category: KernelCategory): Int? = entries(category)?.let { it.size + state.value.unreadable[category].orEmpty().size }

    private fun setEntries(category: KernelCategory, list: List<KernelEntry>, unreadable: List<KernelItemRow>) {
        mutable.update { it.copy(entries = it.entries + (category to list), unreadable = it.unreadable + (category to unreadable)) }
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
