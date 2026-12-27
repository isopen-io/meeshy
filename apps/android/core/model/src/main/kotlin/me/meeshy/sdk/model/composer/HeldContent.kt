package me.meeshy.sdk.model.composer

/**
 * Le contenu d'une pièce qui ne se tient qu'EN MÉMOIRE (#24444) : une pièce sortie du Kernel attend dans la zone sans
 * fichier de travail, sans cache d'image et sans état sauvegardé. [wipe] l'efface, vignette comprise (#26549), dès que la
 * pièce s'en va ou que ses octets sont scellés dans la file d'envoi ; des octets qui arrivent après sont effacés aussitôt
 * reçus. La vignette tenue ici est une copie : celle du Kernel, que sa grille dessine encore, n'est pas la nôtre à effacer.
 */
class HeldContent(thumbnail: ByteArray? = null) {
    private var wiped = false
    private var small: ByteArray? = thumbnail?.copyOf()

    /** La pièce a-t-elle une vignette ? Reste vrai une fois effacée : la tuile qui s'en va garde son visage. */
    val hasThumbnail: Boolean = thumbnail != null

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

    /**
     * Prête la vignette à [read], le temps de la dessiner : une copie, effacée dès que [read] rend la main. La pièce peut
     * donc s'effacer pendant ce temps. `null` sans vignette, ou une fois la pièce effacée.
     */
    fun <T> readThumbnail(read: (ByteArray) -> T): T? {
        val lent = lend() ?: return null
        return try {
            read(lent)
        } finally {
            lent.fill(0)
        }
    }

    @Synchronized
    fun wipe() {
        wiped = true
        bytes?.fill(0)
        bytes = null
        small?.fill(0)
        small = null
    }

    @Synchronized
    private fun lend(): ByteArray? = small?.copyOf()

    override fun toString(): String = "HeldContent"
}
