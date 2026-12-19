package me.meeshy.sdk.model.sticker.ref

/** Une boîte sur la toile de 512 pixels d'un sticker. */
data class StickerTextBox(val x: Int, val y: Int, val width: Int, val height: Int)

enum class StickerTextWeight(val wire: String, val factor: Double) {
    REGULAR("regular", 1.0),
    BOLD("bold", 1.06),
    BLACK("black", 1.1);

    companion object {
        fun of(wire: String): StickerTextWeight? = entries.firstOrNull { it.wire == wire }
    }
}

enum class StickerTextAlign(val wire: String) {
    START("start"),
    CENTER("center"),
    END("end");

    companion object {
        fun of(wire: String): StickerTextAlign? = entries.firstOrNull { it.wire == wire }
    }
}

enum class StickerTextDirection(val wire: String) {
    LTR("ltr"),
    RTL("rtl");

    companion object {
        fun of(wire: String): StickerTextDirection? = entries.firstOrNull { it.wire == wire }
    }
}

/** Ce que la mise en page lit d'une zone : sa boîte, ses lignes, ses tailles, son poids et sa police (#23530). */
interface StickerTextFrame {
    val box: StickerTextBox
    val maxLines: Int
    val minFontSize: Int
    val maxFontSize: Int
    val weight: StickerTextWeight

    /** La police de la zone, un identifiant de [StickerZoneFonts.TABLE] : inconnue, elle vaut absente. */
    val font: String? get() = null
}

/** Ce que la lecture d'une référence lit d'une zone : sa clé, et la longueur qu'elle admet en unités UTF-16. */
interface StickerSlotLength {
    val slot: String
    val maxLength: Int
}

/** Une zone d'item, et le texte qu'elle montre quand l'expéditeur ne la remplit pas. */
interface StickerTextItemZone : StickerSlotLength, StickerTextFrame {
    val defaultText: String
}

/**
 * **La mise en page d'une zone de texte (#23141, #23225)** — `layoutStickerText` et `fitStickerText` de
 * `packages/shared/types/sticker-pack.ts`, que le web et le SDK iOS rejouent sur les mêmes vecteurs
 * (`fixtures/sticker-text-layout/`, dont le README écrit la définition). Les lignes restent dans l'ordre logique ; le
 * rendu les pose dans le sens du texte ENTIER.
 */
data class StickerTextLayout(
    val fontSize: Int,
    val lines: List<String>,
    /** Vrai quand le texte a dû être raccourci pour tenir. */
    val truncated: Boolean,
    val direction: StickerTextDirection,
) {
    companion object {
        /**
         * La plus GRANDE taille à laquelle le texte tient dans la zone, en mots entiers s'il le peut ; jamais coupé dans
         * une grappe. `null` : il ne tient pas même à la taille minimale.
         */
        fun fit(text: String, zone: StickerTextFrame): StickerTextLayout? {
            val placed = StickerTextPlacement(zone).place(text.codePoints().toArray().toList()) ?: return null
            return StickerTextLayout(placed.fontSize, placed.lines, false, StickerTextMetrics.direction(text))
        }

        /**
         * La mise en page que le RENDU applique : celle de [fit], et si le texte ne tient pas, le plus long début qui
         * tienne, grappe par grappe, suivi de « … », à la plus grande taille où il tient. Elle garde le sens du texte entier.
         */
        fun layout(text: String, zone: StickerTextFrame): StickerTextLayout {
            val direction = StickerTextMetrics.direction(text)
            val placement = StickerTextPlacement(zone)
            val points = text.codePoints().toArray().toList()
            placement.place(points)?.let { return StickerTextLayout(it.fontSize, it.lines, false, direction) }
            val glyphs = StickerTextPlacement.trimmed(points)
            val ellipsis = StickerTextMetrics.ELLIPSIS.codePoints().toArray().toList()
            for (end in StickerTextMetrics.clusterStarts(glyphs).drop(1).reversed()) {
                val head = StickerTextPlacement.trimmedEnd(glyphs.subList(0, end))
                placement.place(head + ellipsis)?.let { return StickerTextLayout(it.fontSize, it.lines, true, direction) }
            }
            return StickerTextLayout(zone.minFontSize, emptyList(), true, direction)
        }
    }
}
