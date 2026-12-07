package me.meeshy.sdk.model.friend

import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.GameBannerBadge
import me.meeshy.sdk.model.game.GameText
import me.meeshy.sdk.model.game.GloryRank
import me.meeshy.sdk.model.game.LevelTierKey
import me.meeshy.sdk.model.game.MythicSeatRef
import me.meeshy.sdk.model.game.UserGameProfileResponse

/**
 * LE BLOC JEU DE LA CARTE D'APERÇU (vue Amis v3, K3, #22741) : ce que `GET /users/:userId/game` sert de la progression
 * d'une personne, et rien d'autre — son niveau et son palier, la jauge du niveau, son rang et sa division (« Or III »,
 * « Mythe n° 42 »), sa Gloire et la forme de sa Flamme quand elles sont servies. Rien sous « Jeu masqué », rien d'un
 * refus ni d'un compte inconnu, rien d'un autre membre que celui demandé : sans bloc, la carte n'en dessine pas.
 */
public data class FriendPreviewGame(
    val userId: String,
    val level: Int,
    val tier: LevelTierKey,
    val prestige: Int,
    /** La jauge du niveau, de 0 à 1 ; pleine quand la poche servie ne porte pas le niveau montré. */
    val levelProgress: Double,
    val rank: GloryRank,
    /** V (5) à I (1) ; `null` pour le Mythe, ou devant un serveur qui ne la sert pas. */
    val division5: Int?,
    val mythic: MythicSeatRef?,
    /** Le nom du rang et sa division ; le Mythe dit sa place. */
    val rankLabel: GameText,
    /** La Gloire ; `null` quand elle n'est pas servie à ce lecteur. */
    val glory: Int?,
    /** La forme de la Flamme ; `null` quand aucune n'est servie. */
    val flame: FlameFormKey?,
) {
    public companion object {
        /** Le bloc de [userId], ou `null` : jeu masqué sur cet appareil, refus du serveur, ou rien de servi. */
        public fun of(response: UserGameProfileResponse?, userId: String, hidden: Boolean): FriendPreviewGame? {
            val badge = GameBannerBadge.shown(GameBannerBadge.of(response, userId), userId, hidden) ?: return null
            return FriendPreviewGame(
                userId = userId,
                level = badge.level,
                tier = badge.tier,
                prestige = badge.prestige,
                levelProgress = badge.levelProgress,
                rank = badge.rank,
                division5 = badge.division5,
                mythic = badge.mythic,
                rankLabel = badge.rankLabel,
                glory = badge.glory,
                flame = response?.standing?.flame,
            )
        }
    }
}
