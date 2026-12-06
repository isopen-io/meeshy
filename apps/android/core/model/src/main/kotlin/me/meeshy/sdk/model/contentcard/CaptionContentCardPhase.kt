package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.PostType

/**
 * **Ce que montre la carte COMPACTE posée sous la légende d'une story ou d'un réel** (#19363). La légende vit sur la
 * scène : la carte pleine de la bulle (jusqu'à 280 × 420 dp) cacherait le contenu qu'on regarde, d'où la variante
 * compacte du même composant (vignette de [THUMBNAIL_DP], genre, auteur, une ligne de texte), que l'issue nomme
 * « mini-carte ». Tous ses états visibles tiennent dans le MÊME cadre de [HEIGHT_DP] : la légende ne saute pas quand la
 * carte arrive, échoue ou disparaît.
 */
sealed interface CaptionContentCardPhase {
    /** Faux pour [Hidden] seulement : rien n'est posé. */
    val occupiesFrame: Boolean get() = true

    data class Card(val card: ContentCard) : CaptionContentCardPhase

    /** Mémoire vide : la forme du cadre, sans roue. */
    data object Loading : CaptionContentCardPhase

    /** Le contenu n'est plus servi au lecteur : une ligne atténuée, sans porte. */
    data class Unavailable(val type: PostType?) : CaptionContentCardPhase

    /** Une panne à froid, ou un lien suivi qui mène ailleurs : l'adresse revient, touchable, à la place de la carte. */
    data object Link : CaptionContentCardPhase

    /** Un lien suivi qui se résout vers le contenu qui porte la légende : rien. */
    data object Hidden : CaptionContentCardPhase {
        override val occupiesFrame: Boolean get() = false
    }

    companion object {
        const val HEIGHT_DP = 56
        const val THUMBNAIL_DP = 40

        fun of(state: ContentLinkCardState, excludedPostId: String?): CaptionContentCardPhase = when (state) {
            is ContentLinkCardState.Card ->
                if (state.card.postId.equals(excludedPostId, ignoreCase = true)) Hidden else Card(state.card)
            ContentLinkCardState.Loading -> Loading
            is ContentLinkCardState.Unavailable -> Unavailable(state.type)
            ContentLinkCardState.Failed, ContentLinkCardState.NotContent -> Link
        }
    }
}
