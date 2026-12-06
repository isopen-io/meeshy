package me.meeshy.sdk.model.avatar

import kotlin.math.max
import kotlin.math.min
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * La pastille de cercle d'un avatar (#20178, port d'`AvatarCircleBadge` iOS) : une personne de mes cercles porte, en bas
 * à GAUCHE de son avatar, le glyphe de son cercle sur la couleur de marque ; la présence garde le bas à droite. Le
 * niveau vient de ce que la passerelle sert (`GET /relations`) : hors de la table, ou au niveau Public, aucune pastille.
 */
public object AvatarCircleBadge {
    /** Sous ce diamètre d'avatar, le glyphe ne se lit plus : la pastille ne se peint pas. */
    public const val MINIMUM_AVATAR_SIZE: Float = 28f
    public const val RATIO: Float = 0.32f
    public const val MINIMUM_DIAMETER: Float = 14f

    /** Une pastille, jamais un médaillon : sur le grand avatar d'une fiche, elle s'arrête là. */
    public const val MAXIMUM_DIAMETER: Float = 30f

    /** Le cercle à montrer : aucun hors cercle (Public, ou rien de servi). */
    public fun shownLevel(level: RelationLevel?): RelationLevel? = level?.takeIf { it > RelationLevel.PUBLIC }

    public fun isDrawn(avatarSize: Float): Boolean = avatarSize >= MINIMUM_AVATAR_SIZE

    public fun diameter(avatarSize: Float): Float = min(MAXIMUM_DIAMETER, max(MINIMUM_DIAMETER, avatarSize * RATIO))

    /**
     * Le miroir du point de présence : posé sur le contour, à 45° en bas à GAUCHE. Le décalage horizontal est celui du
     * point, retourné ; le vertical est le même.
     */
    public fun centerOffset(avatarSize: Float, frameSize: Float, diameter: Float): Float =
        AvatarPresenceDot.centerOffset(avatarSize, frameSize, diameter)
}
