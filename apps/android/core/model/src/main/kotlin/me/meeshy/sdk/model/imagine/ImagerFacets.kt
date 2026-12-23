package me.meeshy.sdk.model.imagine

/** Les cinq sections de l'atelier, dans leur ordre d'écran. [id] est l'identifiant partagé avec iOS et le web. */
enum class ImagerSection(val id: String) {
    STYLE("style"),
    CONTENT("content"),
    MEDIA("media"),
    LINK("link"),
    FORMAT("format"),
}

/** Ce qui se règle, dans l'ordre où sa [section] le montre. */
enum class ImagerFacet(val id: String, val section: ImagerSection) {
    MODELS("models", ImagerSection.STYLE),
    PALETTE("palette", ImagerSection.STYLE),
    BACKDROP("backdrop", ImagerSection.STYLE),
    TYPEFACE("typeface", ImagerSection.STYLE),
    CONNECTOR("connector", ImagerSection.STYLE),
    DECOR("decor", ImagerSection.STYLE),
    COMPOSE("compose", ImagerSection.CONTENT),
    KIND("kind", ImagerSection.CONTENT),
    PARTS("parts", ImagerSection.CONTENT),
    NAMES("names", ImagerSection.CONTENT),
    QUOTED_NAME("quotedName", ImagerSection.CONTENT),
    SIGNATURE("signature", ImagerSection.CONTENT),
    LANGUAGE("language", ImagerSection.CONTENT),
    MEDIA_PLACE("mediaPlace", ImagerSection.MEDIA),
    ARRANGEMENT("arrangement", ImagerSection.MEDIA),
    PICK("pick", ImagerSection.MEDIA),
    FRAMING("framing", ImagerSection.MEDIA),
    SOUND("sound", ImagerSection.MEDIA),
    CLIP("clip", ImagerSection.MEDIA),
    LINK_FORM("linkForm", ImagerSection.LINK),
    LINK_PLACE("linkPlace", ImagerSection.LINK),
    ASPECT("aspect", ImagerSection.FORMAT),
    HEADER("header", ImagerSection.FORMAT),
    TILT("tilt", ImagerSection.FORMAT),
    SCROLL("scroll", ImagerSection.FORMAT),
}

/** Les parties de la carte qu'un toucher désigne. [CONNECTOR] est la liaison, [LINK] une adresse. */
enum class ImagerTouch(val id: String) {
    BACKGROUND("background"),
    HEADER("header"),
    QUOTE("quote"),
    CONNECTOR("connector"),
    REPLY("reply"),
    REPLIES("replies"),
    MEDIA("media"),
    TRANSCRIPT("transcript"),
    LINK("link"),
    KIND("kind"),
    AUTHOR("author"),
    QUOTED_AUTHOR("quotedAuthor"),
}

/** Où se posent les visuels : au-dessus ou en dessous de la réponse, dans une colonne à côté d'elle, ou derrière la carte. */
enum class CardMediaPlace(val id: String) {
    ABOVE("above"),
    BELOW("below"),
    LEFT("left"),
    RIGHT("right"),
    BACKDROP("backdrop"),
    ;

    val isBeside: Boolean get() = this == LEFT || this == RIGHT

    companion object {
        fun of(id: String?): CardMediaPlace? = entries.firstOrNull { it.id == id }
    }
}

/** Comment plusieurs visuels se partagent leur place. */
enum class CardMediaArrangement(val id: String) {
    MOSAIC("mosaic"),
    SINGLE("single"),
    WAVE("wave"),
    HERO("hero"),
    SINE("sine"),
    ;

    companion object {
        fun of(id: String?): CardMediaArrangement? = entries.firstOrNull { it.id == id }
    }
}

/** Ce que la carte PEINT, éléments masqués déjà retirés. */
data class ImagerFacts(
    val composes: Boolean = false,
    /** La carte montre une publication ou un commentaire : elle a un type à dire. */
    val publication: Boolean = false,
    val quote: Boolean = false,
    /** Un titre ou une date est peint. */
    val header: Boolean = false,
    val names: Boolean = false,
    /** Les visuels gardés avec la réponse ; le média de tête d'un commentaire n'en est pas. */
    val visuals: Int = 0,
    /** Ceux que « Choix » a retirés. */
    val withdrawn: Int = 0,
    /** Les visuels recadrés, média de tête compris : un sticker s'inscrit en entier et ne se cadre pas. */
    val framable: Int = 0,
    val audio: Int = 0,
    val languages: Int = 1,
    /** La sortie choisie s'anime. */
    val moving: Boolean = false,
    /** Le texte défile dans la sortie choisie. */
    val scrolls: Boolean = false,
    val link: Boolean = false,
    val mediaPlace: CardMediaPlace = CardMediaPlace.ABOVE,
    val arrangement: CardMediaArrangement = CardMediaArrangement.MOSAIC,
    val linkForm: CardLinkForm = CardLinkForm.DEFAULT,
)

