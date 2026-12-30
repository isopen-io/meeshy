package me.meeshy.sdk.model.mediacache

import java.net.URLDecoder
import me.meeshy.sdk.model.net.MediaPathEncoding

/**
 * L'adresse d'un fichier servi à SON lecteur : `…/attachments/signed/<pièce>.<lecteur>.<échéance>.<mac>/<clé>`. Le jeton
 * change chaque heure et vaut quelques heures ; la clé de stockage, elle, désigne toujours le même fichier.
 */
public class SignedMediaAddress private constructor(
    private val origin: String,
    private val pieceId: String,
    private val storageKey: String,
    private val suffix: String,
) {
    /** L'adresse que ce fichier aurait sans signature : son identité dans les caches (`MediaCacheIdentity`, iOS). */
    public val stable: String get() = origin + FILE_ROUTE + MediaPathEncoding.encode(storageKey) + suffix

    /** La fiche de la pièce : elle dit si le fichier existe encore, et où il se lit maintenant. */
    public val sheetUrl: String get() = "$origin/attachments/$pieceId/metadata"

    /** L'adresse de CE fichier dans [sheet], ou `null` s'il n'y est plus. Le chemin seul en vient, jamais l'hôte. */
    public fun servedIn(sheet: String): String? =
        SERVED.findAll(sheet).firstOrNull { decoded(it.groupValues[1]) == storageKey }?.let { origin + it.value + suffix }

    public companion object {
        private const val SIGNED_ROUTE = "/attachments/signed/"
        private const val FILE_ROUTE = "/attachments/file/"
        private const val TOKEN_PARTS = 4
        private val SERVED = Regex("""/attachments/(?:signed/[^/"?#]+|file)/([^"?#]+)""")

        /** `null` : l'adresse n'est pas signée. */
        public fun parse(address: String): SignedMediaAddress? {
            val route = address.indexOf(SIGNED_ROUTE).takeIf { it >= 0 } ?: return null
            val tail = address.substring(route + SIGNED_ROUTE.length)
            val token = tail.substringBefore('/', "").split('.')
            if (token.size != TOKEN_PARTS || token.any(String::isEmpty)) return null
            val served = tail.substringAfter('/')
            val encodedKey = served.takeWhile { it != '?' && it != '#' }
            val key = decoded(encodedKey)?.takeIf(String::isNotEmpty) ?: return null
            return SignedMediaAddress(address.substring(0, route), token.first(), key, served.substring(encodedKey.length))
        }

        private fun decoded(encoded: String): String? =
            runCatching { URLDecoder.decode(encoded.replace("+", "%2B"), "UTF-8") }.getOrNull()
    }
}
