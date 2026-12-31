package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.deposit.KernelDepositKey
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.service.KernelCategory

/**
 * Les clés du coffre, EN MÉMOIRE seulement. Chaque lecture rend une COPIE, que l'appelant efface quand il a fini :
 * une sortie efface les originaux sur-le-champ sans jamais altérer une opération en vol — une DEK enveloppée sous
 * une clé remise à zéro partirait sinon vers la passerelle sous une clé que tout le monde connaît.
 */
internal class KernelKeyRing {
    private var masterKey: ByteArray? = null
    private val categoryKeys = mutableMapOf<KernelCategory, ByteArray>()
    private var keptKey: ByteArray? = null
    /** Les genres gardés à part (#26896), ouverts par leur code. Aucun ajout n'y va : ils n'ont pas de clé de dépôt. */
    private val separateKeys = mutableMapOf<KernelSeparateFolder, ByteArray>()
    /** Les clés privées de dépôt (#25158) : TOUJOURS un sous-ensemble des dossiers dont la clé est là, et la même durée de vie. */
    private val depositKeys = mutableMapOf<String, KernelDepositKey>()
    private var token: String? = null
    private var expiresAt: Long? = null

    /** Avance à chaque sortie : une opération encore en vol n'adopte ni ne publie rien. */
    @Volatile
    var epoch: Int = 0
        private set

    /**
     * Adopte la session et ses clés SI aucune sortie n'a eu lieu depuis [at] — vérifié sous le même verrou que
     * [forget] : une ouverture dont le déchiffrement a été doublé par une sortie n'installe rien (audit #23850).
     */
    @Synchronized
    fun adopt(
        at: Int,
        token: String,
        expiresAt: Long?,
        masterKey: ByteArray,
        categoryKeys: Map<KernelCategory, ByteArray>,
        keptKey: ByteArray? = null,
        deposits: Collection<KernelDepositKey> = emptyList(),
    ): KernelAdoption {
        if (epoch != at) return KernelAdoption.Refused
        val previous = this.token.takeIf { it != token }
        wipe()
        this.masterKey = masterKey.copyOf()
        categoryKeys.forEach { (category, key) -> this.categoryKeys[category] = key.copyOf() }
        this.keptKey = keptKey?.copyOf()
        this.token = token
        this.expiresAt = expiresAt
        deposits.forEach { addDeposit(at, it) }
        return KernelAdoption.Adopted(previous)
    }

    /**
     * Ajoute la clé d'un dossier SI aucune sortie n'a eu lieu depuis [at] et que la clé maîtresse est encore là : une
     * ouverture en vol pendant [narrow] ne rend pas une clé que l'on vient de retirer. [expiresAt] : la session prolongée, si une
     * ouverture vient de l'accorder.
     */
    @Synchronized
    fun addCategory(at: Int, category: KernelCategory, key: ByteArray, expiresAt: Long?, deposits: Collection<KernelDepositKey> = emptyList()): Boolean {
        if (epoch != at || token == null || masterKey == null) return false
        categoryKeys.put(category, key.copyOf())?.fill(0)
        expiresAt?.let { this.expiresAt = it }
        deposits.forEach { addDeposit(at, it) }
        return true
    }

    /** Ajoute la clé de dépôt d'un dossier SI aucune sortie n'a eu lieu depuis [at] et que la clé du dossier est encore là. */
    @Synchronized
    fun addDeposit(at: Int, key: KernelDepositKey): Boolean {
        val folder = key.scope.folder
        if (epoch != at || folder !in openFolders()) return false
        depositKeys.put(folder, key.copy())?.erase()
        return true
    }

    /**
     * Ajoute la clé des éléments gardés SI aucune sortie n'a eu lieu depuis [at] et que la clé maîtresse est encore là :
     * une pose en vol pendant [narrow] ne rend pas une clé que l'on vient de retirer.
     */
    @Synchronized
    fun addKept(at: Int, key: ByteArray): Boolean {
        if (epoch != at || token == null || masterKey == null) return false
        keptKey?.fill(0)
        keptKey = key.copyOf()
        return true
    }

