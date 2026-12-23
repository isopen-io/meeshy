package me.meeshy.sdk.model.imagine

/** Les éléments d'une carte qui se masquent, dans leur ordre canonique. [LINK] est une adresse, jamais la liaison. */
enum class ImagerPart(val id: String) {
    QUOTE("quote"),
    TEXT("text"),
    MEDIA("media"),
    LINK("link"),
    ;

    /** Le corps : ce dont il reste toujours un élément. */
    val isBody: Boolean get() = this != QUOTE
}

/**
 * **Exporter en tout ou partie** (#25964) : une carte garde toujours un élément de son corps, car une image vide n'est pas
 * un export. Ces choix tiennent au contenu : ils ne s'enregistrent pas dans le format par défaut. Loi pure à trois
 * miroirs, vecteurs `packages/shared/fixtures/imager/parts.vectors.json`.
 */
object ImagerParts {

    fun visible(present: Collection<ImagerPart>, hidden: Collection<ImagerPart>): List<ImagerPart> {
        val shown = ordered(present).filter { it !in hidden }
        return if (shown.any(ImagerPart::isBody)) shown else ordered(present).filter { it.isBody || it !in hidden }
    }

    /** Les éléments qu'on peut masquer : la citation, et le corps dès qu'il a deux éléments. */
    fun offered(present: Collection<ImagerPart>): List<ImagerPart> {
        val body = ordered(present).count(ImagerPart::isBody)
        return ordered(present).filter { it == ImagerPart.QUOTE || body > 1 }
    }

    /** Masque ou montre [part] ; sans effet sur un élément absent, ni sur le dernier du corps. */
    fun toggled(present: Collection<ImagerPart>, hidden: List<ImagerPart>, part: ImagerPart): List<ImagerPart> {
        if (part !in present) return hidden
        if (part in hidden) return hidden - part
        val left = visible(present, hidden) - part
        return if (left.any(ImagerPart::isBody)) ordered(hidden + part) else hidden
    }

    /** L'élément montré que rien ne peut masquer : le dernier du corps. */
    fun isLast(present: Collection<ImagerPart>, hidden: Collection<ImagerPart>, part: ImagerPart): Boolean =
        part.isBody && visible(present, hidden).filter(ImagerPart::isBody) == listOf(part)

    private fun ordered(parts: Collection<ImagerPart>): List<ImagerPart> = ImagerPart.entries.filter { it in parts }
}

/** Les visuels retirés de la carte, et celui qu'elle montre quand elle n'en montre qu'un. */
data class CardVisualPick(val excluded: List<String> = emptyList(), val featured: String? = null) {

    /**
     * Toucher la vignette d'un visuel. Quand la carte n'en montre qu'un ([exclusive] : « une seule » ou en fond), le toucher
     * le CHOISIT ; sinon il l'ajoute ou le retire, le dernier restant toujours.
     */
    fun tapped(id: String, ids: List<String>, exclusive: Boolean): CardVisualPick {
        if (id !in ids) return this
        val without = excluded - id
        if (exclusive) return CardVisualPick(without, id)
        if (id in excluded) return copy(excluded = without)
        val left = ids.filter { it != id && it !in excluded }
        return if (left.isEmpty()) this else CardVisualPick(excluded + id, featured.takeIf { it != id })
    }
}
