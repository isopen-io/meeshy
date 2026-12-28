package me.meeshy.core.kernel.service

import kotlinx.serialization.Serializable

/**
 * Les appels du dossier `KEPT`, à part de [KernelServiceProviding] : ses parts, sa validation et sa suppression passent
 * par les routes communes. La passerelle ne voit qu'un manifeste et un contenu scellés, jamais que c'est un message.
 */
public interface KernelKeptServiceProviding {
    /** Pose la clé du dossier s'il n'en a pas. Rend la clé EN PLACE, qui peut être celle d'un autre appareil. */
    public suspend fun ensureKeptFolder(wrappedKey: String, session: String): String
    public suspend fun createKeptItem(item: KernelKeptDeposit, session: String): KernelKeptCreated
    public suspend fun keptItems(cursor: String?, session: String): KernelKeptPage
    public suspend fun keptItem(itemId: String, session: String): KernelKeptRow
}

public data class KernelKeptDeposit(
    val clientItemId: String,
    val encryptedManifest: String,
    val wrappedDek: String,
    val cipherSize: Long,
    val partCount: Int,
)

/** [wrappedDek] : l'enveloppe que la passerelle TIENT, celle du premier essai si ce dépôt en est un nouveau. */
public data class KernelKeptCreated(val id: String, val isCommitted: Boolean, val wrappedDek: String)

public data class KernelKeptPage(val items: List<KernelKeptRow>, val nextCursor: String?)

@Serializable
public data class KernelKeptRow(
    val id: String,
    override val clientItemId: String,
    val partCount: Int,
    val encryptedManifest: String,
    override val wrappedDek: String = "",
    val createdAt: String,
    val origin: String? = null,
    override val depositSeal: String? = null,
    override val depositKeyId: String? = null,
    val unreadable: Boolean = false,
) : KernelSealedRow {
    override val isDeposit: Boolean get() = origin == DEPOSIT_ORIGIN

    override fun toString(): String = "KernelKeptRow($id)"
}
