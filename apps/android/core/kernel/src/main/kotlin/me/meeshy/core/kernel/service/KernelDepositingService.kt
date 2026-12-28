package me.meeshy.core.kernel.service

import kotlinx.serialization.Serializable
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope

/**
 * Ajouter SANS code (#25158, § 6.4, routes C à F) : le compte, puis le jeton de l'élément, suffisent. Aucune ne prend la
 * session du Kernel : qui dépose ne lit rien.
 */
public interface KernelDepositingServiceProviding {
    /** Rejouée avec le même sceau, elle reprend le même élément sous un jeton neuf, ou dit qu'il est déjà gardé. */
    public suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted
    public suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String)
    public suspend fun commitDeposit(itemId: String, token: String)
    public suspend fun abandonDeposit(itemId: String, token: String)
}

/** Ce qui part pour garder un élément sans code. Rien n'y est en clair ; l'appareil ne sait plus le rouvrir. */
@Serializable
public data class KernelSealedDeposit(
    val clientItemId: String,
    val folder: String,
    val epoch: Int,
    val keyId: String,
    val depositSeal: String,
    val encryptedManifest: String,
    val cipherSize: Long,
    val partCount: Int,
) {
    internal fun isFor(scope: KernelDepositKeyScope): Boolean = keyId == scope.keyId && epoch == scope.vault.epoch

    override fun toString(): String = "KernelSealedDeposit($folder)"
}

/** Sans jeton : l'élément est déjà gardé, il n'y a rien à envoyer. */
public class KernelDepositStarted(public val id: String, public val token: String?) {
    override fun toString(): String = "KernelDepositStarted($id)"
}
