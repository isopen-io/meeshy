package me.meeshy.app.reels

import me.meeshy.sdk.model.ApiPost

/**
 * **Un réel ouvert depuis le cache du fil se complète par ce que la passerelle sert pour lui** (#22630, jumelle de
 * `StoryServedEngagement`) : ses j'aime, MON j'aime, son marque-page, ses vues, ses commentaires, ses republications et
 * ses envois. Un champ que la réponse ne porte pas garde la valeur affichée : une réponse partielle ne fabrique jamais
 * un zéro. Le média et la légende ne bougent pas — le lecteur ne se re-projette pas sous le doigt.
 */
internal object ReelServedEngagement {

    fun refreshed(shown: ReelPresentation, served: ApiPost): ReelPresentation {
        if (served.id != shown.id) return shown
        return shown.copy(
            likeCount = served.likeCount ?: shown.likeCount,
            isLiked = served.isLikedByMe ?: shown.isLiked,
            isBookmarked = served.isBookmarkedByMe ?: shown.isBookmarked,
            bookmarkCount = served.bookmarkCount ?: shown.bookmarkCount,
            viewCount = served.viewCount ?: shown.viewCount,
            impressionCount = served.impressionCount ?: shown.impressionCount,
            commentCount = served.commentCount ?: shown.commentCount,
            repostCount = served.repostCount ?: shown.repostCount,
            shareCount = served.shareCount ?: shown.shareCount,
        )
    }
}
