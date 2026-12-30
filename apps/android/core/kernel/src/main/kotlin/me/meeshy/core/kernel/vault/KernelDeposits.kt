package me.meeshy.core.kernel.vault

import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.deposit.KernelDepositCandidate
import me.meeshy.core.kernel.deposit.KernelDepositKey
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositMemory
import me.meeshy.core.kernel.deposit.KernelDepositMode
import me.meeshy.core.kernel.deposit.KernelDepositOpening
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelDepositServedSetting
import me.meeshy.core.kernel.deposit.KernelDepositSetting
import me.meeshy.core.kernel.deposit.KernelDepositSettingRule
import me.meeshy.core.kernel.deposit.KernelDepositVault
import me.meeshy.core.kernel.service.KernelDepositPair
import me.meeshy.core.kernel.service.KernelDepositServiceProviding
import me.meeshy.core.kernel.service.KernelSealedRow
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelSessionGrant

/**
 * L'ajout sans code vu d'un coffre OUVERT (#25158) : prouver et épingler la clé de dépôt de chaque dossier, la poser quand
 * elle manque, ouvrir ce qui a été déposé, tenir le réglage. L'ouverture est la seule source de vérité ; rien ici ne la
 * retarde ni ne la fait échouer.
 */
public class KernelDeposits internal constructor(
    private val vault: KernelVault,
    private val service: KernelDepositServiceProviding?,
    private val pins: KernelDepositPinStore,
    private val crypto: CoroutineDispatcher,
) {
    /** Ce que la dernière ouverture a lu dans son accord. Vaut tant que [startedAt] est l'époque du coffre. */
    private class Context(val startedAt: Int, val vault: KernelDepositVault, val mayPin: Boolean, val refused: Set<String>)

    @Volatile
    private var context: Context? = null
    private val provisioning = CopyOnWriteArrayList<Job>()
    private val converting = CopyOnWriteArrayList<Job>()

    /** « Demander le code à chaque ajout » : ce que l'appareil se rappelle ou ce que la passerelle dit, le plus strict. */
    public val requiresCode: Boolean
        get() = pins.read().setting.requiresCode || vault.state.value.status?.deposit?.requiresCode == true

    /** Cette passerelle sait garder sans code, et la fonction est ouverte. */
    public val isAvailable: Boolean get() = service != null && vault.state.value.status?.deposit?.available == true

    // Ouvrir

    internal fun read(grant: KernelSessionGrant, masterKey: ByteArray, folders: Map<String, ByteArray>): KernelDepositOpening =
        KernelDepositOpening.read(grant, pins.read().setting, masterKey, folders, draws = mayPost())

    /** L'ouverture est adoptée : ce qu'elle a prouvé s'épingle, puis ce qui manque se pose, en tâche détachée. */
    internal fun opened(startedAt: Int, opening: KernelDepositOpening) {
        val scope = opening.vault
        val verdict = opening.verdict
        if (scope == null || verdict == null) {
            pins.update { pin ->
                val kept = if (opening.isIncoherent) pin.withoutKeys() else pin
                if (opening.requiresCode) kept.requiringCode() else kept
            }
            return opening.erase()
        }
        val earlier = context?.takeIf { it.startedAt == startedAt && it.vault == scope }?.refused.orEmpty()
        context = Context(startedAt, scope, verdict.mayPin, earlier - opening.proven.keys + opening.refused)
        vault.publishIfInside(startedAt) {
            pins.update { pin ->
                val current = if (pin.isOf(scope)) pin.copy(keys = pin.keys - opening.refused) else pin.withoutKeys()
                (if (verdict.mayPin) current.pinning(scope, opening.proven.mapValues { it.value.publicKey }) else current)
                    .copy(setting = KernelDepositSettingRule.settled(pin.setting, opening.judged, verdict.memory))
            }
        }
        opening.proven.values.forEach { it.erase() }
        provision(startedAt, opening.candidates)
    }

    /** La clé d'un dossier est née coffre ouvert (messages gardés) : sa paire se pose comme à une ouverture. */
    internal suspend fun folderAdded(startedAt: Int, folder: String, folderKey: ByteArray) {
        val known = context?.takeIf { it.startedAt == startedAt && it.mayPin && folder !in it.refused } ?: return
        if (requiresCode || !mayPost()) return
        val candidate = handOver<List<KernelDepositCandidate>>(crypto, { drawn -> drawn.forEach { it.key.erase() } }) {
            listOfNotNull(KernelDepositCandidate.drawn(folder, known.vault, folderKey))
        }
        provision(startedAt, candidate)
    }

    private fun mayPost(): Boolean = service != null && vault.state.value.status?.deposit?.available != false

    private fun provision(startedAt: Int, candidates: List<KernelDepositCandidate>) {
        if (candidates.isEmpty()) return
        val token = vault.ring.session(vault.now())
        val job = vault.launch {
            for (candidate in candidates) {
                try {
                    if (token != null && vault.epoch == startedAt && !pins.read().setting.requiresCode) post(startedAt, candidate, token)
                } finally {
                    candidate.key.erase()
                }
            }
        }
        provisioning += job
        job.invokeOnCompletion { provisioning -= job }
    }

    /** La réponse est la paire que la BASE porte. Celle d'un autre appareil se prouve comme à une ouverture. Un échec attend la prochaine. */
    private suspend fun post(startedAt: Int, candidate: KernelDepositCandidate, token: String) {
        val ours = candidate.pair
        val stored = attempt { posted(ours, token) } ?: return
        if (stored.folder != ours.folder) return
        val key = if (stored.publicKey == ours.publicKey && stored.sealedPrivateKey == ours.sealedPrivateKey) {
            candidate.key.copy()
        } else {
            val folderKey = vault.ring.folderKey(ours.folder) ?: return
            withContext(crypto) { folderKey.use { KernelDepositKey.proven(stored, candidate.key.scope.vault, it) } }
        }
        vault.publishIfInside(startedAt) {
            key?.let { vault.ring.addDeposit(startedAt, it) }
            pins.update { pin -> if (key == null) pin.copy(keys = pin.keys - ours.folder) else pin.pinning(key.scope.vault, mapOf(ours.folder to key.publicKey)) }
        }
        if (key == null) return
        key.erase()
        vault.launch {
            vault.library.keyArrived(ours.folder)
            vault.kept.keyArrived(ours.folder)
        }
    }

    /** Le code exigé depuis l'ouverture se retient aussitôt : rien d'autre ne se pose, et aucun ajout ne se scelle pour rien. */
    private suspend fun posted(pair: KernelDepositPair, token: String): KernelDepositPair? = try {
        service?.postDepositKey(pair.folder, pair.publicKey, pair.sealedPrivateKey, token)
    } catch (_: KernelServiceError.DepositCodeRequired) {
        pins.update { it.requiringCode() }
        null
    }

    /** Une garde qui se ferme laisse une pose en vol finir, un instant : l'appareil ne redemandera pas le code. Rien n'est en vol en mode code. */
    public suspend fun settled() {
        withTimeoutOrNull(SETTLING_MS) { provisioning.toList().joinAll() }
    }

    // Lire

    /** La clé d'un élément, à effacer après usage. Un ajout sans code ne s'ouvre jamais comme un ajout fait avec le code, ni l'inverse. */
    internal fun itemKey(row: KernelSealedRow, folder: String, folderKey: ByteArray): ByteArray {
        if (!row.isDeposit) return KernelCrypto.unwrapItemKey(row.wrappedDek, folderKey, row.clientItemId)
        val sealed = row.depositSeal ?: return KernelCrypto.openBound(row.wrappedDek, folderKey, KernelDepositKeyScope.convertedWrapAad(row.clientItemId))
        val key = vault.ring.depositKey(folder) ?: throw KernelCryptoException(KernelCryptoException.Failure.AUTHENTICATION)
        return try {
            if (row.depositKeyId != key.scope.keyId) throw KernelCryptoException(KernelCryptoException.Failure.AUTHENTICATION)
            key.open(sealed, row.clientItemId)
        } finally {
            key.erase()
        }
    }

    // Réglage

    /**
     * Change « Demander le code à chaque ajout », coffre ouvert. `false` : rien n'a changé d'ici, et [requiresCode] dit
     * l'état réel — un autre appareil a pu le changer entre-temps ; on ne réessaie pas seul. Sous une passerelle qui renomme le
     * coffre ([KernelDepositSettingVerdict.mayPin] faux), aucun réglage ne se scelle.
     */
    public suspend fun setRequiresCode(required: Boolean): Boolean = vault.toTheEnd {
        vault.working {
            try {
                val changed = write(required)
                vault.refresh()
                if (changed && !required) provisionOpenFolders()
                changed
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                vault.handle(error)
                false
            }
        }
    }

    private suspend fun write(required: Boolean): Boolean {
        val remote = service ?: throw KernelServiceError.Unavailable
        val token = vault.session()
        val known = context?.takeIf { it.startedAt == vault.epoch && it.mayPin } ?: throw KernelServiceError.Unavailable
        val masterKey = vault.ring.masterKey() ?: throw KernelServiceError.SessionRequired
        return masterKey.use { mk ->
            val version = KernelDepositSettingRule.nextVersion(pins.read().setting, vault.state.value.status?.deposit?.settingVersion ?: 0)
            val setting = KernelDepositSetting(known.vault, version, if (required) KernelDepositMode.CODE_REQUIRED else KernelDepositMode.ALLOWED)
            val seal = withContext(crypto) { setting.seal(mk) }
            try {
                vault.withOwnEcho("deposit-setting-changed") { origin -> remote.putDepositSetting(required, seal, version, token, origin) }
                pins.update { it.copy(setting = KernelDepositMemory(seal, required, version)) }
                true
            } catch (conflict: KernelServiceError.DepositSettingConflict) {
                val served = KernelDepositServedSetting(conflict.current.requiresCode, conflict.current.settingSeal)
                pins.update { it.copy(setting = KernelDepositSettingRule.atOpening(it.setting, served, known.vault, mk).memory) }
                false
            }
        }
    }

    private suspend fun provisionOpenFolders() {
        val startedAt = vault.epoch
        (vault.ring.openFolders() - vault.ring.depositFolders()).forEach { folder ->
            vault.ring.folderKey(folder)?.use { folderAdded(startedAt, folder, it) }
        }
    }

    // Convertir, retirer

    /**
     * Une passe par ouverture, en arrière-plan : le sceau d'un ajout sans code devient une enveloppe sous la clé du dossier.
     * Elle retient ses clés avant que le coffre ne se dise ouvert — la feuille d'ajout les réduit aussitôt —, et s'arrête avec
     * lui ([closed]). [fromPanel] faux : la feuille d'ajout, qui en mode code reste le parcours d'avant, à la requête près.
     */
    internal fun convertAfterOpening(startedAt: Int, fromPanel: Boolean) {
        val remote = service ?: return
        if ((vault.state.value.status?.deposit?.unconverted ?: 0) <= 0 || (requiresCode && !fromPanel)) return
        val token = vault.ring.session(vault.now()) ?: return
        val folders = vault.ring.depositFolders().mapNotNull { folder ->
            val key = vault.ring.depositKey(folder) ?: return@mapNotNull null
            val folderKey = vault.ring.folderKey(folder)
            if (folderKey == null) key.erase()
            folderKey?.let { folder to KernelDepositConverter(key, it) }
        }.toMap()
        if (folders.isEmpty()) return
        val job = vault.launch { attempt { convertPages(remote, folders, token, startedAt) } }
        converting += job
        job.invokeOnCompletion {
            folders.values.forEach { it.erase() }
            converting -= job
        }
    }

    /** Attend la conversion en vol, ou en fait une : un ajout sans code ne change de dossier qu'une fois sous la clé du sien (#26896). */
    internal suspend fun converted(startedAt: Int) {
        if (converting.isEmpty()) convertAfterOpening(startedAt, fromPanel = true)
        converting.toList().joinAll()
    }

    /** Le coffre se ferme : une conversion en vol, qui tient des clés de dossier, s'arrête et les efface. */
    internal fun closed(): Unit = converting.forEach { it.cancel() }

    private suspend fun convertPages(remote: KernelDepositServiceProviding, folders: Map<String, KernelDepositConverter>, token: String, startedAt: Int) {
        var after: String? = null
        while (vault.epoch == startedAt) {
            val page = remote.unconvertedDeposits(after, token)
            val last = page.lastOrNull()?.id ?: return
            if (last == after || vault.epoch != startedAt) return
            val pass = withContext(crypto) { KernelDepositConverter.pass(page, folders) }
            if (vault.epoch != startedAt) return
            if (pass.converted.isNotEmpty() || pass.unreadable.isNotEmpty()) remote.convertDeposits(pass.converted, pass.unreadable, token)
            after = last
        }
    }

    /**
     * Retire des ajouts qui ne s'ouvrent pas ; rend ceux que la passerelle a retirés. Elle n'accepte qu'un ajout MARQUÉ
     * illisible : [unmarked] l'est d'abord.
     */
    internal suspend fun discard(ids: List<String>, unmarked: List<String>, token: String): Set<String> {
        val remote = service ?: throw KernelServiceError.Unavailable
        unmarked.chunked(KernelDepositServiceProviding.BATCH).forEach { remote.convertDeposits(emptyList(), it, token) }
        return ids.chunked(KernelDepositServiceProviding.BATCH).flatMapTo(HashSet()) { remote.discardDeposits(it, token) }
    }

    /** La clé de ce dossier est là, ou ne vaudra jamais rien : ce qui ne s'ouvre pas ici ne s'ouvrira nulle part. */
    internal fun mayJudge(folder: String): Boolean =
        folder in vault.ring.depositFolders() || context?.let { it.startedAt == vault.epoch && folder in it.refused } == true

    private suspend fun <T> attempt(block: suspend () -> T): T? = try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    private companion object {
        const val SETTLING_MS = 3_000L
    }
}
