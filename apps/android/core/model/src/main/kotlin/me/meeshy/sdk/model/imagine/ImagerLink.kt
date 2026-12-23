package me.meeshy.sdk.model.imagine

/**
 * Comment un lien se peint : laissé dans le texte, ou à part. Un contenu Meeshy public s'offre d'abord en [CONTENT], la carte
 * qu'il a dans une conversation ; la bannière et le fond demandent une image d'aperçu.
 */
enum class CardLinkForm(val id: String) {
    CONTENT("content"),
    TEXT("text"),
    CHIP("chip"),
    CARD("card"),
    BANNER("banner"),
    BACKDROP("backdrop"),
    ;

    /** La forme qui se peint : celle voulue, sinon la carte. */
    fun painted(hasImage: Boolean, backdropTaken: Boolean, isContent: Boolean = false): CardLinkForm =
        if (this in offered(hasImage, backdropTaken, isContent)) this else CARD

    companion object {
        val DEFAULT: CardLinkForm = CONTENT

        fun of(id: String?): CardLinkForm? = entries.firstOrNull { it.id == id }

        fun offered(hasImage: Boolean, backdropTaken: Boolean, isContent: Boolean = false): List<CardLinkForm> = entries.filter { form ->
            when (form) {
                CONTENT -> isContent
                TEXT, CHIP, CARD -> true
                BANNER -> hasImage
                BACKDROP -> hasImage && !backdropTaken
            }
        }
    }
}

/** De quel côté du texte le lien se pose. */
enum class CardLinkPlace(val id: String) {
    ABOVE("above"),
    BELOW("below"),
    ;

    companion object {
        val DEFAULT: CardLinkPlace = BELOW

        fun of(id: String?): CardLinkPlace? = entries.firstOrNull { it.id == id }
    }
}

/** Ce que la pastille, la carte et la bannière écrivent. */
data class ImagerLinkFace(val title: String, val detail: String?, val host: String, val monogram: String) {
    /** L'hôte ne se répète pas sous un titre qui est déjà lui. */
    val writtenHost: String? get() = host.takeIf { it != title }
}

/**
 * **Un lien s'image** (#25964) : la première ADRESSE d'un texte, jamais la liaison (`CardLinkId`). Peinte à part, elle
 * quitte le texte : la même adresse ne s'affiche pas deux fois. Loi pure à trois miroirs, vecteurs
 * `packages/shared/fixtures/imager/link.vectors.json`.
 */
data class ImagerLink(
    val url: String,
    /** L'hôte, en minuscules, sans « www. » ; son port s'il en a un. */
    val host: String,
    /** L'hôte et le chemin, sans requête ni ancre : ce qui se lit. */
    val address: String,
    /** Le texte une fois le lien retiré. */
    val words: String,
) {
    /** Le titre de l'aperçu, sinon l'hôte et l'adresse ; jamais deux fois la même chaîne. */
    fun face(previewTitle: String?, previewDescription: String?): ImagerLinkFace {
        val title = previewTitle?.trim()?.ifEmpty { null }
        val summary = previewDescription?.trim()?.ifEmpty { null }
        return ImagerLinkFace(
            title = title ?: host,
            detail = summary ?: address.takeIf { title == null && address != host },
            host = host,
            monogram = host.take(1).uppercase(),
        )
    }

    companion object {
        private val CANDIDATE = Regex("(?:https?://|www\\.)[^\\s<>\"«»]+", RegexOption.IGNORE_CASE)
        private val PARTS = Regex("^https?://([^/?#]+)([^?#]*)", RegexOption.IGNORE_CASE)
        private val LABEL = Regex("\\[([^\\]\\n]+)\\]\\($")
        private const val TRAILING = ".,;:!?…'’*_~"
        private const val JOINED = ",.;:!?…"
        private val CLOSING = mapOf(')' to '(', ']' to '[', '}' to '{')

        fun of(text: String): ImagerLink? {
            val match = CANDIDATE.find(text) ?: return null
            val raw = trimmed(match.value)
            val url = if (raw.startsWith("www.", ignoreCase = true)) "https://$raw" else raw
            val parts = PARTS.find(url) ?: return null
            val authority = parts.groupValues[1].substringAfterLast('@').ifEmpty { return null }
            val host = authority.lowercase().removePrefix("www.")
            val start = match.range.first
            return ImagerLink(
                url = url,
                host = host,
                address = host + parts.groupValues[2].trimEnd('/'),
                words = wordsAround(text.substring(0, start), text.substring(start + raw.length)),
            )
        }

        /** Le texte que la carte peint ; `null` : aucun. */
        fun paintedText(text: String, form: CardLinkForm, textHidden: Boolean, linkHidden: Boolean): String? {
            val link = of(text)
            return when {
                link == null -> text.takeUnless { textHidden || it.isBlank() }
                linkHidden || form != CardLinkForm.TEXT -> link.words.takeUnless { textHidden || it.isBlank() }
                textHidden -> link.url
                else -> text
            }
        }

        /** Retire du bout ce qui appartient à la phrase : sa ponctuation, et une fermeture que l'adresse n'a pas ouverte. */
        private tailrec fun trimmed(raw: String): String {
            val last = raw.lastOrNull() ?: return raw
            val opening = CLOSING[last]
            val orphan = opening != null && raw.count { it == last } > raw.count { it == opening }
            return if (orphan || last in TRAILING) trimmed(raw.dropLast(1)) else raw
        }

        /** Recolle la phrase : la ponctuation qui suivait se colle au mot d'avant, le libellé d'un lien markdown reste. */
        private fun seam(before: String, after: String): String {
            val label = if (after.startsWith(')')) LABEL.find(before) else null
            return when {
                label != null -> before.substring(0, label.range.first) + label.groupValues[1] + after.drop(1)
                after.startsWith(')') && before.endsWith('(') -> before.dropLast(1) + after.drop(1)
                after.firstOrNull()?.let { it in JOINED } == true -> before.trimEnd(' ', '\t') + after
                else -> before + after
            }
        }

        private fun wordsAround(before: String, after: String): String = seam(before, after)
            .replace(Regex("[ \\t]+"), " ")
            .replace(Regex(" *\\n *"), "\n")
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()
    }
}
