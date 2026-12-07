package me.meeshy.sdk.model.avatar

import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink

/**
 * LA PASTILLE DE CERCLE D'UN AVATAR (#20178) — miroir d'`AvatarCircleBadge` (`MeeshyUI/Primitives/AvatarCircleBadge.swift`).
 *
 * Une personne de mes cercles porte, EN BAS À GAUCHE de son avatar, l'icône de son cercle — celle même que le sélecteur
 * d'audience montre à la publication. La présence garde le bas à droite, la batterie le haut à gauche, le téléphone
 * injoignable le haut à droite. Hors cercle (Public ou rien de servi) : aucune pastille.
 */
public object AvatarCircleBadge {
    /** Sous ce diamètre d'avatar (dp), l'icône ne se lit plus : la pastille ne se peint pas. */
    public const val MINIMUM_AVATAR_SIZE: Float = 28f
    public const val RATIO: Float = 0.32f
    public const val MINIMUM_DIAMETER: Float = 14f

    /** Une pastille, jamais un médaillon : sur le grand avatar d'une fiche, elle s'arrête là. */
    public const val MAXIMUM_DIAMETER: Float = 30f

    /** Le cercle à montrer : aucun hors cercle (Public ou rien de servi). */
    public fun shownLevel(level: RelationLevel?): RelationLevel? = level?.takeIf { it > RelationLevel.PUBLIC }

    public fun isDrawn(avatarSize: Float): Boolean = avatarSize >= MINIMUM_AVATAR_SIZE

    public fun diameter(avatarSize: Float): Float =
        minOf(MAXIMUM_DIAMETER, maxOf(MINIMUM_DIAMETER, avatarSize * RATIO))

    /**
     * Le miroir du point de présence : posé sur le contour, à 45° en bas à GAUCHE. Rend le décalage (dx, dy) du CENTRE
     * de la pastille depuis l'alignement bas-début de son cadre ; dx est l'opposé de celui du point de présence.
     */
    public fun centerOffset(avatarSize: Float, frameSize: Float, diameter: Float): Pair<Float, Float> {
        val presence = AvatarPresenceDot.centerOffset(avatarSize, frameSize, diameter)
        return -presence to presence
    }
}

/**
 * Les niveaux de cercle SERVIS, par identifiant de personne — miroir d'`AvatarCircleLevels` et de la table
 * d'`AvatarCircleDirectory` (iOS). Aucun niveau n'est inventé : une personne absente des liens servis n'a pas de
 * pastille, ni moi-même. Valeur immuable.
 */
public data class AvatarCircleLevels(val byUser: Map<String, RelationLevel> = emptyMap()) {

    /** Le cercle à peindre pour [userId] ; `null` hors table, au niveau Public ou sans identifiant. */
    public fun level(userId: String?): RelationLevel? {
        if (userId.isNullOrEmpty()) return null
        return AvatarCircleBadge.shownLevel(byUser[userId])
    }

    /** Une élévation reçue en direct (`relation:level-raised`) ; la mienne ne pose rien. */
    public fun raised(event: RelationLevelRaisedEvent, viewerId: String?): AvatarCircleLevels {
        if (event.userId.isEmpty() || event.userId == viewerId) return this
        val level = event.raisedTo
        return if (level > RelationLevel.PUBLIC) {
            copy(byUser = byUser + (event.userId to level))
        } else {
            copy(byUser = byUser - event.userId)
        }
    }

    public companion object {
        public val NONE: AvatarCircleLevels = AvatarCircleLevels()

        /** La table des liens servis (`GET /relations`) : le niveau EFFECTIF, au-dessus de Public, jamais le mien. */
        public fun of(links: List<RelationLink>, viewerId: String?): AvatarCircleLevels = AvatarCircleLevels(
            links
                .filter { it.userId.isNotEmpty() && it.userId != viewerId && it.effectiveLevel > RelationLevel.PUBLIC }
                .associate { it.userId to it.effectiveLevel },
        )
    }
}
