package me.meeshy.sdk.model.scene

/**
 * **Ce qu'un objet d'une scène ouvre quand on le touche, en LECTURE** (#25072, #26805, #26806) : le web d'un lien, la
 * publication d'une carte, le profil d'une mention. Un objet qui n'ouvre rien n'est pas touchable, et le toucher reste à la
 * scène (pause, story suivante).
 */
sealed interface SceneOpening {

    /** [name] : ce que TalkBack dit du lien — le titre de la page, sinon son hôte —, jamais l'adresse entière. */
    data class Link(val url: String, val name: String) : SceneOpening

    /** [url] ouvre la publication tant que sa carte n'est pas lue. */
    data class Publication(val ref: SceneContentRef, val url: String) : SceneOpening

    /** [name] : le texte de la mention, « @pseudo ». */
    data class Profile(val userId: String, val name: String) : SceneOpening

    companion object {
        /** Un sticker ; l'adresse est relue par [SceneLink] : une charge hostile ne s'ouvre pas. */
        fun of(templateId: String, slots: Map<String, String>): SceneOpening? {
            val url = SceneLink.of(templateId, slots) ?: return null
            SceneContentCard.of(templateId, slots)?.let { return Publication(it, url) }
            val face = SceneLinkFace.of(slots)
            return Link(url, face.title ?: face.host)
        }

        /** Un texte ; seule une mention, qui porte la personne qu'elle nomme, ouvre un profil. */
        fun of(text: String, referenceUserId: String?): SceneOpening? =
            referenceUserId?.trim()?.takeIf { it.isNotEmpty() }?.let { Profile(it, text.trim()) }
    }
}
