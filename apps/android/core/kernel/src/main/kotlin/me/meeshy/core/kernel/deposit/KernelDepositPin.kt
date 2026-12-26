package me.meeshy.core.kernel.deposit

import kotlinx.serialization.Serializable
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.service.KernelStatus

/**
 * L'épingle d'un compte sur cet appareil (#25158, § 3) : les clés publiques PROUVÉES à une ouverture, et ce qu'on se
 * rappelle du réglage. Aucun secret, mais de l'intégrité : qui la remplace lit les ajouts futurs. Les clés et la mémoire du
 * réglage n'ont pas la même durée de vie, ni les retraits dus.
 */
@Serializable
public data class KernelDepositPin(
    val vaultId: String? = null,
    val epoch: Int? = null,
    val keys: Map<String, String> = emptyMap(),
    val setting: KernelDepositMemory = KernelDepositMemory(),
    val withdrawals: List<KernelOwedWithdrawal> = emptyList(),
) {
    internal fun isOf(vault: KernelDepositVault): Boolean = vaultId == vault.vaultId && epoch == vault.epoch

    internal fun withoutKeys(): KernelDepositPin = copy(vaultId = null, epoch = null, keys = emptyMap())

    /** Les clés d'un autre coffre ou d'une autre époque s'effacent avant que celles-ci n'entrent : jamais mélangées. */
    internal fun pinning(vault: KernelDepositVault, proven: Map<String, String>): KernelDepositPin =
        copy(vaultId = vault.vaultId, epoch = vault.epoch, keys = (if (isOf(vault)) keys else emptyMap()) + proven)

    /** La clé pour laquelle un ajout se scelle ; `null` : ce dossier demande le code. */
    internal fun key(folder: String): KernelPinnedKey? = runCatching {
        val publicKey = checkNotNull(KernelBase64Url.decode(keys.getValue(folder)))
        KernelPinnedKey(KernelDepositKeyScope(KernelDepositVault(vaultId!!, epoch!!), folder, KernelDepositKeyScope.keyId(publicKey)), publicKey)
    }.getOrNull()

    /** Durcir n'attend aucune preuve : au pire, on tape le code. */
    public fun requiringCode(): KernelDepositPin = copy(setting = setting.copy(requiresCode = true))

    /**
     * Ce qui fait foi quand l'appareil a refusé d'écrire cette épingle : aucune clé, le code exigé, et chaque retrait dû, ceux
     * qu'il tient encore ([held]) compris. En refaire un ne coûte rien ; en oublier un laisserait un message supprimé dans le Kernel.
     */
    internal fun unwritten(held: KernelDepositPin): KernelDepositPin {
        val owed = held.withdrawals.filter { kept -> withdrawals.none { it.clientItemId == kept.clientItemId } }
        return withoutKeys().requiringCode().copy(withdrawals = owed + withdrawals)
    }

    /** Un état RELU : les clés d'un autre coffre s'effacent, et « code exigé » se retient. */
    public fun after(status: KernelStatus): KernelDepositPin {
        val current = status.takeIf { it.state == KernelStatus.State.ACTIVE }?.vaultId?.let { id -> status.epoch?.let { KernelDepositVault.of(id, it) } }
        val kept = if (current != null && isOf(current)) this else withoutKeys()
        return if (status.deposit?.requiresCode == true) kept.requiringCode() else kept
    }

    internal fun owing(withdrawal: KernelOwedWithdrawal): KernelDepositPin = settled(withdrawal.clientItemId).let { it.copy(withdrawals = it.withdrawals + withdrawal) }

    internal fun settled(clientItemId: String): KernelDepositPin = copy(withdrawals = withdrawals.filterNot { it.clientItemId == clientItemId })
}

/** Un message gardé sans code auquel on a renoncé trop tard : seul le code le retire. Rien ici n'est secret. */
@Serializable
public data class KernelOwedWithdrawal(val clientItemId: String, val id: String)

internal class KernelPinnedKey(val scope: KernelDepositKeyScope, val publicKey: ByteArray)

/** Le dernier réglage vérifié. [requiresCode] peut être plus strict que [seal] : durcir n'attend aucune preuve. */
@Serializable
public data class KernelDepositMemory(val seal: String? = null, val requiresCode: Boolean = false, val version: Int = 0)

/** Où vit l'épingle du compte. [update] est atomique : deux coffres du même compte l'écrivent sans se perdre. */
public interface KernelDepositPinStore {
    public fun read(): KernelDepositPin
    public fun update(change: (KernelDepositPin) -> KernelDepositPin)

    /** Faux dès que le compte de l'app n'est plus celui de cette épingle : ce que la passerelle rend alors parle d'un autre. */
    public val isCurrent: Boolean get() = true
}

/** Demandé sous un compte et rendu sous un autre, l'état du Kernel ne dit rien de sûr, ni de l'un ni de l'autre. */
public class KernelAccountChanged : Exception("le compte a changé pendant la lecture de l'état")

/**
 * Lit l'état du Kernel par [status], et l'épingle le suit : seul un état RELU en décide, aucun événement ne l'efface de
 * lui-même. Une épingle posée PENDANT la lecture ne se juge pas sur elle : cet état peut parler du coffre d'avant. Un compte
 * qui n'est plus celui de l'épingle, avant ou après la lecture, n'y touche pas : [KernelAccountChanged] est levée, rien n'est lu.
 */
public suspend fun KernelDepositPinStore.following(status: suspend () -> KernelStatus): KernelStatus {
    if (!isCurrent) throw KernelAccountChanged()
    val before = read()
    val read = status()
    if (!isCurrent) throw KernelAccountChanged()
    update { if (it.vaultId == before.vaultId && it.epoch == before.epoch) it.after(read) else it }
    return read
}

/** Sans magasin de l'appareil : l'épingle ne survit pas à l'objet, donc l'appareil redemande le code. */
public class KernelVolatileDepositPins : KernelDepositPinStore {
    private var pin = KernelDepositPin()

    @Synchronized
    override fun read(): KernelDepositPin = pin

    @Synchronized
    override fun update(change: (KernelDepositPin) -> KernelDepositPin) {
        pin = change(pin)
    }
}
