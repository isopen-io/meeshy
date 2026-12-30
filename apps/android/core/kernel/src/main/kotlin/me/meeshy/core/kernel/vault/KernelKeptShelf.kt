package me.meeshy.core.kernel.vault

import java.util.Collections
import java.util.IdentityHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Deferred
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
import me.meeshy.core.kernel.deposit.KernelProvenance
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.kept.KernelKeptParcel
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptReading
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.core.kernel.service.KernelKeptCreated
import me.meeshy.core.kernel.service.KernelKeptDeposit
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
    private val reader: KernelKeptReader,
    private val crypto: CoroutineDispatcher,
) {
    private val mutable = MutableStateFlow(KernelKeptState())
    public val state: StateFlow<KernelKeptState> = mutable.asStateFlow()

    private val listing = Mutex()
    private val founding = Mutex()
    private var cursor: String? = null

    /** Avance quand la liste repart de rien ([startOver]). */
    @Volatile
    private var edition = 0

    /** Supprimés d'ici : une page servie avant leur suppression ne les ramène pas. */
    private val removed: MutableSet<String> = Collections.synchronizedSet(HashSet())

    /** Parmi eux, ceux partis dans leur genre à part : ils peuvent revenir, donc une lecture depuis le début ne les écarte plus. */
    private val away: MutableSet<String> = Collections.synchronizedSet(HashSet())

    /** Les brouillons échoués, qui peuvent repartir tant que le Kernel reste ouvert. */
    private val waiting: MutableSet<KernelKeptDraft> = Collections.synchronizedSet(Collections.newSetFromMap(IdentityHashMap()))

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
    internal suspend fun folderKey(startedAt: Int, token: String): ByteArray = founding.withLock {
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
            try {
                vault.deposits.folderAdded(startedAt, KernelKept.FOLDER, key)
            } catch (cancelled: CancellationException) {
                key.fill(0)
                throw cancelled
            }
            key
        }
    }

    // Garder

    /**
     * Garde [draft]. [recheck] relit le portillon ([me.meeshy.core.kernel.kept.KernelKeptGate]) sur l'état LOCAL juste
     * avant la validation, et de même à la reprise d'une validation restée sans réponse : un message supprimé entre-temps
     * n'est pas gardé. Un échec se rejoue avec le MÊME brouillon tant que le Kernel reste ouvert ; sinon, [abandon]. Deux
     * gardes du même brouillon n'en font qu'une. [account] : le compte connecté ; un brouillon d'un autre compte se refuse.
     * Annuler l'appelant retire le dépôt.
     */
    public suspend fun keep(
        draft: KernelKeptDraft,
        account: String,
        progress: (Double) -> Unit = {},
        recheck: suspend () -> KernelKeptRefusal?,
    ): KernelKeepOutcome =
        vault.working {
            val startedAt = vault.epoch
            if (draft.account != account) {
                draft.abandon()
                return@working KernelKeepOutcome.Refused(KernelKeptRefusal.GONE)
            }
            draft.turn.withLock {
                waiting -= draft
                draft.keptId?.let { return@working KernelKeepOutcome.Kept(it) }
                var token: String? = null
                try {
                    val outcome = coroutineScope {
                        if (!draft.begin(currentCoroutineContext().job)) return@coroutineScope renounced(draft, vault.ring.session(vault.now()))
                        send(draft, startedAt, vault.session().also { token = it }, progress, recheck)
                    }
                    draft.end()
                    outcome
                } catch (cancelled: CancellationException) {
                    if (!draft.end()) {
                        if (draft.keptId == null) withContext(NonCancellable) { withdraw(draft, token) }
                        hold(draft, startedAt)
                        throw cancelled
                    }
                    withContext(NonCancellable) { renounced(draft, token) }.also { currentCoroutineContext().ensureActive() }
                } catch (error: Exception) {
                    if (draft.end()) {
                        renounced(draft, token)
                    } else {
                        KernelKeepOutcome.Failed(failed(error, startedAt)).also { hold(draft, startedAt) }
                    }
                } finally {
                    draft.end()
                }
            }.also {
                if ((it is KernelKeepOutcome.Kept || it is KernelKeepOutcome.Unconfirmed) && vault.epoch == startedAt) {
                    reload()
                    vault.refresh()
                }
            }
        }

    /** Garde [parcel] : un lien, sauf si un signet désigne déjà la même publication ou communauté ; un message, tel quel. */
    public suspend fun keep(parcel: KernelKeptParcel, account: String): KernelKeepOutcome {
        val link = parcel.subject as? KernelKeptSubject.Link
        if (link != null && !parcel.draft.mayBeKept && find(link.target) != null) {
            parcel.draft.discard()
            return KernelKeepOutcome.AlreadyKept
        }
        return keep(parcel.draft, account, recheck = parcel.recheck)
    }

    /** L'appelant reprend [draft], échoué : quitter le Kernel ne l'oublie plus. */
    public fun release(draft: KernelKeptDraft) {
        waiting -= draft
    }

    /** Un brouillon échoué attend une reprise SI le Kernel est resté ouvert ; sinon il quitte la mémoire. */
    private fun hold(draft: KernelKeptDraft, startedAt: Int) {
        if (draft.keptId == null && !vault.publishIfInside(startedAt) { waiting += draft }) draft.abandon()
    }

    /**
     * Rien n'est gardé si la passerelle a retiré l'élément, ou si la validation n'est jamais partie. Il est gardé quand elle
     * l'a dit validé et qu'aucun retrait n'a pu l'atteindre. Dans tout autre cas, on ne sait pas.
     */
    private suspend fun renounced(draft: KernelKeptDraft, token: String?): KernelKeepOutcome {
        draft.keptId?.let { return KernelKeepOutcome.Kept(it) }
        val id = draft.depositId
        if (withdraw(draft, token) || id == null) return KernelKeepOutcome.Abandoned
        if (!draft.isValidated || draft.isWithdrawalUnsure) return known(draft)
        draft.stays(id)
        return KernelKeepOutcome.Kept(id)
    }

    /** Ce qu'on sait d'un brouillon abandonné, sans réseau. */
    private fun known(draft: KernelKeptDraft): KernelKeepOutcome =
        draft.keptId?.let { KernelKeepOutcome.Kept(it) }
            ?: if (draft.mayBeKept) KernelKeepOutcome.Unconfirmed else KernelKeepOutcome.Abandoned

    /** Dépose, envoie, relit le portillon, valide. Renoncer annule ce travail ; l'appelant retire alors le dépôt. */
    private suspend fun send(
        draft: KernelKeptDraft,
        startedAt: Int,
        token: String,
        progress: (Double) -> Unit,
        recheck: suspend () -> KernelKeptRefusal?,
    ): KernelKeepOutcome {
        val body = draft.body ?: throw CancellationException()
        // Un retrait sans réponse a pu vider l'élément : il se termine avant tout nouveau dépôt.
        if (draft.isWithdrawalUnsure) withContext(NonCancellable) { remove(draft, token) }
        val created = deposit(draft, body, startedAt, token)
        if (!created.isCommitted) sendParts(draft, body, created, startedAt, token, progress)
        val refusal = recheck()
        stillInside(startedAt)
        currentCoroutineContext().ensureActive()
        if (refusal != null) {
            withContext(NonCancellable) { if (created.isCommitted) remove(draft, token) else withdraw(draft, token) }
            draft.refuse()
            return KernelKeepOutcome.Refused(refusal)
        }
        if (!created.isCommitted) {
            if (!draft.commitSent()) throw CancellationException()
            withContext(NonCancellable) { service.commitItem(created.id, token) }
        }
        if (!draft.kept(created.id)) throw CancellationException()
        return KernelKeepOutcome.Kept(created.id)
    }

    /**
     * Renonce à [draft], garde en cours comprise : sa clé et son texte quittent la mémoire, et son dépôt se retire si le
     * Kernel est ouvert. À appeler quand l'écran se ferme sans avoir gardé. Un message DÉJÀ gardé reste : seul [delete] en efface
     * un. L'oubli est immédiat ; l'issue rendue attend la garde en cours et le retrait. Ne l'attendre ni depuis `recheck`, ni
     * depuis `progress`.
     */
    public fun abandon(draft: KernelKeptDraft): Deferred<KernelKeepOutcome> {
        waiting -= draft
        val isLeftBehind = draft.abandon() != null
        val token = vault.ring.session(vault.now())
        return vault.async {
            draft.turn.withLock { if (isLeftBehind) renounced(draft, token) else known(draft) }
                .also { if (isLeftBehind && it != KernelKeepOutcome.Abandoned) reload() }
        }
    }

    /**
     * Le résumé ET l'enveloppe sous UNE copie privée de la clé, qu'un renoncement ne peut pas effacer en cours de route.
     * Un dépôt parti va au bout, pour connaître l'élément à retirer si l'on a renoncé entre-temps.
     */
    private suspend fun deposit(draft: KernelKeptDraft, body: KernelKeptDraft.Body, startedAt: Int, token: String): KernelKeptCreated {
        val remote = keptService ?: throw KernelServiceError.Unavailable
        val sealed = folderKey(startedAt, token).use { key ->
            (draft.itemKey.copy() ?: throw CancellationException()).use { dek ->
                withContext(crypto) {
                    KernelKeptDeposit(
                        clientItemId = draft.clientItemId,
                        encryptedManifest = KernelCrypto.sealManifestJson(body.manifestJson, dek),
                        wrappedDek = KernelCrypto.wrapItemKey(dek, key, draft.clientItemId),
                        cipherSize = KernelCrypto.cipherSize(body.content.size),
                        partCount = KernelCrypto.partCount(body.content.size),
                    )
                }
            }
        }
        stillInside(startedAt)
        currentCoroutineContext().ensureActive()
        draft.provenance = KernelProvenance.Session
        val created = withContext(NonCancellable) {
            remote.createKeptItem(sealed, token).also {
                draft.depositId = it.id
                draft.isValidated = it.isCommitted
            }
        }
        currentCoroutineContext().ensureActive()
        return created
    }

    /** Les parts se scellent sous la clé que la passerelle TIENT pour cet élément, relue dans l'enveloppe qu'elle rend. */
    private suspend fun sendParts(
        draft: KernelKeptDraft,
        body: KernelKeptDraft.Body,
        created: KernelKeptCreated,
        startedAt: Int,
        token: String,
        progress: (Double) -> Unit,
    ) {
        val dek = folderKey(startedAt, token).use { KernelCrypto.unwrapItemKey(created.wrappedDek, it, draft.clientItemId) }
        dek.use {
            val count = KernelCrypto.partCount(body.content.size)
            for (index in 0 until count) {
                stillInside(startedAt)
                val part = withContext(crypto) { KernelCrypto.sealPart(body.content, index, dek) }
                stillInside(startedAt)
                service.uploadPart(created.id, index, part, token)
                progress((index + 1).toDouble() / count)
            }
        }
        stillInside(startedAt)
    }

    /**
     * Retire le dépôt. `false` : la passerelle ne l'a pas confirmé. Il a pu y rester, scellé, et absent de la liste s'il n'est pas validé ; aucun balayage ne
     * l'efface encore (#21490).
     */
    private suspend fun withdraw(draft: KernelKeptDraft, token: String?): Boolean {
        if (draft.depositId == null) return true
        return try {
            remove(draft, token ?: return false)
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Retire le dépôt de [draft]. Seule une session refusée prouve que rien n'a été touché : la passerelle la lit d'abord.
     * Toute autre erreur laisse un doute.
     */
    private suspend fun remove(draft: KernelKeptDraft, token: String) {
        try {
            remove(draft.depositId ?: return, token)
        } catch (error: Exception) {
            if (error !is KernelServiceError.SessionRequired && error !is KernelServiceError.AccountSessionExpired) draft.isWithdrawalUnsure = true
            throw error
        }
        draft.withdrawn()
    }

    /** Un élément déjà absent de la passerelle est retiré. */
    internal suspend fun remove(itemId: String, token: String) {
        try {
            service.deleteItem(itemId, token)
        } catch (error: KernelServiceError.Invalid) {
            if (error.reason != "not-found") throw error
        }
    }

    // Lister

    /** Relit le dossier depuis le début, sans vider ce qui est montré. [preferredLanguages] : le prisme du lecteur, ordonné. */
    public suspend fun reload(preferredLanguages: List<String> = languages): Unit = page(preferredLanguages, fromStart = true)

    /** La clé de dépôt du dossier est arrivée après sa liste : ce qui ne s'y ouvrait pas se relit. */
    internal suspend fun keyArrived(folder: String) {
        if (folder != KernelKept.FOLDER) return
        val hasUnread = listing.withLock { state.value.entries.any { it.isUnreadableDeposit } }
        if (hasUnread) reload()
    }

    /** La page suivante, au défilement. Aucun plafond : seule la fin du dossier arrête. */
    public suspend fun loadMore(): Unit = page(languages, fromStart = false)

    /** Le signet qui désigne déjà [target], cherché dans tout le dossier ; `null` aussi quand la liste ne se lit pas. */
    internal suspend fun find(target: KernelKeptLink.Target): KernelKeptEntry? {
        val startedAt = vault.epoch
        reload()
        while (vault.epoch == startedAt) {
            state.value.entries.firstOrNull { (it.summary as? KernelKeptSummary.Link)?.link?.target?.isSameAs(target) == true }?.let { return it }
            if (state.value.isComplete || state.value.problem != null) return null
            loadMore()
        }
        return null
    }

    /** Les langues de la dernière lecture. */
    @Volatile
    internal var languages: List<String> = emptyList()
        private set

    /** La première page a été lue sans pouvoir juger un ajout ; cet appareil le peut depuis. */
    private fun missesItsKey(): Boolean =
        !state.value.judgesDeposits && state.value.entries.any { it.isUnreadableDeposit } && vault.deposits.mayJudge(KernelKept.FOLDER)

    /** Une page demandée arrive, même si la puce ou l'écran qui la demandait disparaît entre-temps : les autres l'attendent aussi. */
    private suspend fun page(preferredLanguages: List<String>, fromStart: Boolean): Unit = vault.toTheEnd {
        listing.withLock { readPage(preferredLanguages, fromStart = fromStart || missesItsKey()) }
    }

    private suspend fun readPage(preferredLanguages: List<String>, fromStart: Boolean) {
        val startedAt = vault.epoch
        val atStart = edition
        languages = preferredLanguages
        if (!fromStart && state.value.isComplete) return
        if (!vault.publishIfInside(startedAt) { mutable.update { it.copy(isLoading = true, problem = null) } }) return
        try {
            if (fromStart) {
                vault.apart.bringBack(startedAt)
                removed -= away.toSet()
                away.clear()
            }
            if (!hasFolder()) {
                vault.publishIfInside(startedAt) { mutable.value = KernelKeptState(isComplete = true) }
                return
            }
            val remote = keptService ?: throw KernelServiceError.Unavailable
            val token = vault.session()
            if (fromStart) vault.owed.beforeListing()
            val asked = if (fromStart) null else cursor
            val judges = vault.deposits.mayJudge(KernelKept.FOLDER) && (fromStart || state.value.judgesDeposits)
            val page = remote.keptItems(asked, token)
            if (asked != null && page.nextCursor == asked) throw KernelKeptCursorRepeated()
            val read = folderKey(startedAt, token).use { key -> withContext(crypto) { page.items.map { reader.entry(it, KernelKept.FOLDER, key, preferredLanguages) } } }
            vault.publishIfInside(startedAt) {
                // Un genre à part s'est vidé ici pendant cette page : elle date, la liste se relit à la prochaine arrivée.
                if (edition != atStart) return@publishIfInside
                cursor = page.nextCursor
                val before = if (fromStart) emptyList() else state.value.entries
                val known = before.mapTo(HashSet()) { it.id }
                mutable.value = KernelKeptState(
                    entries = before + read.filter { it.id !in removed && known.add(it.id) },
                    isComplete = page.nextCursor == null,
                    judgesDeposits = judges,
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

    /** Le dossier existe-t-il ? Dans le doute, l'état se relit : un autre appareil a pu le créer depuis. */
    internal suspend fun hasFolder(): Boolean =
        folder()?.ready == true || vault.ring.keptKey()?.use { true } == true ||
            service.status().folders?.firstOrNull { it.folder == KernelKept.FOLDER }?.ready == true

    // Ouvrir

    /** Relit l'élément entier. Une ligne servie pour un AUTRE élément est illisible. */
    public suspend fun open(entry: KernelKeptEntry): KernelKeptOpening {
        val startedAt = vault.epoch
        return try {
            reopened(entry, startedAt)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            KernelKeptOpening.Failed(failed(error, startedAt))
        }
    }

    private suspend fun reopened(entry: KernelKeptEntry, startedAt: Int): KernelKeptOpening {
        val remote = keptService ?: throw KernelServiceError.Unavailable
        val token = vault.session()
        val row = remote.keptItem(entry.id, token)
        val apart = vault.apart.holder(entry.id)
        val folder = apart?.folder ?: KernelKept.FOLDER
        val key = if (apart == null) folderKey(startedAt, token) else vault.apart.heldKey(apart)
        val reading = key.use { withContext(crypto) { reader.reading(row, folder, it) } }
        stillInside(startedAt)
        return when {
            row.id != entry.id || row.clientItemId != entry.clientItemId -> KernelKeptOpening.Unreadable
            reading is KernelKeptReading.Message -> KernelKeptOpening.Opened(KernelKeptContents(reading.message, row, reading.plainSize, folder))
            reading is KernelKeptReading.Link -> KernelKeptOpening.Link(reading.link)
            reading is KernelKeptReading.Newer -> KernelKeptOpening.Newer
            else -> KernelKeptOpening.Unreadable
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
        val apart = KernelSeparateFolder.entries.firstOrNull { it.folder == contents.folder }
        val key = if (apart == null) folderKey(startedAt, token) else vault.apart.heldKey(apart)
        val dek = key.use { vault.deposits.itemKey(contents.row, contents.folder, it) }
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

    /** La clé tenue À CET INSTANT ouvre-t-elle cette ligne ? Une ligne absente de la passerelle, non. */
    private suspend fun opensNow(entry: KernelKeptEntry, startedAt: Int): Boolean = try {
        reopened(entry, startedAt) != KernelKeptOpening.Unreadable
    } catch (error: KernelServiceError.Invalid) {
        if (error.reason != "not-found") throw error
        false
    }

    /**
     * Le seul geste qui efface un message gardé. Un élément déjà absent de la passerelle quitte aussi la liste. Une ligne montrée
     * illisible est rejugée d'abord : si elle s'ouvre, si rien ici ne peut la juger ou si la relecture échoue, rien ne s'efface (`false`).
     */
    public suspend fun delete(entry: KernelKeptEntry): Boolean = vault.apart.holder(entry.id)?.let { vault.apart.delete(entry, it) } ?: deleteHere(entry)

    private suspend fun deleteHere(entry: KernelKeptEntry): Boolean = vault.working {
        if (entry.isUnreadableDeposit && !vault.deposits.mayJudge(KernelKept.FOLDER)) return@working false
        val startedAt = vault.epoch
        try {
            if (entry.isUnreadableDeposit && opensNow(entry, startedAt)) {
                reload()
                return@working false
            }
            remove(entry.id, vault.session())
            removed += entry.id
            vault.publishIfInside(startedAt) { mutable.update { s -> s.copy(entries = s.entries.filter { it.id != entry.id }) } }
            vault.apart.forgetStray(startedAt, entry.id)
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

    /** Partis ranger leur genre à part (#26896), qu'ils soient déjà lus ou non : une page servie avant ne les ramène pas. */
    internal fun movedAway(startedAt: Int, ids: List<String>) {
        vault.publishIfInside(startedAt) {
            removed += ids
            away += ids
            mutable.update { s -> s.copy(entries = s.entries.filter { it.id !in removed }) }
        }
    }

    /** Un genre à part s'est vidé ici : la liste repart de rien, et n'écarte plus ceux qui sont de retour. */
    internal fun startOver(startedAt: Int) {
        vault.publishIfInside(startedAt) {
            edition += 1
            cursor = null
            removed.clear()
            away.clear()
            mutable.value = KernelKeptState()
        }
    }

    /** Le Kernel se ferme : la liste, et les brouillons échoués, quittent la mémoire. */
    internal fun forget() {
        synchronized(waiting) { waiting.toList().also { waiting.clear() } }.forEach { it.abandon() }
        cursor = null
        removed.clear()
        away.clear()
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
}
