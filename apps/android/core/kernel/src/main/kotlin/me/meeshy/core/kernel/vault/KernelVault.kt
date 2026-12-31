package me.meeshy.core.kernel.vault

import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelAttemptPolicy
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.deposit.KernelDepositOpening
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelVolatileDepositPins
import me.meeshy.core.kernel.deposit.following
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelCodeProof
import me.meeshy.core.kernel.service.KernelDepositServiceProviding
import me.meeshy.core.kernel.service.KernelKeptServiceProviding
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant
import me.meeshy.core.kernel.service.KernelSetupProposal
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.service.KernelWrappedCategory

/** Ce que l'écran du Kernel lit à chaque instant. `statusReads` avance à chaque état posé, même identique. */
public data class KernelVaultState(
    val phase: KernelPhase = KernelPhase.Loading,
    val status: KernelStatus? = null,
    val statusReads: Int = 0,
    val openedCategories: Set<KernelCategory> = emptySet(),
    val isWorking: Boolean = false,
    val lastError: KernelProblem? = null,
    val createdWhileLeaving: Boolean = false,
    val creationUnconfirmed: Boolean = false,
    val epoch: Int = 0,
    val door: KernelDoorState = KernelDoorState(),
)

/**
 * Orchestration du coffre (conception § 3.2) : OPAQUE + AES-GCM + routes, miroir de `KernelVaultModel` d'iOS.
 *
 * Les clés vivent EN MÉMOIRE seulement ([KernelKeyRing]) et s'effacent sur-le-champ quand on SORT du Kernel (écran
 * quitté, arrière-plan, verrouillage) ou à tout `kernel:state` venu d'un autre appareil ; la session serveur est
 * révoquée dans la foulée, sur [scope] qui survit à l'écran. Il n'y a pas de délai de verrouillage.
 */
