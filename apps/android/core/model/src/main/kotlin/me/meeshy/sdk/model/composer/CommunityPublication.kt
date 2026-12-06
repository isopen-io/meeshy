package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.PostType

/**
 * Publier DANS une communauté (#21456) — miroir d'iOS `CommunityPublication` (`PublishIntent.swift`) et du web
 * `communityPublicationFields` (`apps/web/src/lib/stories/publication-community.ts`). Un POST ou un RÉEL composé depuis
 * l'onglet Publications part avec sa communauté ; une story (le tray) et une humeur n'y partent jamais. La passerelle reste
 * seule juge du droit (`mayPublishInCommunity`) : le client n'offre l'action qu'à qui elle l'accorde, il ne la décide pas.
 */
object CommunityPublication {
    fun destination(communityId: String?, postType: PostType): String? {
        val id = communityId?.takeIf { it.isNotBlank() } ?: return null
        return when (postType) {
            PostType.POST, PostType.REEL -> id
            PostType.STORY, PostType.STATUS -> null
        }
    }
}
