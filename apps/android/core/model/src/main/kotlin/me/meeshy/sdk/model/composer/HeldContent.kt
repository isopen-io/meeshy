package me.meeshy.sdk.model.composer

/**
 * Le contenu d'une pièce qui ne se tient qu'EN MÉMOIRE (#24444) : une pièce sortie du Kernel attend dans la zone sans
 * fichier de travail, sans cache d'image et sans état sauvegardé. [wipe] l'efface dès que la pièce s'en va ou que ses
 * octets sont scellés dans la file d'envoi ; des octets qui arrivent après sont effacés aussitôt reçus.
 */
class HeldContent(val thumbnail: ByteArray? = null) {
    private var wiped = false

    /** Les octets en clair ; `null` tant qu'ils n'ont pas fini d'arriver, et une fois effacés. */
    @get:Synchronized
    var bytes: ByteArray? = null
        private set

    /** Prend [content], qui appartient désormais à cette pièce ; `false` si elle est déjà partie. */
    @Synchronized
    fun fill(content: ByteArray): Boolean {
        if (wiped || bytes != null) {
            content.fill(0)
            return false
        }
        bytes = content
        return true
    }

    @Synchronized
    fun wipe() {
        wiped = true
        bytes?.fill(0)
        bytes = null
    }

    override fun toString(): String = "HeldContent"
}