public class KernelVault(
    private val service: KernelServiceProviding,
    private val opaque: KernelOpaqueClient?,
    private val scope: CoroutineScope,
    private val clock: () -> Long = System::currentTimeMillis,
    private val crypto: CoroutineDispatcher = Dispatchers.Default,
    keptService: KernelKeptServiceProviding? = service as? KernelKeptServiceProviding,
    depositService: KernelDepositServiceProviding? = service as? KernelDepositServiceProviding,
    private val depositPins: KernelDepositPinStore = KernelVolatileDepositPins(),
    /** L'écran du Kernel ; faux pour la feuille « Ajouter au Kernel ». */
    private val isPanel: Boolean = true,
    private val openVaults: KernelOpenVaults = KernelOpenVaults.process,
    /** Un temps qui ne recule jamais, même quand l'heure de l'appareil est changée : la minute de grâce se juge dessus (#24595). */
    private val elapsed: () -> Long = { System.nanoTime() / NANOS_PER_MS },
    /** La dernière position connue de l'appareil, sans attendre ni demander ; lue seulement si l'alerte la porte (#22777). */
    private val lastPosition: () -> KernelAlertPosition? = { null },
    /** Relève la position à l'affichage du pavé, sans demander l'autorisation ; appelé seulement si l'alerte la porte. */
    private val preparePosition: suspend () -> Unit = {},
) {
    private val mutable = MutableStateFlow(KernelVaultState())
    public val state: StateFlow<KernelVaultState> = mutable.asStateFlow()

    internal val ring = KernelKeyRing()
    private val echoes = KernelOwnEchoes()
    private val grace = KernelCategoryGrace()
    private val working = AtomicInteger(0)

    /** L'app est passée en arrière-plan et n'est pas revenue : aucune ouverture ni création ne part. */
    @Volatile
    private var isAway = false

    public val library: KernelLibrary = KernelLibrary(this, service, crypto)

    private val keptReader = KernelKeptReader(this)

    /** Les messages gardés (#26055). */
    public val kept: KernelKeptShelf = KernelKeptShelf(this, service, keptService, keptReader, crypto)

    /** L'ajout sans code (#25158). */
    public val deposits: KernelDeposits = KernelDeposits(this, depositService, depositPins, crypto)

    /** Les genres gardés à part, sous leur propre code (#26896). Après [deposits], qu'ils lisent. */
    public val apart: KernelApartFolders = KernelApartFolders(this, keptService, keptReader, crypto)

    /** Les dossiers au code oublié (#26902). */
    public val forgotten: KernelForgottenCode = KernelForgottenCode(this, service, crypto)

    /** L'assistant de création (#23918) : il vit autant que le coffre, jamais sur le disque. */
    public val setup: KernelSetupAssistant = KernelSetupAssistant(this)
    internal val owed = KernelOwedWithdrawals(this, service, depositPins)

    init {
        openVaults.add(this)
    }

    public val isAvailable: Boolean get() = opaque != null
    public val isOpen: Boolean get() = state.value.phase == KernelPhase.Open
    internal val epoch: Int get() = ring.epoch
    /** L'horloge du coffre : l'écran y compte la pause (N4), que [pauseElapsed] rejuge sur la même. */
    public fun now(): Long = clock()

    public fun mode(category: KernelCategory): KernelCategoryMode =
        state.value.status?.categories?.firstOrNull { it.category == category }?.mode ?: KernelCategoryMode.INHERITED

    /** Le compte que la passerelle sert pour un dossier ; `null` tant qu'elle ne l'a pas dit. */
    public fun servedCount(category: KernelCategory): Int? =
        state.value.status?.categories?.firstOrNull { it.category == category }?.itemCount

    public fun count(category: KernelCategory): Int = servedCount(category) ?: 0

    public fun isReadable(category: KernelCategory): Boolean = ring.isReadable(category)

    /** Ce qui reste, en millisecondes, avant que la minute d'un dossier à code propre expire ; l'écran appelle alors [expireCategoryGrace]. */
    public fun graceLeftMs(): Long? = listOfNotNull(grace.nextDeadline(), apart.nextDeadline()).minOrNull()?.minus(elapsed())

    internal fun elapsedNow(): Long = elapsed()

    // État

    public suspend fun refresh() {
        reread()
    }

    /** `true` : l'état a été relu. Demandé sous un compte qui a changé depuis, il ne vaut pour personne : rien ne s'en écrit. */
    private suspend fun reread(): Boolean {
        if (opaque == null) {
            mutable.update { it.copy(phase = KernelPhase.Unavailable) }
            return false
        }
        try {
            val status = depositPins.following(service::status)
            mutable.update {
                it.copy(status = status, statusReads = it.statusReads + 1, phase = KernelPhases.phase(status, ring.isOpen(), clock()))
            }
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val isGone = error is KernelServiceError.Unavailable && depositPins.isCurrent
            mutable.update {
                when {
                    isGone -> it.copy(phase = KernelPhase.Unavailable)
                    it.phase == KernelPhase.Loading -> it.copy(phase = KernelPhase.Failed(KernelPhases.problem(error)))
                    else -> it
                }
            }
        }
        return false
    }

    /**
     * N4 : l'échéance de la pause est passée. La phase se recalcule d'abord sur l'horloge de l'appareil, puis l'état se
     * relit : hors ligne, le pavé revient quand même ; en ligne, la passerelle a le dernier mot (pause prolongée).
     */
    public suspend fun pauseElapsed() {
        mutable.update { s ->
            val status = s.status
            if (s.phase !is KernelPhase.PausedUntil || status == null) s else s.copy(phase = KernelPhases.phase(status, ring.isOpen(), clock()))
        }
        refresh()
    }

    // Création (N1)

    /** `kind` : la forme choisie, pour que le pavé s'ouvre dedans la prochaine fois (#22929). */
    public suspend fun create(code: String, kind: KernelCodeKind? = null): KernelCreateOutcome {
        val opaque = opaque ?: return KernelCreateOutcome.FAILED
        if (isAway) return KernelCreateOutcome.FAILED
        return working {
            val startedAt = epoch
            if (openVaults.isClosing) return@working KernelCreateOutcome.FAILED
            var finishSent = false
            var origin: String? = null
            var grant: KernelSessionGrant? = null
            var adopted = false
            val masterKey = KernelCrypto.randomKey()
            val door = KernelCodeDoor.vault(masterKey)
            val keys = KernelCategory.entries.associateWith { KernelCrypto.randomKey() }
            try {
                val registration = opaque.startRegistration(code)
                val started = service.setupStart(registration.request)
                val finished = opaque.finishRegistration(code, registration.state, started.registrationResponse)
                val exportKey = KernelBase64Url.decode(finished.exportKey) ?: return@working KernelCreateOutcome.FAILED
                val (wrappedMasterKey, wrapped) = exportKey.use { export ->
                    withContext(crypto) {
                        door.wrap(export) to
                            keys.map { (category, key) -> KernelWrappedCategory(category, KernelCrypto.wrapCategoryKey(key, masterKey, category.name)) }
                    }
                }
                val proposal = KernelSetupProposal(finished.record, wrappedMasterKey, wrapped, started.epoch, kind)
                val login = opaque.startLogin(code)
                val proof = service.setupTrial(proposal, login.request)?.let { trial ->
                    withContext(crypto) { door.prove(trial, code, login.state, opaque).also { trial.proveFolders(keys, masterKey) } }
                }
                origin = expectOwnEcho("created")
                finishSent = true
                val granted = service.setupFinish(proposal, origin, proof).also { grant = it }
                val found = handOver<KernelDepositOpening>(crypto, { it.erase() }) { deposits.read(granted, masterKey, folders(keys, null)) }
                adopted = adopt(startedAt, granted, masterKey, keys, deposits = found)
                if (!adopted) {
                    revoke(granted.sessionToken).join()
                    mutable.update { it.copy(createdWhileLeaving = true) }
                    refresh()
                    return@working KernelCreateOutcome.CREATED_BUT_LOCKED
                }
                refresh()
                KernelCreateOutcome.CREATED
            } catch (cancelled: CancellationException) {
                if (!adopted) grant?.let { revoke(it.sessionToken) }
                throw cancelled
            } catch (error: Exception) {
                mutable.update { it.copy(lastError = KernelPhases.problem(error)) }
                if (!finishSent || !KernelPhases.mayHaveBeenApplied(error)) {
                    origin?.let(echoes::cancel)
                    return@working KernelCreateOutcome.FAILED
                }
                mutable.update { it.copy(creationUnconfirmed = !(origin?.let(echoes::wasAbsorbed) ?: false)) }
                KernelCreateOutcome.UNCONFIRMED
            } finally {
                masterKey.fill(0)
                keys.values.forEach { it.fill(0) }
            }
        }
    }

    /** La relecture dit qu'aucun Kernel n'est né de cette création. */
    internal fun creationRefuted() = mutable.update { it.copy(creationUnconfirmed = false) }

    // Ouverture (N3, N9)

    /**
     * `warmsRecents` : le coffre ouvert déchiffre la première page de chaque dossier AVANT de se dire ouvert — le
     * pavé ondule pendant ce temps, et l'accueil paraît rempli ; il lit le reste ensuite.
     * `lastTryAccepted` : l'avertissement du dernier essai vient d'être accepté ; sans lui, cet essai-là ne part pas
     * ([KernelUnlockOutcome.LastTry]).
     * [kept] : le code d'un genre gardé à part (#26896), jamais avec [category].
     * [recover] : le code du KERNEL, redemandé pour ce dossier au code oublié (#26902) ; jamais avec les deux précédents.
     */
    public suspend fun unlock(
        code: String,
        category: KernelCategory? = null,
        warmsRecents: Boolean = false,
        lastTryAccepted: Boolean = false,
        kept: KernelSeparateFolder? = null,
        recover: KernelCodedFolder? = null,
    ): KernelUnlockOutcome {
        val opaque = opaque ?: return KernelUnlockOutcome.Failed(KernelProblem.UNAVAILABLE)
        if (isAway) return KernelUnlockOutcome.Failed(KernelProblem.LOCKED)
        return working {
            val folder = KernelCodedFolder.of(category, kept)
            val startedAt = epoch
            if (openVaults.isClosing) return@working KernelUnlockOutcome.Failed(KernelProblem.LOCKED)
            val session = if (folder == null && recover == null) null else ring.session(clock())
            if (recover != null) {
                if (session == null || !ring.hasMasterKey()) return@working KernelUnlockOutcome.Failed(KernelProblem.LOCKED)
                forgotten.ask(recover)
            }
            var granted: String? = null
            var opened = false
            moveDoor(KernelVaultDoor.Checking, category, kept)
            try {
                // L'état se relit pendant le calcul du code : une lecture par ouverture, et rien ne part avant sa réponse.
                val (held, login) = coroutineScope {
                    val reading = async(start = CoroutineStart.UNDISPATCHED) { heldBack(folder, lastTryAccepted) }
                    val login = opaque.startLogin(code)
                    reading.await() to login
                }
                val position = if (held == null) alertPosition() else null
                if (epoch != startedAt || isAway || !depositPins.isCurrent) return@working KernelUnlockOutcome.Failed(KernelProblem.LOCKED)
                if (held != null) return@working held
                val check = KernelCodeCheck(service, opaque, code, folder?.target ?: VAULT, session, recover?.target, position)
                val passed = check.passed(login) { epoch == startedAt && !isAway } ?: return@working refused(granted = null)
                val grant = passed.grant
                granted = grant.sessionToken.takeIf { it != session }
                if (epoch != startedAt || isAway) return@working refused(granted)
                if (recover != null) return@working recovered(grant, recover, startedAt, granted)
                val exportKey = KernelBase64Url.decode(passed.exportKey) ?: return@working refused(granted, KernelProblem.GENERIC)
                if (!exportKey.use { open(startedAt, grant, it, category, kept, announces = !warmsRecents) }) return@working refused(granted)
                granted = null
                publishIfInside(startedAt) { moveDoor(KernelVaultDoor.Ajar, category, kept) }
                if (warmsRecents) {
                    library.decodeEverything(firstPagesOnly = true) { done, total ->
                        publishIfInside(startedAt) { advanceDoor(done, total, category) }
                    }
                    if (epoch != startedAt) return@working KernelUnlockOutcome.Failed(KernelProblem.LOCKED)
                }
                opened = publishIfInside(startedAt) {
                    moveDoor(KernelVaultDoor.reading(1, 1), category, kept)
                    if (state.value.status?.countsCode(folder?.target) == true) mutable.update(::afterRightCode)
                }
                KernelUnlockOutcome.Opened
            } catch (error: KernelServiceError) {
                outcome(error)
            } catch (cancelled: CancellationException) {
                granted?.let(::revoke)
                throw cancelled
            } catch (error: Exception) {
                granted?.let(::revoke)
                KernelUnlockOutcome.Failed(KernelPhases.problem(error))
            } finally {
                if (!opened) moveDoor(KernelVaultDoor.Closed, category, kept)
            }
        }
    }

    /**
     * Le code du Kernel est juste, redonné pour un dossier au code oublié : la session et tout ce qu'elle a ouvert restent. Un jeton
     * neuf vient d'une passerelle qui ne connaît pas cette demande : il ne sert à rien ici.
     */
    private suspend fun recovered(grant: KernelSessionGrant, folder: KernelCodedFolder, startedAt: Int, granted: String?): KernelUnlockOutcome {
        if (granted != null) return refused(granted, KernelProblem.FOLDER_NOT_RECOVERABLE)
        publishIfInside(startedAt) {
            KernelPhases.epochMs(grant.expiresAt)?.let(ring::touch)
            mutable.update(::afterRightCode)
        }
        return forgotten.receive(grant, folder, startedAt)?.let(KernelUnlockOutcome::Failed) ?: KernelUnlockOutcome.Opened
    }

    /**
     * L'état se relit avant tout envoi de code, du coffre comme d'un dossier : un autre appareil a pu épuiser les essais (#26547).
     * Le code d'un dossier ne se compte pas (#26902) : il n'est jamais le dernier essai, mais une pause du Kernel le retient.
     */
    private suspend fun heldBack(folder: KernelCodedFolder?, lastTryAccepted: Boolean): KernelUnlockOutcome? {
        val isRead = reread()
        return KernelPhases.heldBack(state.value, isRead, lastTryAccepted || state.value.status?.countsCode(folder?.target) == false)
    }

    /** Le code juste du Kernel a remis les essais à zéro : l'état lu juste avant l'envoi vaut toujours, rien ne se relit. */
    private fun afterRightCode(state: KernelVaultState): KernelVaultState {
        val status = state.status?.afterRightCode() ?: return state
        return state.copy(status = status, phase = KernelPhases.phase(status, ring.isOpen(), clock()))
    }

    /** Ce que l'alerte de cet essai portera : rien sans l'accord du propriétaire, et une position illisible n'arrête jamais un essai. */
    private suspend fun alertPosition(): KernelAlertPosition? {
        if (state.value.status?.alertPosition != true) return null
        return withContext(crypto) { runCatching(lastPosition).getOrNull() }
    }

    /** Le pavé paraît : le relevé part à côté, l'essai ne l'attend jamais. Sans l'accord du propriétaire, rien n'est relevé. */
    public suspend fun codePadShown() {
        if (state.value.status?.alertPosition != true) return
        try {
            preparePosition()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Sans relevé, l'essai part avec la dernière position récente, ou sans position.
        }
    }

    private fun moveDoor(door: KernelVaultDoor, category: KernelCategory?, kept: KernelSeparateFolder?) =
        mutable.update { it.copy(door = KernelDoorState(door, category, kept)) }

    /** Les dossiers finissent ensemble, dans un ordre quelconque : la porte ne recule jamais. */
    private fun advanceDoor(done: Int, total: Int, category: KernelCategory?) {
        val next = KernelVaultDoor.reading(done, total)
        mutable.update { if (next.openness > it.door.above(category).openness) it.copy(door = KernelDoorState(next, category)) else it }
    }

    /** Une ouverture doublée par une sortie : la session accordée (si elle est neuve) est révoquée, rien n'est adopté. */
    private suspend fun refused(granted: String?, problem: KernelProblem = KernelProblem.LOCKED): KernelUnlockOutcome {
        granted?.let { revoke(it).join() }
        refresh()
        return KernelUnlockOutcome.Failed(problem)
    }

    /** La pause ou l'effacement qu'un refus vient de servir se montre même si la relecture échoue (#24587) ; jamais sous un autre compte. */
    private suspend fun outcome(error: KernelServiceError): KernelUnlockOutcome {
        if (!reread() && depositPins.isCurrent) {
            KernelPhases.served(error, ring.isOpen(), clock())?.let { served -> mutable.update { it.copy(phase = served) } }
        }
        return when (error) {
            is KernelServiceError.WrongCode -> {
                val failure = error.failure
                val until = KernelPhases.epochMs(failure.lockedUntil)
                when {
                    failure.destroyed -> KernelUnlockOutcome.Destroyed
                    until != null && until > clock() -> KernelUnlockOutcome.Paused(until)
                    else -> {
                        val plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failure.consecutiveFailures)
                        KernelUnlockOutcome.Wrong(
                            KernelLockInfo(
                                failures = failure.consecutiveFailures,
                                attemptsBeforeNextConsequence = failure.attemptsBeforeNextConsequence,
                                nextConsequenceIsDestroy = plan.consequence == KernelAttemptPolicy.Consequence.DESTROY,
                                nextPauseMs = plan.lockForMs,
                                nextFailureDestroys = failure.nextFailureDestroys,
                            ),
                        )
                    }
                }
            }
            is KernelServiceError.Locked -> KernelUnlockOutcome.Paused(KernelPhases.epochMs(error.until) ?: (clock() + HOUR_MS))
            is KernelServiceError.Destroyed -> KernelUnlockOutcome.Destroyed
            else -> KernelPhases.unopened(error, state.value.phase, clock())
        }
    }

    /**
     * Déchiffre les clés que l'accord enveloppe puis les adopte — SI aucune sortie n'a eu lieu depuis [startedAt].
     * L'époque se relit sous le verrou de l'anneau, au moment même de l'adoption : le déchiffrement suspend, et une
     * sortie peut s'y glisser (audit #23850). Rend `false` si rien n'a été adopté ; toute clé déchiffrée s'efface.
     */
    private suspend fun open(startedAt: Int, grant: KernelSessionGrant, exportKey: ByteArray, category: KernelCategory?, kept: KernelSeparateFolder?, announces: Boolean): Boolean {
        val expiresAt = KernelPhases.epochMs(grant.expiresAt)
        if (kept != null) return openSeparate(startedAt, grant, exportKey, kept, expiresAt)
        if (category != null) {
            val wrapped = grant.categories?.firstOrNull { it.category == category }?.wrappedKey ?: return false
            val masterKey = ring.masterKey() ?: return false
            val (key, found) = masterKey.use { mk ->
                handOver<Pair<ByteArray, KernelDepositOpening>>(crypto, { (key, found) -> key.fill(0); found.erase() }) {
                    val key = KernelCrypto.ownCategoryWrappingKey(mk, exportKey, category.name).use { KernelCrypto.unwrapCategoryKey(wrapped, it, category.name) }
                    key to deposits.read(grant, mk, mapOf(category.name to key))
                }
            }
            return key.use {
                openedFolder(startedAt, category, it, expiresAt, found).also { isIn -> if (isIn) forgotten.keepCopy(category.name, key, grant, startedAt) }
            }
        }
        val wrappedMasterKey = grant.wrappedMasterKey ?: return false
        val (opened, keptKey, found) = handOver<Triple<Pair<ByteArray, Map<KernelCategory, ByteArray>>, ByteArray?, KernelDepositOpening>>(
            crypto, { (keys, kept, found) -> erase(keys); kept?.fill(0); found.erase() },
        ) {
            val keys = unwrapAll(exportKey, wrappedMasterKey, grant)
            val kept = KernelKeptKeys.opened(grant, keys.first)
            Triple(keys, kept, deposits.read(grant, keys.first, folders(keys.second, kept)))
        }
        return adopt(startedAt, grant, opened.first, opened.second, announces, keptKey, found)
    }

    /** La clé d'un dossier de médias entre dans l'anneau, avec ce que [found] prouve de son dépôt. */
    internal fun openedFolder(startedAt: Int, category: KernelCategory, key: ByteArray, expiresAt: Long?, found: KernelDepositOpening): Boolean {
        if (!ring.addCategory(startedAt, category, key, expiresAt, found.proven.values)) {
            found.erase()
            return false
        }
        return opened(startedAt, found) { it.copy(openedCategories = ring.openedCategories()) }
    }

    /** Un genre gardé à part : sa clé seule, sous HKDF(MK ‖ export_key). Aucun ajout n'y va, donc aucune clé de dépôt. */
    private suspend fun openSeparate(startedAt: Int, grant: KernelSessionGrant, exportKey: ByteArray, folder: KernelSeparateFolder, expiresAt: Long?): Boolean {
        val wrapped = grant.folders?.firstOrNull { it.folder == folder.folder }?.wrappedKey ?: return false
        val masterKey = ring.masterKey() ?: return false
        val key = masterKey.use { mk ->
            handOver<ByteArray>(crypto, { it.fill(0) }) {
                KernelCrypto.ownCategoryWrappingKey(mk, exportKey, folder.folder).use { KernelCrypto.unwrapCategoryKey(wrapped, it, folder.folder) }
            }
        }
        return key.use {
            (ring.addSeparate(startedAt, folder, it, expiresAt) && apart.opened(startedAt, folder))
                .also { isIn -> if (isIn) forgotten.keepCopy(folder.folder, it, grant, startedAt) }
        }
    }

    private fun folders(keys: Map<KernelCategory, ByteArray>, keptKey: ByteArray?): Map<String, ByteArray> =
        keys.mapKeys { it.key.name } + listOfNotNull(keptKey?.let { KernelKept.FOLDER to it })

    private fun erase(opened: Pair<ByteArray, Map<KernelCategory, ByteArray>>) {
        opened.first.fill(0)
        opened.second.values.forEach { it.fill(0) }
    }

    /** La clé maîtresse puis chaque dossier qui hérite ; un échec efface ce qui a déjà été déchiffré. */
    private fun unwrapAll(exportKey: ByteArray, wrappedMasterKey: String, grant: KernelSessionGrant): Pair<ByteArray, Map<KernelCategory, ByteArray>> {
        val mk = KernelCrypto.kek(exportKey, VAULT).use { KernelCrypto.unwrapMasterKey(wrappedMasterKey, it) }
        val keys = mutableMapOf<KernelCategory, ByteArray>()
        try {
            grant.categories.orEmpty()
                .filter { it.mode == KernelCategoryMode.INHERITED && it.wrappedKey != null }
                .forEach { keys[it.category] = KernelCrypto.unwrapCategoryKey(it.wrappedKey!!, mk, it.category.name) }
        } catch (error: Exception) {
            mk.fill(0)
            keys.values.forEach { it.fill(0) }
            throw error
        }
        return mk to keys
    }

    /**
     * Adopte la session et ses clés si l'époque n'a pas bougé ; efface les clés reçues dans tous les cas.
     * `announces = false` garde la phase : l'appelant dit le coffre ouvert une fois son préchargement fait.
     */
    private fun adopt(
        startedAt: Int,
        grant: KernelSessionGrant,
        masterKey: ByteArray,
        keys: Map<KernelCategory, ByteArray>,
        announces: Boolean = true,
        keptKey: ByteArray? = null,
        deposits: KernelDepositOpening,
    ): Boolean {
        val adoption = try {
            ring.adopt(startedAt, grant.sessionToken, KernelPhases.epochMs(grant.expiresAt), masterKey, keys, keptKey, deposits.proven.values)
        } finally {
            masterKey.fill(0)
            keys.values.forEach { it.fill(0) }
            keptKey?.fill(0)
        }
        if (adoption !is KernelAdoption.Adopted) {
            deposits.erase()
            return false
        }
        // L'anneau vient de repartir de rien : les genres à part redemandent leur code.
        publishIfInside(startedAt) { apart.forget(); forgotten.forget() }
        adoption.previous?.let(::revoke)
        return opened(startedAt, deposits) {
            it.copy(
                openedCategories = ring.openedCategories(),
                createdWhileLeaving = false,
                creationUnconfirmed = false,
                phase = if (announces) KernelPhase.Open else it.phase,
            )
        }
    }

    /**
     * Tout ce que l'ouverture lance retient ses clés AVANT que le coffre ne se dise ouvert : l'appelant peut les réduire dès
     * qu'il le lit. `false` : on est sorti entre-temps, rien ne s'annonce.
     */
    private fun opened(startedAt: Int, found: KernelDepositOpening, announce: (KernelVaultState) -> KernelVaultState): Boolean {
        deposits.opened(startedAt, found)
        deposits.convertAfterOpening(startedAt, isPanel)
        owed.afterOpening(isPanel)
        return publishIfInside(startedAt) { mutable.update(announce) }
    }

    // Verrouillage

    public suspend fun lock() {
        leave().join()
        refresh()
    }

    /** Sortir du Kernel : les clés s'effacent AVANT tout retour, puis la session serveur est révoquée sur [scope]. */
    public fun leave(): Job {
        val token = forgetKeys()
        return token?.let(::revoke) ?: Job().apply { complete() }
    }

    private fun revoke(token: String): Job =
        scope.launch(NonCancellable) { runCatching { service.lock(token) } }.also(openVaults::revoking)

    /** Efface toute clé et tout manifeste déchiffré de la mémoire ; rend le jeton à révoquer. */
    public fun forgetKeys(): String? {
        setup.pageLeft()
        return forgetOpened()
    }

    /** Ce que l'ouverture a donné, sans toucher à l'assistant : une recréation de l'activité le retrouve à son étape. */
    private fun forgetOpened(): String? {
        val token = synchronized(ring) { ring.forget().also { library.forget(); kept.forget(); apart.forget(); forgotten.forget() } }
        deposits.closed()
        grace.reset()
        mutable.update {
            it.copy(
                epoch = ring.epoch,
                openedCategories = emptySet(),
                door = KernelDoorState(),
                phase = if (it.phase == KernelPhase.Open) KernelPhase.Loading else it.phase,
            )
        }
        return token
    }

    /** L'arrière-plan verrouille sur-le-champ, y compris une ouverture encore en vol, et oublie le code qu'on choisissait. */
    public fun wentToBackground(): Job? {
        isAway = true
        setup.pageLeft()
        if (!ring.hasSessionOrKeys() && working.get() == 0) return null
        val revocation = leave()
        return scope.launch {
            revocation.join()
            refresh()
        }
    }

    /**
     * L'écran quitte la composition sans la croix : le coffre se referme et RELIT son état, pour rendre la porte au retour
     * plutôt qu'un chargement sans fin. Seule une recréation de l'activité ([isRecreating] : thème, langue, taille de texte)
     * garde l'étape de l'assistant ; changer d'onglet oublie le code choisi.
     */
    public fun screenLeft(isRecreating: Boolean): Job {
        val revocation = (if (isRecreating) forgetOpened() else forgetKeys())?.let(::revoke)
        return scope.launch {
            revocation?.join()
            refresh()
        }
    }

    public fun becameActive() {
        isAway = false
    }

    // Session, clés

    /**
     * Une session expirée ici l'est peut-être pas là-bas : on SORT (révocation comprise), jamais un simple oubli. L'état se
     * relit aussitôt : la sortie change l'époque, et l'opération qui lève n'est alors plus celle qui rendrait la porte.
     */
    internal fun session(): String = ring.session(clock()) ?: run {
        screenLeft(isRecreating = false)
        throw KernelServiceError.SessionRequired
    }

    /**
     * Publie SI aucune sortie n'a eu lieu depuis [startedAt] et que [category] (quand elle est nommée) est encore
     * ouverte — sous le verrou de [forgetKeys] : une liste déchiffrée avant une sortie ne reparaît jamais après
     * elle (audit #23850). Le coffre et sa bibliothèque ne sont pas confinés à un fil : c'est ce verrou qui ordonne.
     */
    internal fun publishIfInside(startedAt: Int, category: KernelCategory? = null, publish: () -> Unit): Boolean =
        synchronized(ring) {
            val inside = ring.epoch == startedAt && (category == null || ring.isReadable(category))
            if (inside) publish()
            inside
        }

    internal fun categoryKey(category: KernelCategory): ByteArray = ring.categoryKey(category) ?: throw KernelCategoryClosed(category)

    /** Referme des dossiers sans toucher au coffre : leur clé et leurs manifestes s'effacent. */
    public fun closeCategories(categories: Set<KernelCategory>) {
        synchronized(ring) {
            ring.closeCategories(categories)
            library.drop(categories)
        }
        mutable.update { it.copy(openedCategories = ring.openedCategories()) }
    }

    /**
     * Moindre privilège : une garde sans écran ne tient que les clés des dossiers qu'elle remplit. [keepsKept] garde celle
     * des messages gardés ; elle doit déjà exister ([KernelKeptShelf.prepare]), la clé maîtresse s'efface ici.
     */
    public fun narrowKeys(to: Set<KernelCategory>, keepsKept: Boolean = false) {
        synchronized(ring) {
            ring.narrow(to, keepsKept)
            library.drop(KernelCategory.entries.toSet() - to)
            if (!keepsKept) kept.forget()
            apart.forget()
            forgotten.forget()
        }
        mutable.update { it.copy(openedCategories = ring.openedCategories()) }
    }

    internal fun handle(error: Throwable) {
        if (error is KernelLeftDuringOperation) return
        if (error is KernelServiceError.SessionRequired) {
            forgetKeys()
            scope.launch { refresh() }
        }
        mutable.update { it.copy(lastError = KernelPhases.problem(error)) }
    }

    public fun clearError() {
        mutable.update { it.copy(lastError = null) }
    }

    /**
     * Le contenu d'un élément, pour la visionneuse. Un échec passe par [handle] : une session que la passerelle ne connaît
     * plus referme le coffre et relit la porte, au lieu de laisser l'écran attendre (#23916). `null` ⇒ rien à montrer.
     */
    public suspend fun read(entry: KernelEntry, progress: (Double) -> Unit = {}): ByteArray? = try {
        library.content(entry, progress)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        handle(error)
        null
    }

    // Échos, minute des dossiers (K3)

    internal fun expectOwnEcho(reason: String): String = KernelOwnEchoes.newOrigin().also { echoes.expect(reason, it, clock()) }

    internal fun cancelOwnEcho(origin: String) = echoes.cancel(origin)

    /** `kernel:state` reçu : l'écho d'une action d'ici ne referme rien ; tout le reste, ou un objet illisible, verrouille. */
    public fun stateChanged(event: KernelStateEvent?): Job? {
        if (event != null && echoes.absorb(event.reason, event.origin, clock())) {
            if (event.reason == "created") mutable.update { it.copy(creationUnconfirmed = false) }
            return null
        }
        val revocation = leave()
        return scope.launch {
            revocation.join()
            refresh()
        }
    }

    public fun categoryEntered(category: KernelCategory) {
        grace.entered(category)
    }

    /** On sort d'un dossier à code propre : il reste lisible une minute. Un dossier qui hérite reste ouvert avec le Kernel. */
    public fun categoryLeft(category: KernelCategory) {
        if (mode(category) == KernelCategoryMode.OWN_CODE && isReadable(category)) grace.left(category, elapsed())
    }

    /** Les dossiers dont la minute est passée oublient leur clé ; le coffre reste ouvert. */
    public fun expireCategoryGrace() {
        apart.expireGrace(elapsed())
        val expired = grace.expired(elapsed())
        if (expired.isEmpty()) return
        grace.drop(expired)
        closeCategories(expired)
    }

    // Réglages (N12 à N14)

    /**
     * Une écriture chez la passerelle va AU BOUT, même si l'écran qui l'a lancée part : elle court sur [scope], qui
     * survit à l'écran, et l'appelant n'attend que son issue (les `Task` non structurées d'iOS). Annuler l'appelant
     * n'annule que l'attente — jamais une requête en vol, ni la relecture d'état qui la suit (relecture de la PR #24478).
     */
    internal suspend fun <T> toTheEnd(block: suspend () -> T): T = scope.async { block() }.await()

    /** Nouveau code du coffre : nouvel enregistrement OPAQUE, MK ré-enveloppée. Aucun fichier n'est rechiffré. */
    public suspend fun changeVaultCode(code: String, kind: KernelCodeKind? = null): Boolean =
        reRegister(code, "code-changed", kind) { masterKey, pose -> pose(KernelCodeDoor.vault(masterKey)) }

    /** Active (ou change) le code propre d'une catégorie : sa clé est ré-enveloppée sous HKDF(MK ‖ export_key). */
    public suspend fun setOwnCode(code: String, category: KernelCategory): Boolean =
        reRegister(code, CATEGORY_CODE_CHANGED, kind = null) { masterKey, pose -> categoryKey(category).use { pose(KernelCodeDoor.folder(category.name, it, masterKey)) } }

    /** Le code d'un dossier dont l'appelant tient la clé : un genre gardé à part (#26896), ou un code oublié (#26902). */
    internal suspend fun setFolderCode(code: String, folder: String, key: ByteArray): Boolean =
        reRegister(code, CATEGORY_CODE_CHANGED, kind = null) { masterKey, pose -> pose(KernelCodeDoor.folder(folder, key, masterKey)) }

    /** Retire le code propre : la catégorie hérite de nouveau du code du Kernel. */
    public suspend fun removeOwnCode(category: KernelCategory): Boolean = removeFolderCode(category.name) { categoryKey(category) }

    /** [key] : une copie, effacée ici. */
    internal suspend fun removeFolderCode(folder: String, key: () -> ByteArray): Boolean = toTheEnd {
        working {
            try {
                val token = session()
                val (wrapped, proof) = (ring.masterKey() ?: throw KernelServiceError.SessionRequired).use { mk ->
                    key().use { returnedKey(folder, it, mk, token) }
                }
                if (ring.session(clock()) != token) throw KernelServiceError.SessionRequired
                withOwnEcho(CATEGORY_CODE_CHANGED) { origin ->
                    service.codeFinish(folder, KernelCategoryMode.INHERITED, null, wrapped, token, origin, proof)
                }
                refresh()
                true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                handle(error)
                false
            }
        }
    }

    /** La clé d'un dossier sous la clé maîtresse, rouverte telle que la passerelle l'a reçue AVANT de remplacer l'ancienne (#26438). */
    private suspend fun returnedKey(folder: String, key: ByteArray, masterKey: ByteArray, token: String): Pair<String, KernelCodeProof?> {
        val wrapped = KernelCrypto.wrapCategoryKey(key, masterKey, folder)
        val trial = service.codeTrial(folder, KernelCategoryMode.INHERITED, registrationRecord = "", wrapped, startLoginRequest = "", token)
        return wrapped to trial?.proveReturned(folder, key, masterKey)
    }

    /** « Position dans les alertes » (#22777), coffre ouvert. */
    public suspend fun setAlertPosition(enabled: Boolean): Boolean = toTheEnd {
        working {
            try {
                service.setAlertPosition(enabled, session())
                refresh()
                true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                handle(error)
                false
            }
        }
    }

    /** Les codes propres choisis à la création, appliqués un par un ; rend ceux qui ne l'ont PAS été. */
    public suspend fun applyOwnCodes(codes: Map<KernelCategory, String>): Map<KernelCategory, String> {
        val remaining = codes.toMutableMap()
        for ((category, code) in codes.entries.sortedBy { it.key.name }) {
            if (isOpen && setOwnCode(code, category)) remaining.remove(category)
        }
        return remaining
    }

    /** Le nouveau code ouvre une fois AVANT d'être posé (#26067) : s'il n'ouvre pas, l'ancien reste. [behind] : la porte qu'il garde. */
    private suspend fun reRegister(
        code: String,
        reason: String,
        kind: KernelCodeKind?,
        behind: suspend (masterKey: ByteArray, pose: suspend (KernelCodeDoor) -> Unit) -> Unit,
    ): Boolean {
        val opaque = opaque ?: return false
        return toTheEnd {
            working {
                try {
                    val token = session()
                    (ring.masterKey() ?: throw KernelServiceError.SessionRequired).use { masterKey ->
                        behind(masterKey) { door -> pose(door, code, token, reason, opaque, kind) }
                    }
                    refresh()
                    true
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    handle(error)
                    false
                }
            }
        }
    }

    private suspend fun pose(door: KernelCodeDoor, code: String, token: String, reason: String, opaque: KernelOpaqueClient, kind: KernelCodeKind?) {
        val registration = opaque.startRegistration(code)
        val response = service.codeStart(door.target, registration.request, token)
        val finished = opaque.finishRegistration(code, registration.state, response)
        val wrapped = (KernelBase64Url.decode(finished.exportKey) ?: throw KernelCodeNotProven()).use { withContext(crypto) { door.wrap(it) } }
        val recoveryKey = door.recoveryKey(state.value.status?.epoch)
        val login = opaque.startLogin(code)
        val proof = service.codeTrial(door.target, door.mode, finished.record, wrapped, login.request, token, recoveryKey)
            ?.let { withContext(crypto) { door.prove(it, code, login.state, opaque) } }
        // Sortir du Kernel pendant l'essai l'arrête là : l'ancien code reste.
        if (ring.session(clock()) != token) throw KernelServiceError.SessionRequired
        withOwnEcho(reason) { origin -> service.codeFinish(door.target, door.mode, finished.record, wrapped, token, origin, proof, kind, recoveryKey) }
    }

    /** L'origine est attendue AVANT l'envoi (l'événement peut précéder la réponse) et retirée si la requête échoue. */
    internal suspend fun withOwnEcho(reason: String, request: suspend (String) -> Unit) {
        val origin = expectOwnEcho(reason)
        try {
            request(origin)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            cancelOwnEcho(origin)
            throw error
        }
    }

    /** N13 : un échec de lecture se DIT ([KernelAttemptsRead.Failed]) — il ne se confond pas avec un journal vide. */
    public suspend fun attempts(): KernelAttemptsRead = try {
        KernelAttemptsRead.Rows(service.attempts(session()))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        handle(error)
        KernelAttemptsRead.Failed(KernelPhases.problem(error))
    }

    /**
     * N14 : le mot tapé est vérifié par l'écran, le mot de passe du compte par la passerelle. La relecture qui suit va au
     * bout ([toTheEnd]) : c'est elle qui rend « Kernel détruit », sans attendre l'écho `kernel:state`.
     */
    public suspend fun destroy(accountPassword: String): Boolean = toTheEnd {
        working {
            try {
                service.destroy(accountPassword)
                forgetKeys()
                refresh()
                true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                handle(error)
                false
            }
        }
    }

    internal fun launch(block: suspend CoroutineScope.() -> Unit): Job = scope.launch(block = block)

    internal fun <T> async(block: suspend CoroutineScope.() -> T): Deferred<T> = scope.async(block = block)

    internal suspend fun <T> working(block: suspend () -> T): T {
        mutable.update { it.copy(isWorking = working.incrementAndGet() > 0) }
        try {
            return block()
        } finally {
            mutable.update { it.copy(isWorking = working.decrementAndGet() > 0) }
        }
    }

    private companion object {
        const val VAULT = "VAULT"
        const val CATEGORY_CODE_CHANGED = "category-code-changed"
        const val HOUR_MS = 3_600_000L
        const val NANOS_PER_MS = 1_000_000L
    }
}
