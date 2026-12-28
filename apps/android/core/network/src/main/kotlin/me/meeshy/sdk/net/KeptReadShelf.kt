package me.meeshy.sdk.net

/** Un corps servi et le validateur qui le désigne : l'un ne sert à rien sans l'autre, ils se rangent ensemble. */
class KeptBody(val etag: String, val type: String?, val bytes: ByteArray)

/**
 * Ce que [KeptReadInterceptor] retrouve après un redémarrage (#26655) : les corps gardés, par compte, sous une forme qui ne se
 * lit pas sur le disque. Le corps rangé ne se sert jamais de lui-même : la passerelle le confirme d'abord (304).
 */
interface KeptReadShelf {

    /** Le rayon du compte connecté au moment où la requête PART ; `null` : rien ne se garde (visiteur, aucun compte). */
    fun reader(): Reader?

    interface Reader {
        /** Le corps gardé sous [key] ; un corps illisible est retiré et rend `null`. */
        fun load(key: String): KeptBody?

        /** Range [body] sans faire attendre l'appel ; sans effet si le compte s'est fermé entre-temps. */
        fun save(key: String, body: KeptBody)

        /** Oublie [key] : la publication n'est plus servie, ou ne doit plus se garder. */
        fun drop(key: String)
    }

    companion object {
        val NONE: KeptReadShelf = object : KeptReadShelf {
            override fun reader(): Reader? = null
        }
    }
}