data class ImagerSectionOffer(val section: ImagerSection, val facets: List<ImagerFacet>)

/**
 * **Ce que l'atelier « Imager » offre à régler** (#25964) : au plus cinq sections, et seulement celles que la carte peinte
 * justifie ; dans une section, les facettes qui ont un effet. Loi pure à trois miroirs, contrat
 * `docs/product/imager-vue-finale.md`, vecteurs `packages/shared/fixtures/imager/facets.vectors.json`.
 */
object ImagerFacets {

    val FIRST: ImagerFacet = ImagerFacet.MODELS

    fun sections(facts: ImagerFacts): List<ImagerSectionOffer> = ImagerSection.entries
        .map { section -> ImagerSectionOffer(section, ImagerFacet.entries.filter { it.section == section && isOffered(it, facts) }) }
        .filter { it.facets.isNotEmpty() }

    /** La facette ouverte quand la carte change : la même, sinon la première de sa section, sinon les modèles. */
    fun settled(current: ImagerFacet, facts: ImagerFacts): ImagerFacet {
        val home = sections(facts).firstOrNull { it.section == current.section } ?: return FIRST
        return if (current in home.facets) current else home.facets.first()
    }

    /** Toucher une partie de la carte ouvre la facette qui la règle. */
    fun facetOf(touch: ImagerTouch, facts: ImagerFacts): ImagerFacet = settled(wantedBy(touch, facts), facts)

    private fun isOffered(facet: ImagerFacet, facts: ImagerFacts): Boolean = when (facet) {
        ImagerFacet.MODELS, ImagerFacet.PALETTE, ImagerFacet.BACKDROP, ImagerFacet.TYPEFACE, ImagerFacet.DECOR,
        ImagerFacet.PARTS, ImagerFacet.NAMES, ImagerFacet.ASPECT, ImagerFacet.TILT,
        -> true
        ImagerFacet.CONNECTOR, ImagerFacet.QUOTED_NAME -> facts.quote
        ImagerFacet.COMPOSE -> facts.composes
        ImagerFacet.KIND -> facts.publication
        ImagerFacet.SIGNATURE -> facts.names
        ImagerFacet.LANGUAGE -> facts.languages > 1
        ImagerFacet.MEDIA_PLACE -> facts.visuals + facts.audio > 0
        ImagerFacet.ARRANGEMENT -> facts.visuals > 1 && facts.mediaPlace != CardMediaPlace.BACKDROP
        ImagerFacet.PICK -> facts.visuals + facts.withdrawn > 1
        ImagerFacet.FRAMING -> facts.framable > 0
        ImagerFacet.SOUND -> facts.audio > 0
        ImagerFacet.CLIP -> facts.moving && facts.visuals + facts.audio > 0
        ImagerFacet.LINK_FORM -> facts.link
        ImagerFacet.LINK_PLACE -> facts.link && facts.linkForm != CardLinkForm.TEXT
        ImagerFacet.HEADER -> facts.header
        ImagerFacet.SCROLL -> facts.scrolls
    }

    private fun wantedBy(touch: ImagerTouch, facts: ImagerFacts): ImagerFacet = when (touch) {
        ImagerTouch.BACKGROUND ->
            if (facts.mediaPlace == CardMediaPlace.BACKDROP && facts.framable > 0) ImagerFacet.FRAMING else ImagerFacet.PALETTE
        ImagerTouch.HEADER -> ImagerFacet.HEADER
        ImagerTouch.QUOTE, ImagerTouch.REPLY, ImagerTouch.REPLIES -> ImagerFacet.TYPEFACE
        ImagerTouch.CONNECTOR -> ImagerFacet.CONNECTOR
        ImagerTouch.MEDIA -> when {
            facts.framable > 0 -> ImagerFacet.FRAMING
            facts.visuals > 0 -> ImagerFacet.MEDIA_PLACE
            else -> ImagerFacet.SOUND
        }
        ImagerTouch.TRANSCRIPT -> ImagerFacet.SOUND
        ImagerTouch.LINK -> ImagerFacet.LINK_FORM
        ImagerTouch.KIND -> ImagerFacet.KIND
        ImagerTouch.AUTHOR -> ImagerFacet.NAMES
        ImagerTouch.QUOTED_AUTHOR -> ImagerFacet.QUOTED_NAME
    }
}
