package me.meeshy.sdk.model.avatar

import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLevelLoweredEvent
import me.meeshy.sdk.model.relation.RelationLevelRaisedEvent
import me.meeshy.sdk.model.relation.RelationLink

/**
 * LA PASTILLE DE CERCLE D'UN AVATAR (#20178) — miroir d'`AvatarCircleBadge` (`MeeshyUI/Primitives/AvatarCircleBadge.swift`).
 *
 * Une personne de mes cercles porte, EN BAS CÔTÉ DÉBUT de son avatar, l'icône de son cercle — celle même que le
 * sélecteur d'audience montre à la publication. La présence garde le bas côté fin, la batterie (ou le téléphone
 * injoignable, qui prend son coin) le haut côté début. Hors cercle (Public ou rien de servi) : aucune pastille.
 *
 * Sa taille, son seuil et son ancre sont ceux de la loi des ornements ([AvatarAdornments], [AvatarBadgeLayout.circle]).
 */
public object AvatarCircleBadge {
    /** Le cercle à montrer : aucun hors cercle (Public ou rien de servi). */
    public fun shownLevel(level: RelationLevel?): RelationLevel? = level?.takeIf { it > RelationLevel.PUBLIC }

    /** Sous le seuil de la loi, l'icône ne se lit plus : la pastille ne se peint pas, TalkBack dit encore le cercle. */
    public fun isDrawn(avatarSize: Float): Boolean = AvatarBadgeLayout(avatarSize).circle != null

    /** Une pastille, jamais un médaillon : la loi la borne sur le grand avatar d'une fiche. */
    public fun diameter(avatarSize: Float): Float = AvatarBadgeLayout(avatarSize).circleDiameter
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
    public fun raised(event: RelationLevelRaisedEvent, viewerId: String?): AvatarCircleLevels =
        moved(event.userId, event.raisedTo, viewerId)

    /** Une baisse faite sur un autre de mes appareils (`relation:level-lowered`) : la pastille suit, ou s'en va. */
    public fun lowered(event: RelationLevelLoweredEvent, viewerId: String?): AvatarCircleLevels =
        moved(event.userId, event.loweredTo, viewerId)

    private fun moved(userId: String, level: RelationLevel, viewerId: String?): AvatarCircleLevels = when {
        userId.isEmpty() || userId == viewerId -> this
        level > RelationLevel.PUBLIC -> copy(byUser = byUser + (userId to level))
        else -> copy(byUser = byUser - userId)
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
