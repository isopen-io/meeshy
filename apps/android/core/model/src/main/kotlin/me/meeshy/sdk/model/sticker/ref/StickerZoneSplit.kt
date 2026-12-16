package me.meeshy.sdk.model.sticker.ref

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * **Les morceaux d'une zone (#23531)** — `StickerZoneSplit` de `sticker-zone-split.ts`, lu par
 * `readStickerZoneSplit` (`sticker-zone-pieces.ts`). Une répartition d'un genre inconnu, dont un morceau sort de la
 * boîte de la zone, ou dont un gabarit nomme autre chose que `{h}`, `{hh}` ou `{mm}`, se RETIRE sans refuser le
 * manifeste : la zone écrit alors sa valeur entière, comme un client qui ignore les morceaux.
 */
data class StickerZoneSplit(
    val by: Kind,
    /** Le séparateur des parts ; `null` pour les autres genres. */
    val separator: String?,
    val pieces: List<StickerZonePiece>,
) {
    enum class Kind(val wire: String) { MOTS("mots"), PARTS("parts"), HEURE("heure") }

    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("by", JsonPrimitive(by.wire))
            separator?.let { put("separator", JsonPrimitive(it)) }
            put("pieces", JsonArray(pieces.map(StickerZonePiece::toJson)))
        },
    )

    companion object {
        const val MIN_PIECES = 2
        const val MAX_PIECES = 3
        const val MAX_SEPARATOR_LENGTH = 3
        const val MAX_TEMPLATE_LENGTH = 24

        /** Un morceau écrit plus grand qu'une zone : les volets d'une horloge portent des chiffres de 150 px. */
        const val MAX_FONT_SIZE = 192
        val TIME_TOKENS: Set<String> = setOf("h", "hh", "mm")

        /** La répartition d'une zone, lue au seuil ; `null` quand elle se retire. Les champs inconnus se taisent. */
        fun read(value: JsonElement?, box: StickerTextBox, minFontSize: Int): StickerZoneSplit? {
            val fields = value as? JsonObject ?: return null
            val kind = Kind.entries.firstOrNull { it.wire == fields.string("by") } ?: return null
            val separator = if (kind == Kind.PARTS) fields.string("separator")?.takeIf(::isSeparator) ?: return null else null
            val entries = fields["pieces"] as? JsonArray ?: return null
            if (entries.size !in MIN_PIECES..MAX_PIECES) return null
            val pieces = entries.map { piece(it, timed = kind == Kind.HEURE) ?: return null }
            val held = pieces.all { it.box.isInside(box) && it.maxFontSize >= minFontSize }
            val templates = kind != Kind.HEURE || pieces.all { isTemplate(it.template.orEmpty()) }
            return if (held && templates) StickerZoneSplit(kind, separator, pieces) else null
        }

        /** Un gabarit d'heure : au moins un jeton, rien que des jetons connus, aucune accolade orpheline. */
        fun isTemplate(template: String): Boolean {
            val tokens = Regex("\\{([a-z]+)\\}").findAll(template).map { it.groupValues[1] }.toList()
            val rest = template.replace(Regex("\\{[a-z]+\\}"), "")
            return tokens.isNotEmpty() && tokens.all(TIME_TOKENS::contains) && rest.none { it == '{' || it == '}' }
        }

        private fun isSeparator(text: String): Boolean =
            text.length in 1..MAX_SEPARATOR_LENGTH && !text.all { StickerTextLaw.contains(StickerPackRevisionLimits.TEXT_WHITESPACE, it.code) }

        private fun piece(value: JsonElement, timed: Boolean): StickerZonePiece? {
            val fields = value as? JsonObject ?: return null
            val box = box(fields["box"]) ?: return null
            val maxFontSize = fields["maxFontSize"].integer(StickerPackRevisionLimits.MIN_FONT_SIZE..MAX_FONT_SIZE) ?: return null
            if (!timed) return StickerZonePiece(box, maxFontSize, template = null)
            val template = fields.string("template")?.takeIf { it.length in 1..MAX_TEMPLATE_LENGTH } ?: return null
            return StickerZonePiece(box, maxFontSize, template)
        }

        internal fun box(value: JsonElement?): StickerTextBox? {
            val fields = value as? JsonObject ?: return null
            val canvas = StickerPackRevisionLimits.CANVAS
            val edges = StickerPackRevisionLimits.MIN_ZONE_EDGE..canvas
            return StickerTextBox(
                x = fields["x"].integer(0..canvas) ?: return null,
                y = fields["y"].integer(0..canvas) ?: return null,
                width = fields["width"].integer(edges) ?: return null,
                height = fields["height"].integer(edges) ?: return null,
            )
        }

        private fun StickerTextBox.isInside(zone: StickerTextBox): Boolean =
            x >= zone.x && y >= zone.y && x + width <= zone.x + zone.width && y + height <= zone.y + zone.height
    }
}

/** Un morceau : sa boîte sur la toile de 512, dans celle de la zone, sa plus grande taille, et son gabarit d'heure. */
data class StickerZonePiece(val box: StickerTextBox, val maxFontSize: Int, val template: String?) {
    fun toJson(): JsonObject = JsonObject(
        buildMap {
            put("box", box.toJson())
            put("maxFontSize", JsonPrimitive(maxFontSize))
            template?.let { put("template", JsonPrimitive(it)) }
        },
    )
}
