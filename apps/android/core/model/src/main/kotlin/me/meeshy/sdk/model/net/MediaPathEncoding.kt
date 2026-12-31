package me.meeshy.sdk.model.net

/**
 * Encode ce qu'une URL ne peut pas porter tel quel dans une clé de stockage, SANS toucher aux barres obliques : ce sont
 * les séparateurs du chemin, pas des caractères à échapper. Le serveur décode ensuite.
 */
public object MediaPathEncoding {
    private const val KEPT = "-._~!$&'()*+,;=:@"

    public fun encode(path: String): String = path.split('/').joinToString("/") { segment ->
        segment.codePoints().toArray().joinToString("") { point ->
            val character = String(Character.toChars(point))
            if (Character.isLetterOrDigit(point) || character in KEPT) character else percent(character)
        }
    }

    private fun percent(character: String): String =
        character.toByteArray(Charsets.UTF_8).joinToString("") { "%%%02X".format(it.toInt() and 0xFF) }
}