    /** La clé d'un genre à part, SI aucune sortie n'a eu lieu depuis [at] et que la clé maîtresse est encore là. [expiresAt] : la session prolongée, si une ouverture vient de l'accorder. */
    @Synchronized
    fun addSeparate(at: Int, folder: KernelSeparateFolder, key: ByteArray, expiresAt: Long? = null): Boolean {
        if (epoch != at || token == null || masterKey == null) return false
        separateKeys.put(folder, key.copyOf())?.fill(0)
        expiresAt?.let { this.expiresAt = it }
        return true
    }

    @Synchronized
    fun closeSeparate(folder: KernelSeparateFolder) {
        separateKeys.remove(folder)?.fill(0)
    }

    @Synchronized fun separateKey(folder: KernelSeparateFolder): ByteArray? = separateKeys[folder]?.copyOf()

    /** Efface tout ; rend le jeton de la session qu'il faut révoquer. */
    @Synchronized
    fun forget(): String? {
        epoch += 1
        val previous = token
        wipe()
        token = null
        expiresAt = null
        return previous
    }

    @Synchronized
    fun closeCategories(categories: Set<KernelCategory>) {
        categories.forEach { categoryKeys.remove(it)?.fill(0) }
        dropOrphanDeposits()
    }

    /** Moindre privilège : la clé maîtresse et les autres dossiers s'effacent, la session reste. */
    @Synchronized
    fun narrow(to: Set<KernelCategory>, keepsKept: Boolean = false) {
        if (!keepsKept) forgetKept()
        masterKey?.fill(0)
        masterKey = null
        forgetSeparate()
        (categoryKeys.keys - to).forEach { categoryKeys.remove(it)?.fill(0) }
        dropOrphanDeposits()
    }

    @Synchronized
    fun session(now: Long): String? {
        val until = expiresAt ?: return null
        return token.takeIf { until > now }
    }

    @Synchronized fun hasSessionOrKeys(): Boolean = token != null || masterKey != null

    @Synchronized fun isReadable(category: KernelCategory): Boolean = category in categoryKeys

    @Synchronized fun openedCategories(): Set<KernelCategory> = categoryKeys.keys.toSet()

    @Synchronized fun isOpen(): Boolean = masterKey != null && token != null

    @Synchronized fun categoryKey(category: KernelCategory): ByteArray? = categoryKeys[category]?.copyOf()

    @Synchronized fun keptKey(): ByteArray? = keptKey?.copyOf()

    @Synchronized fun folderKey(folder: String): ByteArray? =
        if (folder == KernelKept.FOLDER) keptKey() else categoryKeys.entries.firstOrNull { it.key.name == folder }?.value?.copyOf()

    /** Les dossiers dont la clé est en mémoire, messages gardés compris. */
    @Synchronized fun openFolders(): Set<String> =
        categoryKeys.keys.mapTo(HashSet()) { it.name }.also { if (keptKey != null) it += KernelKept.FOLDER }

    @Synchronized fun depositKey(folder: String): KernelDepositKey? = depositKeys[folder]?.copy()

    @Synchronized fun depositFolders(): Set<String> = depositKeys.keys.toSet()

    @Synchronized fun hasMasterKey(): Boolean = masterKey != null

    @Synchronized fun masterKey(): ByteArray? = masterKey?.copyOf()

    @Synchronized fun touch(expiresAt: Long?) { this.expiresAt = expiresAt }

    private fun wipe() {
        masterKey?.fill(0)
        masterKey = null
        categoryKeys.values.forEach { it.fill(0) }
        categoryKeys.clear()
        forgetSeparate()
        forgetKept()
        dropOrphanDeposits()
    }

    private fun dropOrphanDeposits() {
        (depositKeys.keys - openFolders()).forEach { depositKeys.remove(it)?.erase() }
    }

    private fun forgetSeparate() {
        separateKeys.values.forEach { it.fill(0) }
        separateKeys.clear()
    }

    private fun forgetKept() {
        keptKey?.fill(0)
        keptKey = null
    }
}

/** L'issue d'une adoption : refusée (une sortie a eu lieu), ou faite, avec le jeton précédent à révoquer. */
internal sealed interface KernelAdoption {
    data object Refused : KernelAdoption
    data class Adopted(val previous: String?) : KernelAdoption
}

/** Utilise une copie de clé, puis l'efface, quoi qu'il arrive. */
internal inline fun <T> ByteArray.use(block: (ByteArray) -> T): T = try {
    block(this)
} finally {
    fill(0)
}
