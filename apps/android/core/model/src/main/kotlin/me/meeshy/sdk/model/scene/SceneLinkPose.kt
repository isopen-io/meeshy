package me.meeshy.sdk.model.scene

import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.sticker.StickerTemplateCatalog
import me.meeshy.sdk.model.sticker.StickerTemplateFamily

/** Ce que l'app a appris d'une adresse posée : la publication Meeshy qu'elle ouvre, sinon le titre de sa page. */
data class SceneLinkFacts(val title: String? = null, val publication: SceneContentRef? = null) {
    companion object {
        val None: SceneLinkFacts = SceneLinkFacts()
    }
}

/**
 * **La pose d'une adresse sur une scène (#26804, #26806)** — site unique du champ Lien, du champ Publication, d'un texte
 * tapé dans la feuille et d'un texte de scène qui se révèle être une adresse. Miroir de `SceneLink.posedSlots` (Swift).
 */
object SceneLinkPose {

    private const val DESIGN_WIDTH = 1080.0
    private const val WIDEST_SHARE = 0.86

    /** La carte de lien, la plus large des six formes, comptée en corps : marges, tuile et espace, puis ses lettres. */
    private const val CARD_FIXED_BODIES = 2.79
    private const val TITLE_BODIES_PER_CHAR = 0.42
    private const val HOST_BODIES_PER_CHAR = 0.28

    /**
     * Les emplacements d'une adresse posée. Une adresse qui ouvre une publication en pose la carte, sans son titre : il se
     * lit chez chaque lecteur, avec ses droits.
     */
    fun slots(link: SceneTypedLink, facts: SceneLinkFacts = SceneLinkFacts.None): Map<String, String> {
        val publication = facts.publication ?: contentOf(link.url)?.let { SceneContentRef(it.postId, it.type ?: PostType.POST) }
        if (publication != null) return SceneContentCard.slots(originOf(link.url), publication.type, publication.postId)
        return SceneLink.slots(link.url, facts.title).orEmpty()
    }

    /** Ce que seul le serveur sait dire de [url] : la cible d'un lien suivi, le genre d'une adresse ancienne. */
    fun toResolve(url: String): ContentLinkTarget? = when (val target = ContentLinkTarget.of(url)) {
        is ContentLinkTarget.Tracked -> target
        is ContentLinkTarget.Content -> target.takeIf { it.type == null }
        null -> null
    }

    /** [url] est une page du web, dont le titre se lit ; un contenu Meeshy montre sa carte, pas un titre. */
    fun readsPage(url: String): Boolean = SceneLink.isSafe(url) && ContentLinkTarget.of(url) == null

    /**
     * L'échelle de pose, la même sur les trois clients (`sceneLinkPosedScale`, `scene-link-pose.ts`) : 1, sauf pour un titre ou un
     * hôte si long que la carte déborderait de la scène. Une estimation suffit — l'auteur pince ensuite comme il veut.
     */
    fun scale(slots: Map<String, String>): Double {
        if (SceneContentCard.isContentLink(slots)) return 1.0
        val face = SceneLinkFace.of(slots)
        val heading = letters(face.title ?: face.host) * TITLE_BODIES_PER_CHAR
        val bodies = CARD_FIXED_BODIES + maxOf(heading, letters(face.host) * HOST_BODIES_PER_CHAR)
        return minOf(1.0, WIDEST_SHARE * DESIGN_WIDTH / (SceneContentCard.DESIGN_SIDE * bodies))
    }

    /** En points de code : un emoji est une lettre, pas deux. */
    private fun letters(text: String): Int = text.codePointCount(0, text.length)

    private fun contentOf(url: String): ContentLinkTarget.Content? = ContentLinkTarget.of(url) as? ContentLinkTarget.Content

    /** L'origine servie par l'adresse elle-même : une publication de staging garde son hôte. */
    private fun originOf(url: String): String = "https://" + SceneLink.hostOf(url)
}

/**
 * Ce qu'un lien posé MONTRE : le titre de la page et l'hôte, jamais l'adresse entière. L'hôte se relit dans l'adresse quand
 * elle est sûre : une charge qui écrirait `meeshy.me` au-dessus d'une autre adresse mentirait sur la destination du toucher.
 */
data class SceneLinkFace(val title: String?, val host: String) {
    companion object {
        /** Au-delà, la carte se réduirait tant pour tenir dans la scène que l'hôte ne se lirait plus. */
        const val TITLE_LIMIT: Int = 28

        fun of(slots: Map<String, String>): SceneLinkFace {
            val host = SceneLink.urlOf(slots)?.let(SceneLink::displayHost) ?: slots[SceneLink.HOST_SLOT].orEmpty().trim()
            val title = bounded(slots[SceneLink.TITLE_SLOT].orEmpty().trim())
            return SceneLinkFace(title.takeIf { it.isNotEmpty() && it != host }, host)
        }

        private fun bounded(title: String): String {
            if (title.codePointCount(0, title.length) <= TITLE_LIMIT) return title
            return title.substring(0, title.offsetByCodePoints(0, TITLE_LIMIT - 1)) + "…"
        }
    }
}

/**
 * La part du côté d'un sticker que vaut le corps de son gabarit. Un lien se dessine au corps ENTIER, comme sur iOS et le web :
 * il déborde du carré du sticker, dont il garde le centre. Les autres gabarits gardent la part qu'Android leur a toujours donnée.
 */
object SceneStickerBody {
    const val TEMPLATE_FRACTION: Float = 0.16f
    const val LINK_FRACTION: Float = 1f

    fun fraction(templateId: String): Float = if (overflows(templateId)) LINK_FRACTION else TEMPLATE_FRACTION

    /** Ce gabarit se mesure sans la contrainte du carré du sticker. */
    fun overflows(templateId: String): Boolean = StickerTemplateCatalog.template(templateId)?.family == StickerTemplateFamily.LINK
}
