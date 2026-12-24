package me.meeshy.core.kernel.deposit

import kotlinx.serialization.Serializable

/**
 * L'épingle d'un compte sur cet appareil (#25158, § 3) : les clés publiques PROUVÉES à une ouverture, et ce qu'on se
 * rappelle du réglage. Aucun secret, mais de l'intégrité : qui la remplace lit les ajouts futurs. Les clés et la mémoire du
 * réglage n'ont pas la même durée de vie.
 */
@Serializable
public data class KernelDepositPin(
    val vaultId: String? = null,
    val epoch: Int? = null,
    val keys: Map<String, String> = emptyMap(),
    val setting: KernelDepositMemory = KernelDepositMemory(),
) {
    internal fun isOf(vault: KernelDepositVault): Boolean = vaultId == vault.vaultId && epoch == vault.epoch

    internal fun withoutKeys(): KernelDepositPin = KernelDepositPin(setting = setting)

    /** Les clés d'un autre coffre ou d'une autre époque s'effacent avant que celles-ci n'entrent : jamais mélangées. */
    internal fun pinning(vault: KernelDepositVault, proven: Map<String, String>): KernelDepositPin =
        copy(vaultId = vault.vaultId, epoch = vault.epoch, keys = (if (isOf(vault)) keys else emptyMap()) + proven)
}

/** Le dernier réglage vérifié. [requiresCode] peut être plus strict que [seal] : durcir n'attend aucune preuve. */
@Serializable
public data class KernelDepositMemory(val seal: String? = null, val requiresCode: Boolean = false, val version: Int = 0)

/** Où vit l'épingle du compte. [update] est atomique : deux coffres du même compte l'écrivent sans se perdre. */
public interface KernelDepositPinStore {
    public fun read(): KernelDepositPin
    public fun update(change: (KernelDepositPin) -> KernelDepositPin)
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
