package me.meeshy.sdk.model.scene

/**
 * **L'ordre des formes d'un lien, au double toucher (#26804)** — miroir de `SCENE_LINK_STYLES` et `nextSceneLinkStyle`
 * (`packages/shared/utils/scene-sticker-style.ts`), mêmes vecteurs (`fixtures/scene-sticker`). Changer de forme, c'est changer
 * de GABARIT : l'adresse, la place et l'échelle ne bougent pas.
 */
object SceneLinkStyle {

    const val CARD: String = "link.card"
    const val PILL: String = "link.pill"
    const val BUTTON: String = "link.button"
    const val OUTLINE: String = "link.outline"
    const val DARK: String = "link.dark"
    const val NOTE: String = "link.note"

    val ordered: List<String> = listOf(CARD, PILL, BUTTON, OUTLINE, DARK, NOTE)

    /** La forme suivante ; une forme inconnue revient à la première. */
    fun next(templateId: String): String = ordered[(ordered.indexOf(templateId) + 1) % ordered.size]
}

/**
 * Les attributs de texte qu'une variante de mention fixe ; `null` : l'attribut est absent. Tous les lecteurs savent déjà les
 * peindre : un ancien client montre la variante telle quelle.
 */
data class SceneMentionLook(
    val textStyle: String?,
    val textColor: String?,
    val backgroundHex: String?,
    val frameShape: String?,
    val frameBorderWidth: Double? = null,
    val frameBorderColor: String? = null,
    val textEffect: String? = null,
) {
    /** Ce que l'œil distingue : une absence et sa valeur par défaut se lisent pareil. */
    internal val key: List<Any?>
        get() {
            val border = (frameBorderWidth ?: 0.0).takeIf { it > 0.0 }
            return listOf(
                textStyle.orEmpty(),
                hexKey(textColor),
                hexKey(backgroundHex),
                frameShape ?: "rounded",
                border,
                border?.let { hexKey(frameBorderColor ?: "FFFFFF") },
                textEffect.takeUnless { it == "none" }.orEmpty(),
            )
        }

    private fun hexKey(hex: String?): String = hex.orEmpty().removePrefix("#").uppercase()
}

/**
 * **Les variantes d'une mention, au double toucher (#26805)** — miroir de `SCENE_MENTION_VARIANTS`, mêmes vecteurs. `brand` est
 * l'apparence qu'une mention avait avant les variantes : rien ne change à l'ouverture.
 */
data class SceneMentionVariant(val id: String, val look: SceneMentionLook) {
    companion object {
        val ordered: List<SceneMentionVariant> = listOf(
            SceneMentionVariant("brand", SceneMentionLook("bold", "FFFFFF", "6366F1", "rounded")),
            SceneMentionVariant("light", SceneMentionLook("bold", "4338CA", "FFFFFF", "pill")),
            SceneMentionVariant("dark", SceneMentionLook("bold", "FFFFFF", "111827", "pill")),
            SceneMentionVariant(
                "outline",
                SceneMentionLook("bold", "FFFFFF", null, "pill", frameBorderWidth = 4.0, frameBorderColor = "FFFFFF"),
            ),
            SceneMentionVariant("neon", SceneMentionLook("neon", "FFFFFF", null, "rounded", textEffect = "neonPink")),
            SceneMentionVariant("note", SceneMentionLook("note", "1F2937", "FBBF24", "rectangle")),
        )

        /** La variante que porte [look] ; `null` si l'auteur l'a retouchée à la main. */
        fun of(look: SceneMentionLook): SceneMentionVariant? = ordered.firstOrNull { it.look.key == look.key }

        /** La variante suivante ; une apparence retouchée à la main revient à la première. */
        fun next(look: SceneMentionLook): SceneMentionVariant =
            ordered[(ordered.indexOfFirst { it.look.key == look.key } + 1) % ordered.size]
    }
}
