package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelServiceError

/**
 * Les genres gardés à part, OUVERTS avec leur code (#26896), miroir de `KernelApartFolders` d'iOS : leurs lignes, et le
 * rangement entre eux et le dossier commun. Leurs clés vivent dans [KernelKeyRing]. Sans leur code, rien n'est ici.
 *
 * Un ajout va toujours au dossier commun : garder ne demande pas ce code. Il rejoint son dossier quand on ouvre celui-ci.
 */
public class KernelApartFolders internal constructor(
    private val vault: KernelVault,
    private val keptService: KernelKeptServiceProviding?,
    private val reader: KernelKeptReader,
    private val crypto: CoroutineDispatcher,
) {
    private data class Room(
        /** Un dossier refermé puis rouvert est un autre : une page partie avant ne le remplit pas. */
        val mark: Any = Any(),
        val shelf: KernelKeptState = KernelKeptState(),
        val cursor: String? = null,
        val isRead: Boolean = false,
        /** Restés au dossier commun : illisibles, plus récents que cette version, ou pas encore prêts. Ils se montrent ici. */
        val strays: List<KernelKeptEntry> = emptyList(),
        val servedAtRead: Int? = null,
        /** Ce que comptait le dossier commun au dernier rangement : un ajout le change. */
        val commonAtTidy: Int? = null,
        /** Sans code propre, et pourtant pas vidé : ces lignes ne se déplacent pas d'ici. Elles se montrent avec le dossier commun. */
        val isStuck: Boolean = false,
        /** Rouvert par le code du Kernel pour rendre le sien (#26902) : rien ne s'en montre avant la fin. */
        val isReturning: Boolean = false,
    )

    private val mutable = MutableStateFlow(KernelApartState())
    public val state: StateFlow<KernelApartState> = mutable.asStateFlow()

    /** Lire, ranger et changer un code se suivent : jamais deux à la fois. Se prend APRÈS celui du dossier commun, jamais avant. */
    private val turn = Mutex()

    /** Ne se touche que sous le verrou de l'anneau, avec les clés. */
    private val rooms = mutableMapOf<KernelSeparateFolder, Room>()
    private val grace = KernelFolderGrace<KernelSeparateFolder>()

    /** Les puces à l'écran : leur dossier ne se referme pas sous les yeux. */
    private val shown = mutableSetOf<KernelSeparateFolder>()

    // Ouvrir, fermer

    public fun isOpen(folder: KernelSeparateFolder): Boolean = room(folder)?.isStuck == false

    private fun room(folder: KernelSeparateFolder): Room? = synchronized(vault.ring) { rooms[folder] }

    /** Sa clé vient d'entrer dans l'anneau. */
    internal fun opened(startedAt: Int, folder: KernelSeparateFolder): Boolean {
        val isIn = vault.publishIfInside(startedAt) {
            if (rooms[folder]?.isStuck != false) rooms[folder] = Room()
            show()
        }
        closeSoon(folder)
        return isIn
    }

    internal fun close(folder: KernelSeparateFolder) {
        synchronized(vault.ring) {
            grace.entered(folder)
            vault.ring.closeSeparate(folder)
            rooms -= folder
            show()
        }
    }

    /** Le Kernel se ferme, se réduit ou ne garde que ce qu'il faut à un ajout : tout s'efface. */
    internal fun forget() {
        synchronized(vault.ring) {
            grace.reset()
            rooms.clear()
            show()
        }
    }

    public fun entered(folder: KernelSeparateFolder) {
        synchronized(vault.ring) { shown += folder }
        grace.entered(folder)
    }

    /** La même minute que les dossiers de médias à code propre (K3). */
    public fun left(folder: KernelSeparateFolder) {
        synchronized(vault.ring) { shown -= folder }
        closeSoon(folder)
    }

    private fun closeSoon(folder: KernelSeparateFolder) {
        synchronized(vault.ring) { if (isOpen(folder) && folder !in shown) grace.left(folder, vault.elapsedNow()) }
    }

    internal fun nextDeadline(): Long? = grace.nextDeadline()

    internal fun expireGrace(now: Long): Unit = grace.expired(now).forEach(::close)

    // Lire

    /** À appeler sous le verrou de l'anneau. */
    private fun show() {
        val judges = vault.deposits.mayJudge(KernelKept.FOLDER)
        mutable.value = KernelApartState(
            open = rooms.filterValues { !it.isStuck && !it.isReturning }.mapValues { (_, room) ->
                room.shelf.copy(
                    entries = room.shelf.entries + room.strays,
                    judgesDeposits = judges,
                    held = room.shelf.entries.mapTo(HashSet()) { it.id },
                )
            },
            stuck = rooms.values.filter { it.isStuck }.flatMap { it.shelf.entries },
        )
    }

    /** `false` : on est sorti, ou ce dossier s'est refermé ; rien ne s'écrit. */
    private fun edit(startedAt: Int, folder: KernelSeparateFolder, mark: Any, change: (Room) -> Room): Boolean {
        var isDone = false
        vault.publishIfInside(startedAt) {
            rooms[folder]?.takeIf { it.mark === mark }?.let {
                rooms[folder] = change(it)
                show()
                isDone = true
            }
        }
        return isDone
    }

    private fun served(folder: KernelSeparateFolder): Int? = vault.state.value.status?.separate(folder)?.itemCount

    /** À l'arrivée sur la puce : rien ne se relit tant qu'aucun des deux comptes servis n'a bougé. */
    public suspend fun arrive(folder: KernelSeparateFolder, preferredLanguages: List<String> = vault.kept.languages): Unit = vault.toTheEnd {
        turn.withLock { refreshed(folder, preferredLanguages) }
    }

    private suspend fun refreshed(folder: KernelSeparateFolder, preferredLanguages: List<String>) {
        val room = room(folder)?.takeUnless { it.isStuck } ?: return
        val isCurrent = room.isRead && room.shelf.problem == null && room.servedAtRead == served(folder) && room.commonAtTidy == vault.kept.servedCount
        if (!isCurrent) page(folder, preferredLanguages, fromStart = true)
    }

    /** La page suivante, ou le dossier depuis le début, rangé d'abord. Une première page qui n'est pas venue se redemande. */
    public suspend fun read(folder: KernelSeparateFolder, fromStart: Boolean, preferredLanguages: List<String> = vault.kept.languages): Unit = vault.toTheEnd {
        turn.withLock { page(folder, preferredLanguages, fromStart) }
    }

    private suspend fun page(folder: KernelSeparateFolder, preferredLanguages: List<String>, fromStart: Boolean) {
        val startedAt = vault.epoch
        val room = room(folder)?.takeUnless { it.isStuck } ?: return
        val startsOver = fromStart || !room.isRead
        if (!startsOver && room.cursor == null) return
        if (!edit(startedAt, folder, room.mark) { it.copy(shelf = it.shelf.copy(isLoading = true, problem = null)) }) return
        try {
            val token = vault.session()
            // Ce qui s'est ajouté depuis se range d'abord ; un échec se dit, sinon ces éléments ne se verraient nulle part.
            if (startsOver) tidy(folder, room.mark, startedAt, token)
            val asked = if (startsOver) null else room.cursor
            val key = heldKey(folder)
            val (read, next) = key.use {
                val page = service().keptItems(folder.folder, asked, token)
                if (asked != null && page.nextCursor == asked) throw KernelKeptCursorRepeated()
                withContext(crypto) { page.items.map { row -> reader.entry(row, folder.folder, it, preferredLanguages) } } to page.nextCursor
            }
            edit(startedAt, folder, room.mark) {
                val before = if (startsOver) emptyList() else it.shelf.entries
                val known = before.mapTo(HashSet()) { entry -> entry.id }
                it.copy(
                    shelf = KernelKeptState(entries = before + read.filter { entry -> known.add(entry.id) }, isComplete = next == null),
                    cursor = next,
                    isRead = true,
                    servedAtRead = if (startsOver) served(folder) else it.servedAtRead,
                )
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val problem = failed(error, startedAt)
            edit(startedAt, folder, room.mark) { it.copy(shelf = it.shelf.copy(problem = problem)) }
        } finally {
            edit(startedAt, folder, room.mark) { it.copy(shelf = it.shelf.copy(isLoading = false)) }
        }
    }

    // Un élément

    /** Le genre à part qui tient cette ligne ; `null` : le dossier commun. */
    internal fun holder(id: String): KernelSeparateFolder? =
        synchronized(vault.ring) { rooms.entries.firstOrNull { (_, room) -> room.shelf.entries.any { it.id == id } }?.key }

    /** La clé d'un dossier à part ; refermé entre-temps, lui seul est quitté, pas le Kernel. */
    internal fun heldKey(folder: KernelSeparateFolder): ByteArray = vault.ring.separateKey(folder) ?: throw KernelLeftDuringOperation()

    internal suspend fun delete(entry: KernelKeptEntry, folder: KernelSeparateFolder): Boolean = vault.toTheEnd {
        turn.withLock {
            vault.working {
                val startedAt = vault.epoch
                try {
                    vault.kept.remove(entry.id, vault.session())
                    room(folder)?.let { room ->
                        edit(startedAt, folder, room.mark) { it.copy(shelf = it.shelf.copy(entries = it.shelf.entries.filter { row -> row.id != entry.id })) }
                        vault.refresh()
                        edit(startedAt, folder, room.mark) { it.copy(servedAtRead = served(folder)) }
                    }
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    failed(error, startedAt)
                    false
                }
            }
        }
    }

    /** Une ligne restée au dossier commun vient d'y être supprimée. */
    internal fun forgetStray(startedAt: Int, id: String) {
        vault.publishIfInside(startedAt) {
            rooms.entries.forEach { it.setValue(it.value.copy(strays = it.value.strays.filter { stray -> stray.id != id })) }
            show()
        }
    }

    // Ranger

    private fun service(): KernelKeptServiceProviding = keptService ?: throw KernelServiceError.Unavailable

    private fun stillInside(startedAt: Int) {
        if (vault.epoch != startedAt) throw KernelLeftDuringOperation()
    }

    private suspend fun move(from: KernelKeptPlace, to: KernelKeptPlace, startedAt: Int, token: String, belongs: (KernelKeptEntry) -> Boolean): KernelKeptMoved =
        KernelKeptMoving(service(), reader, crypto) { stillInside(startedAt) }.move(from, to, token, belongs).also { stillInside(startedAt) }

    /**
     * La clé du dossier, créée s'il n'existe pas, avant que son code se pose. La passerelle rend celle qui est EN PLACE, et c'est
     * elle qui sert. `null` : il a déjà son code, posé ailleurs. À effacer après usage.
     */
    private suspend fun keyToSeparate(folder: KernelSeparateFolder, startedAt: Int, token: String): ByteArray? {
        vault.ring.separateKey(folder)?.let { return it }
        return (vault.ring.masterKey() ?: throw KernelServiceError.SessionRequired).use { mk ->
            val proposed = KernelCrypto.randomKey().use { KernelCrypto.wrapCategoryKey(it, mk, folder.folder) }
            val placed = service().ensureSeparateFolder(folder.folder, proposed, token) ?: return null
            stillInside(startedAt)
            KernelCrypto.unwrapCategoryKey(placed, mk, folder.folder)
        }
    }

    /** Ce que le dossier commun tient de ce genre vient ici. */
    private suspend fun tidy(folder: KernelSeparateFolder, mark: Any, startedAt: Int, token: String) {
        // Un message supprimé dont le retrait est dû ne se range pas : il s'efface, où qu'il soit.
        vault.owed.beforeListing()
        if ((vault.kept.servedCount ?: 0) > 0 && vault.kept.hasFolder()) {
            // Un ajout sans code ne change de dossier qu'une fois remis sous la clé du dossier commun.
            vault.deposits.converted(startedAt)
            stillInside(startedAt)
            val owed = vault.owed.ids()
            val moved = vault.kept.folderKey(startedAt, token).use { common ->
                heldKey(folder).use { own ->
                    move(KernelKeptPlace(KernelKept.FOLDER, common), KernelKeptPlace(folder.folder, own), startedAt, token) {
                        folder.holds(it.summary) && it.id !in owed
                    }
                }
            }
            edit(startedAt, folder, mark) { room ->
                room.copy(strays = moved.left.filter { KernelHomeChip.holding(it.summary).separate == folder && it.id !in owed })
            }
            if (moved.ids.isNotEmpty()) {
                vault.kept.movedAway(startedAt, moved.ids)
                vault.refresh()
            }
        } else {
            edit(startedAt, folder, mark) { it.copy(strays = emptyList()) }
        }
        edit(startedAt, folder, mark) { it.copy(commonAtTidy = vault.kept.servedCount) }
    }

    /** Tout revient au dossier commun, avant que le code se retire. Le compte servi peut dater : le dossier se relit toujours. */
    private suspend fun empty(folder: KernelSeparateFolder, startedAt: Int, token: String) {
        val moved = try {
            heldKey(folder).use { own ->
                vault.kept.folderKey(startedAt, token).use { common ->
                    move(KernelKeptPlace(folder.folder, own), KernelKeptPlace(KernelKept.FOLDER, common), startedAt, token) { true }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // Coupé à mi-chemin : une partie est déjà au dossier commun, sous sa clé. Les deux listes se relisent.
            startOver(folder, startedAt)
            throw error
        }
        startOver(folder, startedAt)
        stillInside(startedAt)
        if (moved.left.isNotEmpty()) throw KernelApartNotEmptied()
    }

    private suspend fun startOver(folder: KernelSeparateFolder, startedAt: Int) {
        val isInside = vault.publishIfInside(startedAt) {
            rooms[folder]?.let { rooms[folder] = Room(isReturning = it.isReturning) }
            show()
        }
        if (!isInside) return
        vault.kept.startOver(startedAt)
        vault.refresh()
    }

    /**
     * Un genre sans code propre n'a rien à garder à part : ce qu'un autre appareil y a laissé revient au dossier commun. Ce qui ne se
     * déplace pas se montre avec lui. Une coupure se lève : elle se dit comme celle de la liste.
     */
    internal suspend fun bringBack(startedAt: Int): Unit = turn.withLock {
        var hasMoved = false
        // Une garde réduite n'a plus la clé maîtresse : rien ne se range, et rien n'échoue.
        if (!vault.ring.hasMasterKey()) return@withLock
        val status = vault.state.value.status ?: return@withLock
        for (folder in KernelSeparateFolder.entries) {
            val count = status.separate(folder)?.itemCount ?: 0
            if (status.hasOwnCode(folder) || count <= 0) continue
            if (room(folder)?.let { it.isStuck && it.shelf.entries.size == count } == true) continue
            val token = vault.session()
            (keyToSeparate(folder, startedAt, token) ?: continue).use { own ->
                val moved = vault.kept.folderKey(startedAt, token).use { common ->
                    move(KernelKeptPlace(folder.folder, own), KernelKeptPlace(KernelKept.FOLDER, common), startedAt, token) { true }
                }
                vault.publishIfInside(startedAt) {
                    if (moved.left.isNotEmpty() && vault.ring.addSeparate(startedAt, folder, own)) {
                        rooms[folder] = Room(shelf = KernelKeptState(entries = moved.left, isComplete = true), isRead = true, isStuck = true)
                    } else {
                        vault.ring.closeSeparate(folder)
                        rooms -= folder
                    }
                    show()
                }
                hasMoved = hasMoved || moved.ids.isNotEmpty()
            }
        }
        if (hasMoved) vault.refresh()
    }

    // Son code

    /** Met ce genre à part, ou change son code. Le code se pose sur un dossier encore vide ; ce qui est déjà gardé s'y range ensuite. */
    public suspend fun setCode(code: String, folder: KernelSeparateFolder, preferredLanguages: List<String> = vault.kept.languages): Boolean =
        setCode(code, folder, preferredLanguages, held = null)

    /** [held] : sa clé, quand son code est oublié et que celui du Kernel vient de la rendre (#26902). */
    internal suspend fun setCode(code: String, folder: KernelSeparateFolder, preferredLanguages: List<String> = vault.kept.languages, held: ByteArray?): Boolean = vault.toTheEnd {
        turn.withLock {
            vault.working {
                val startedAt = vault.epoch
                val own = try {
                    held?.copyOf() ?: keyToSeparate(folder, startedAt, vault.session())
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    failed(error, startedAt)
                    return@working false
                }
                if (own == null) {
                    vault.refresh()
                    return@working false
                }
                own.use { key ->
                    if (!vault.setFolderCode(code, folder.folder, key)) return@working false
                    // Quitté ou réduit pendant l'envoi : le code est posé, mais sa clé ne revient pas en mémoire.
                    if (!vault.ring.addSeparate(startedAt, folder, key)) return@working true
                }
                opened(startedAt, folder)
                refreshed(folder, preferredLanguages)
                closeSoon(folder)
                true
            }
        }
    }

    /** Ce genre revient au code du Kernel. Ce qu'il tient rejoint le dossier commun d'abord : rien ne reste derrière. */
    public suspend fun removeCode(folder: KernelSeparateFolder): KernelOwnCodeRemoval = vault.toTheEnd {
        turn.withLock {
            vault.working {
                if (!isOpen(folder)) return@working KernelOwnCodeRemoval.NeedsItsCode
                val startedAt = vault.epoch
                grace.entered(folder)
                val removal = try {
                    empty(folder, startedAt, vault.session())
                    if (heldKey(folder).use { own -> vault.removeFolderCode(folder.folder) { own.copyOf() } }) {
                        close(folder)
                        KernelOwnCodeRemoval.Removed
                    } else {
                        KernelOwnCodeRemoval.Refused(vault.state.value.lastError ?: KernelProblem.GENERIC)
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    KernelOwnCodeRemoval.Refused(failed(error, startedAt))
                }
                if (removal != KernelOwnCodeRemoval.Removed) closeSoon(folder)
                removal
            }
        }
    }

    /** Le même retour, quand son code est oublié (#26902) : [key] vient de la copie que le code du Kernel ouvre. Refusé, il se referme. */
    internal suspend fun removeForgottenCode(folder: KernelSeparateFolder, key: ByteArray): KernelOwnCodeRemoval {
        val startedAt = vault.epoch
        val isIn = vault.publishIfInside(startedAt) {
            if (vault.ring.addSeparate(startedAt, folder, key)) rooms[folder] = Room(isReturning = true)
        }
        if (!isIn) return KernelOwnCodeRemoval.Refused(KernelProblem.LOCKED)
        return removeCode(folder).also { if (it != KernelOwnCodeRemoval.Removed) close(folder) }
    }

    /** Ce que l'échec dit. Une session perdue referme le coffre ; un dossier refermé entre-temps, ou une sortie, ne touche à rien. */
    private fun failed(error: Exception, startedAt: Int): KernelProblem {
        if (vault.epoch != startedAt || error is KernelLeftDuringOperation) return KernelProblem.LOCKED
        vault.handle(error)
        return KernelPhases.problem(error)
    }
}
