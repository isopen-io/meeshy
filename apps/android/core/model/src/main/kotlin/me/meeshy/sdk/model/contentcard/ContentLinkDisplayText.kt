package me.meeshy.sdk.model.contentcard

/**
 * **La carte remplace le lien** (#21338, parapluie #21305 ; miroir de `ContentLinkDisplayText.swift`) : quand un texte
 * porte l'adresse d'un contenu Meeshy que l'écran rend en CARTE, l'adresse quitte le texte AFFICHÉ — avec la phrase
 * « 🔗 Réel de X : » que le partage compose devant elle, dans n'importe quelle langue. Le texte qui l'entoure reste.
 *
 * Règle d'affichage seulement : le contenu stocké n'est jamais réécrit, donc un client qui ne rend pas la carte garde
 * son lien.
 */
object ContentLinkDisplayText {
    private const val SHARE_GLYPH = "🔗"

    fun hiding(url: String, text: String): String {
        val link = url.trim()
        if (link.isEmpty() || !text.contains(link)) return text
        return text.split('\n')
            .mapNotNull { line -> if (line.contains(link)) lineWithout(link, line) else line }
            .joinToString("\n")
            .trim()
    }

    /** La ligne sans l'adresse ; `null` quand il n'en reste rien qu'on lise — du blanc, ou la phrase qui l'annonçait. */
    private fun lineWithout(link: String, line: String): String? {
        val remainder = line.split(link).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ")
        return remainder.takeUnless { it.isEmpty() || isSharePhrase(it) }
    }

    /** « 🔗 Reel by X: », « 🔗 Réel de X : », « 🔗 مقطع X: » — le glyphe en tête, les deux-points en fin. */
    private fun isSharePhrase(remainder: String): Boolean =
        remainder.startsWith(SHARE_GLYPH) && (remainder.endsWith(":") || remainder.endsWith("："))
}
