package me.meeshy.sdk.model.story

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.StoryItem

/**
 * **Une story ouverte depuis ce qu'on a en main se complète par ce que la passerelle sert pour elle** (#22630). Le
 * lecteur s'ouvre tout de suite sur le plateau en cache, puis la relecture de la story par son id (`GET /posts/:id`) lui
 * rend ses j'aime (`reactionSummary`, qu'un j'aime posé depuis une carte de conversation alimente aussi), MES j'aime
 * (`currentUserReactions`), ses vues, ses commentaires et ses republications. Un champ que la réponse ne porte pas garde
 * la valeur en main : une réponse partielle ne fabrique jamais un zéro. Le contenu (texte, effets, médias) n'est pas
 * touché — la slide à l'écran ne se re-projette pas.
 */
public object StoryServedEngagement {

    public fun refreshed(item: StoryItem, served: ApiPost): StoryItem {
        if (served.id != item.id) return item
        return item.copy(
            reactionCount = served.reactionSummary?.values?.sum() ?: item.reactionCount,
            currentUserReactions = served.currentUserReactions ?: item.currentUserReactions,
            viewCount = served.viewCount ?: item.viewCount,
            impressionCount = served.impressionCount ?: item.impressionCount,
            commentCount = served.commentCount ?: item.commentCount,
            repostCount = served.repostCount ?: item.repostCount,
            shareCount = served.shareCount ?: item.shareCount,
            isBookmarkedByMe = served.isBookmarkedByMe ?: item.isBookmarkedByMe,
            bookmarkCount = served.bookmarkCount ?: item.bookmarkCount,
        )
    }
}
