package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.service.KernelCategory

/**
 * Les clés du coffre, EN MÉMOIRE seulement. Chaque lecture rend une COPIE, que l'appelant efface quand il a fini :
 * une sortie efface les originaux sur-le-champ sans jamais altérer une opération en vol — une DEK enveloppée sous
 * une clé remise à zéro partirait sinon vers la passerelle sous une clé que tout le monde connaît.
 */
internal class KernelKeyRing {
    private var masterKey: ByteArray? = null
    private val categoryKeys = mutableMapOf<KernelCategory, ByteArray>()
    private var token: String? = null
    private var expiresAt: Long? = null

    /** Avance à chaque sortie : une opération encore en vol n'adopte ni ne publie rien. */
    @Volatile
    var epoch: Int = 0
        private set

    @Synchronized
    fun adopt(token: String, expiresAt: Long?, masterKey: ByteArray, categoryKeys: Map<KernelCategory, ByteArray>): String? {
        val previous = this.token.takeIf { it != token }
        wipe()
        this.masterKey = masterKey.copyOf()
        categoryKeys.forEach { (category, key) -> this.categoryKeys[category] = key.copyOf() }
        this.token = token
        this.expiresAt = expiresAt
        return previous
    }

    @Synchronized
    fun addCategory(category: KernelCategory, key: ByteArray, expiresAt: Long?) {
        categoryKeys.put(category, key.copyOf())?.fill(0)
        this.expiresAt = expiresAt
    }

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
    }

    /** Moindre privilège : la clé maîtresse et les autres dossiers s'effacent, la session reste. */
    @Synchronized
    fun narrow(to: Set<KernelCategory>) {
        masterKey?.fill(0)
        masterKey = null
        (categoryKeys.keys - to).forEach { categoryKeys.remove(it)?.fill(0) }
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

    @Synchronized fun masterKey(): ByteArray? = masterKey?.copyOf()

    @Synchronized fun touch(expiresAt: Long?) { this.expiresAt = expiresAt }

    private fun wipe() {
        masterKey?.fill(0)
        masterKey = null
        categoryKeys.values.forEach { it.fill(0) }
        categoryKeys.clear()
    }
}

/** Utilise une copie de clé, puis l'efface, quoi qu'il arrive. */
internal inline fun <T> ByteArray.use(block: (ByteArray) -> T): T = try {
    block(this)
} finally {
    fill(0)
}
