package me.meeshy.core.kernel

/**
 * La clé d'un élément, tirée à sa naissance, effacée par celui qui le détient. Elle ne se lit que par COPIE, sous le
 * verrou de [release] : la clé vit aussi longtemps que l'opération qui s'en sert. Une clé effacée ne se copie plus.
 */
internal class KernelItemKey {
    private val bytes = KernelCrypto.randomKey()
    private var released = false

    /** Une copie que l'appelant efface ; `null` une fois la clé effacée. */
    @Synchronized
    fun copy(): ByteArray? = if (released) null else bytes.copyOf()

    @Synchronized
    fun release() {
        released = true
        bytes.fill(0)
    }

    val isReleased: Boolean @Synchronized get() = released
}
