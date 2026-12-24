package me.meeshy.core.kernel.service

import kotlinx.serialization.Serializable

/**
 * Les appels de l'ajout sans code (#25158, § 6.4) que l'OUVERTURE demande, à part de [KernelServiceProviding] : poser la
 * paire d'un dossier, changer le réglage, convertir et retirer. Tous sous la session du Kernel.
 */
public interface KernelDepositServiceProviding {
    /** Première écriture gagne : rend la paire que la BASE porte, celle d'un autre appareil peut-être. */
    public suspend fun postDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String): KernelDepositPair
    public suspend fun putDepositSetting(requiresCode: Boolean, settingSeal: String, version: Int, session: String, origin: String): KernelDepositSettingReply
    /** Strictement après [after], cent au plus. Une page vide : plus rien pour cette session. */
    public suspend fun unconvertedDeposits(after: String?, session: String): List<KernelUnconvertedDeposit>
    /** [unreadable] : ce qui ne s'est pas ouvert ici, à marquer. */
    public suspend fun convertDeposits(items: List<KernelDepositConversion>, unreadable: List<String>, session: String)
    /** Ne retire que des dépôts marqués illisibles ; rend ceux qui l'ont été. */
    public suspend fun discardDeposits(ids: List<String>, session: String): List<String>

    public companion object {
        public const val BATCH: Int = 100
    }
}

/** `deposit` de l'état : des empreintes, jamais une clé. Absent : une passerelle plus ancienne. */
@Serializable
public data class KernelDepositStatus(
    val available: Boolean = false,
    val requiresCode: Boolean = false,
    val settingVersion: Int = 0,
    val unconverted: Int = 0,
    val folders: List<Folder> = emptyList(),
) {
    @Serializable
    public data class Folder(val folder: String, val keyId: String)
}

@Serializable
public data class KernelDepositPair(val folder: String, val keyId: String, val publicKey: String, val sealedPrivateKey: String) {
    override fun toString(): String = "KernelDepositPair($folder)"
}

/** `deposit` d'un accord : l'UNIQUE source du coffre et de l'époque de ce qui s'associe pendant une ouverture. */
@Serializable
public data class KernelDepositGrant(
    val vaultId: String,
    val epoch: Int,
    val requiresCode: Boolean = false,
    val settingSeal: String? = null,
    val settingVersion: Int = 0,
    val keys: List<KernelDepositPair> = emptyList(),
)

@Serializable
public data class KernelDepositSettingReply(val requiresCode: Boolean, val settingSeal: String? = null, val settingVersion: Int = 0)

@Serializable
public data class KernelUnconvertedDeposit(
    val id: String,
    val folder: String,
    override val clientItemId: String,
    override val depositSeal: String,
    override val depositKeyId: String,
    val unreadable: Boolean = false,
) : KernelSealedRow {
    override val isDeposit: Boolean get() = true
    override val wrappedDek: String get() = ""

    override fun toString(): String = "KernelUnconvertedDeposit($id)"
}

@Serializable
public data class KernelDepositConversion(val id: String, val wrappedDek: String)

/** Ce qui enveloppe la clé d'un élément servi : la clé du dossier, ou le sceau d'un ajout sans code pas encore converti. */
public interface KernelSealedRow {
    public val clientItemId: String
    public val wrappedDek: String
    /** Ajouté sans code. L'enveloppe le prouve : le dire faux rend l'élément illisible. */
    public val isDeposit: Boolean
    public val depositSeal: String?
    public val depositKeyId: String?
}

internal const val DEPOSIT_ORIGIN = "deposit"
