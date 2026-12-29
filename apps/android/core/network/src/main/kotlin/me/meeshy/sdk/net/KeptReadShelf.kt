package me.meeshy.sdk.net

import kotlinx.serialization.json.JsonPrimitive

/**
 * Un corps servi et le validateur qui le désigne : l'un ne sert à rien sans l'autre, ils se rangent ensemble. [pageId] : pour
 * une page de fil, l'identifiant sous lequel elle a été servie.
 */
class KeptBody(val etag: String, val type: String?, val bytes: ByteArray, val pageId: String? = null) {

    /** Le même corps sous l'identifiant de la lecture qui vient de le confirmer. */
    internal fun bytesNamed(served: String?): ByteArray =
        if (served == null || pageId == null) bytes else bytes.decodeToString().replace(named(pageId), named(served)).encodeToByteArray()

    private fun named(id: String): String = "\"feedRequestId\":" + JsonPrimitive(id)
}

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
