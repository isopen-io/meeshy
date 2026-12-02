package me.meeshy.sdk.model.contentcard

/**
 * **La graine du visuel Imager d'une publication sans média** (#21166, #21165) — miroir Kotlin de `publicationVisualSeed`
 * (`packages/shared/utils/publication-visual-seed.ts`) et de `PublicationVisualSeed` (MeeshySDK), loi de la planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 5. Aléatoire mais STABLE : tirée de l'identifiant
 * seul, ni une modification ni une traduction du texte ne la change.
 *
 * `h` = FNV-1a 32 bits NON SIGNÉ sur les unités de code UTF-16 de l'identifiant ; palette `h mod 14`, typographie
 * `(h ushr 4) mod 8`, inclinaison `(h ushr 8) mod 3`, alignement `(h ushr 11) mod 2`, motif `(h ushr 13) mod 5`. Aucun
 * format : la hauteur de la bulle ne dépend pas de l'identifiant. Rejoue `publication-visual-seed.vectors.json`.
 */
data class PublicationVisualSeed(
    val palette: PublicationVisualPalette,
    val paletteIndex: Int,
    val typeface: PublicationVisualTypeface,
    val tilt: PublicationVisualTilt,
    val alignment: PublicationVisualAlignment,
    val motif: PublicationVisualMotif,
) {
    companion object {
        private const val OFFSET_BASIS: UInt = 0x811C9DC5u
        private const val PRIME: UInt = 0x01000193u

        /** FNV-1a 32 bits sur les unités de code UTF-16 — celles que lit `charCodeAt` côté TS. */
        fun fnv1a32(value: String): UInt = value.fold(OFFSET_BASIS) { acc, unit -> (acc xor unit.code.toUInt()) * PRIME }

        fun of(publicationId: String): PublicationVisualSeed {
            val h = fnv1a32(publicationId)
            val paletteIndex = (h % PublicationVisualPalette.entries.size.toUInt()).toInt()
            return PublicationVisualSeed(
                palette = PublicationVisualPalette.entries[paletteIndex],
                paletteIndex = paletteIndex,
                typeface = pick(PublicationVisualTypeface.entries, h shr 4),
                tilt = pick(PublicationVisualTilt.entries, h shr 8),
                alignment = pick(PublicationVisualAlignment.entries, h shr 11),
                motif = pick(PublicationVisualMotif.entries, h shr 13),
            )
        }

        private fun <T> pick(catalog: List<T>, slice: UInt): T = catalog[(slice % catalog.size.toUInt()).toInt()]
    }
}

/** Les palettes de l'Imager, dans l'ordre de `CARD_PALETTES` (web) et `MessageCardPaletteID` (iOS). */
enum class PublicationVisualPalette(val wire: String) {
    AURORE("aurore"), MINUIT("minuit"), LAGON("lagon"), BRAISE("braise"), FORET("foret"), VELOURS("velours"),
    ARDOISE("ardoise"), EDITORIAL("editorial"), MANUSCRIT("manuscrit"), NEIGE("neige"), PECHE("peche"),
    MENTHE("menthe"), CITRON("citron"), LAVANDE("lavande"),
}

/** Les typographies de l'Imager, dans l'ordre de `CARD_TYPEFACES` (web) et `MessageCardTypefaceID` (iOS). */
enum class PublicationVisualTypeface(val wire: String) {
    ROND("rond"), DIDONE("didone"), PLUME("plume"), AFFICHE("affiche"), FUTUR("futur"), MACHINE("machine"),
    MARQUEUR("marqueur"), SYSTEME("systeme"),
}

/** L'inclinaison du bloc de texte : droite, −3°, +3° (sens horaire positif). */
enum class PublicationVisualTilt(val wire: String, val degrees: Double) {
    NONE("none", 0.0), LEFT("left", -3.0), RIGHT("right", 3.0),
}

/** Le bloc de texte posé à gauche ou centré. */
enum class PublicationVisualAlignment(val wire: String) {
    START("start"), CENTER("center"),
}

/** Le décor : aucun, un filet d'accent, de grands guillemets, un panneau translucide, un cadre d'accent. */
enum class PublicationVisualMotif(val wire: String) {
    SILENCE("silence"), FILET("filet"), GUILLEMETS("guillemets"), PANNEAU("panneau"), CADRE("cadre"),
}
