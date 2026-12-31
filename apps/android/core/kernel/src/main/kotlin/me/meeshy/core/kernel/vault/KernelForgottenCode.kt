package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.deposit.KernelDepositOpening
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelSessionGrant

/** Un dossier qui peut avoir son propre code : de médias, ou d'un genre gardé à part. */
public sealed interface KernelCodedFolder {
    /** Le nom que la passerelle lui donne. */
    public val target: String

    public data class Media(val category: KernelCategory) : KernelCodedFolder {
        override val target: String get() = category.name
    }

    public data class Kept(val folder: KernelSeparateFolder) : KernelCodedFolder {
        override val target: String get() = folder.folder
    }

    public companion object {
        /** `null` : le Kernel lui-même. */
        public fun of(category: KernelCategory?, kept: KernelSeparateFolder?): KernelCodedFolder? = category?.let(::Media) ?: kept?.let(::Kept)
    }
}

/**
 * **Un dossier dont le code est oublié** (#26902), miroir de `KernelFolderRecovery` d'iOS. Le code du Kernel, reconnu, rend la clé du
 * dossier ; elle reste ici, et le dossier ne s'ouvre qu'une fois son sort choisi : un nouveau code, ou celui du Kernel.
 */
public class KernelForgottenCode internal constructor(
    private val vault: KernelVault,
    private val service: KernelServiceProviding,
    private val crypto: CoroutineDispatcher,
) {
    private class Held(val folder: KernelCodedFolder, val key: ByteArray, val grant: KernelSessionGrant, val startedAt: Int)

    private val mutable = MutableStateFlow<KernelCodedFolder?>(null)

    /** Le dossier dont le sort se choisit : le code du Kernel vient d'être reconnu pour lui. */
    public val proven: StateFlow<KernelCodedFolder?> = mutable.asStateFlow()

    /** Ne se touchent que sous le verrou de l'anneau, avec les autres clés. */
    private var asked: KernelCodedFolder? = null
    private var held: Held? = null

    /** Le code du Kernel part pour ce dossier. */
    internal fun ask(folder: KernelCodedFolder) {
        synchronized(vault.ring) {
            forget()
            asked = folder
        }
    }

    /** On renonce, ou le Kernel se ferme : la clé s'efface, et un code encore en vol n'en ramène pas une autre. */
    public fun forget() {
        synchronized(vault.ring) {
            asked = null
            held?.key?.fill(0)
            held = null
            mutable.value = null
        }
    }

    /** La réponse de la passerelle au code du Kernel : la copie s'ouvre sous la clé maîtresse déjà tenue. Rend ce qui l'a empêché, ou `null`. */
    internal suspend fun receive(grant: KernelSessionGrant, folder: KernelCodedFolder, startedAt: Int): KernelProblem? {
        val copy = grant.recovery?.takeIf { it.folder == folder.target } ?: return KernelProblem.FOLDER_NOT_RECOVERABLE
        val masterKey = vault.ring.masterKey() ?: return KernelProblem.LOCKED
        val key = try {
            masterKey.use { mk ->
                handOver<ByteArray>(crypto, { it.fill(0) }) { KernelCrypto.openRecoveryKey(copy.recoveryKey, mk, copy.folder, grant.epoch) }
            }
        } catch (_: KernelCryptoException) {
            return KernelProblem.FOLDER_NOT_RECOVERABLE
        }
        synchronized(vault.ring) {
            if (asked != folder || vault.epoch != startedAt) {
                key.fill(0)
                return KernelProblem.LOCKED
            }
            held = Held(folder, key, grant, startedAt)
            mutable.value = folder
        }
        return null
    }

    /** Un nouveau code pour ce dossier, qui s'ouvre alors. */
    public suspend fun setCode(code: String): Boolean = settle { held ->
        when (val folder = held.folder) {
            is KernelCodedFolder.Media -> vault.setFolderCode(code, folder.target, held.key).also { if (it) open(folder.category, held) }
            is KernelCodedFolder.Kept -> vault.apart.setCode(code, folder.folder, held = held.key)
        }
    } ?: false

    /** Le code du Kernel suffit désormais. */
    public suspend fun removeCode(): KernelOwnCodeRemoval = settle { held ->
        when (val folder = held.folder) {
            is KernelCodedFolder.Media ->
                if (vault.removeFolderCode(folder.target) { held.key.copyOf() }) {
                    open(folder.category, held)
                    KernelOwnCodeRemoval.Removed
                } else {
                    KernelOwnCodeRemoval.Refused(vault.state.value.lastError ?: KernelProblem.GENERIC)
                }
            is KernelCodedFolder.Kept -> vault.apart.removeForgottenCode(folder.folder, held.key)
        }
    } ?: KernelOwnCodeRemoval.Refused(KernelProblem.LOCKED)

    /** Va au bout même si l'écran part ; la clé qui sert est une copie, effacée ici. Réussi, il n'y a plus rien à choisir. `null` : on est sorti. */
    private suspend fun <T> settle(act: suspend (Held) -> T): T? = vault.toTheEnd {
        val mine = synchronized(vault.ring) {
            held?.takeIf { it.startedAt == vault.epoch && vault.ring.hasMasterKey() }?.let { Held(it.folder, it.key.copyOf(), it.grant, it.startedAt) }
        } ?: return@toTheEnd null
        val done = mine.key.use { act(mine) }
        if (done == true || done == KernelOwnCodeRemoval.Removed) forget()
        done
    }

    /** Quitté ou réduit pendant l'envoi : le code est changé, mais la clé ne revient pas en mémoire. */
    private suspend fun open(category: KernelCategory, held: Held) {
        val masterKey = vault.ring.masterKey() ?: return
        val found = masterKey.use { mk ->
            handOver<KernelDepositOpening>(crypto, { it.erase() }) { vault.deposits.read(held.grant, mk, mapOf(category.name to held.key)) }
        }
        vault.openedFolder(held.startedAt, category, held.key, expiresAt = null, found)
    }

    // La copie qui manque

    /**
     * Un dossier d'avant #26902 vient de s'ouvrir avec son propre code : sa copie se dépose, sans bruit. Un refus ne se dit pas, la
     * prochaine ouverture recommence.
     */
    internal suspend fun keepCopy(folder: String, key: ByteArray, grant: KernelSessionGrant, startedAt: Int) {
        val wrapped = grant.wrappedKeyWithoutCopy(folder) ?: return
        val token = vault.ring.session(vault.now()) ?: return
        val copy = (vault.ring.masterKey() ?: return).use { mk ->
            withContext(crypto) { KernelCrypto.sealRecoveryKey(key, mk, folder, grant.epoch) }
        }
        vault.launch {
            try {
                service.keepRecoveryKey(folder, wrapped, copy, token)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                return@launch
            }
            if (vault.epoch == startedAt) vault.refresh()
        }
    }
}
