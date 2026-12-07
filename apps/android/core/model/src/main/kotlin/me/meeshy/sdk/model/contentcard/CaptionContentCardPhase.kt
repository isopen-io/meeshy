package me.meeshy.sdk.model.contentcard

import me.meeshy.sdk.model.PostType

/**
 * **Ce que montre la carte COMPACTE posée sous la légende d'une story ou d'un réel** (#19363). La légende vit sur la
 * scène : la carte pleine de la bulle (jusqu'à 280 × 420 dp) cacherait le contenu qu'on regarde, d'où la variante
 * compacte du même composant (vignette de [THUMBNAIL_DP], genre, auteur, une ligne de texte), que l'issue nomme
 * « mini-carte ». Tous ses états tiennent dans le MÊME cadre de [HEIGHT_DP] : la légende ne saute pas quand la carte
 * arrive ou échoue, et une adresse élue ne disparaît jamais sans remplaçant.
 */
sealed interface CaptionContentCardPhase {
    data class Card(val card: ContentCard) : CaptionContentCardPhase

    /** Mémoire vide : la forme du cadre, sans roue. */
    data object Loading : CaptionContentCardPhase

    /** Le contenu n'est plus servi au lecteur : une ligne atténuée, sans porte. */
    data class Unavailable(val type: PostType?) : CaptionContentCardPhase

    /**
     * L'adresse revient, touchable, à la place de la carte : après une panne à froid, pour un lien suivi qui mène
     * ailleurs, ou qui se résout vers le contenu qui porte la légende (sa propre carte ne se montre jamais).
     */
    data object Link : CaptionContentCardPhase

    companion object {
        const val HEIGHT_DP = 56
        const val THUMBNAIL_DP = 40

        fun of(state: ContentLinkCardState, excludedPostId: String?): CaptionContentCardPhase = when (state) {
            is ContentLinkCardState.Card ->
                if (state.card.postId.equals(excludedPostId, ignoreCase = true)) Link else Card(state.card)
            ContentLinkCardState.Loading -> Loading
            is ContentLinkCardState.Unavailable -> Unavailable(state.type)
            ContentLinkCardState.Failed, ContentLinkCardState.NotContent -> Link
        }
    }
}
