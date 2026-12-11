package me.meeshy.sdk.model.identity

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ProfileDecorSide
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.accountId

/**
 * **UNE IDENTITÉ SERVIE REPEINT LES LIGNES QUI LA DÉSIGNENT** (#23312, miroir de
 * `MeeshyConversation.wearingIdentity` iOS et de `repaintProfile` web).
 *
 * `GET /users/identities` sert une identité COMPLÈTE : pseudo, nom, avatar, contour, et la version calculée sur ces
 * champs. « Complète » décide du sens de l'absence — un contour absent est un contour RETIRÉ, pas un contour inconnu —
 * donc la repeinture REMPLACE là où [ApiParticipant.hydrated] (qui complète une personne réduite) préserve.
 *
 * Deux règles de forme, et chacune a sa raison :
 * - **seule une identité VERSIONNÉE repeint.** Sans version, la personne vient d'une charge qui ne la portait pas
 *   (vieille passerelle, entrée écrite avant les versions) : on ne sait pas si son contour est retiré ou non servi.
 * - **la bannière d'un décor existant est PRÉSERVÉE.** L'identité ne porte que le contour ; écraser le décor entier
 *   retirerait une bannière que rien n'a changé. Un décor devenu vide part, pour qu'une ligne sans parure n'en garde
 *   pas la coquille.
 */
fun KnownPerson.wearing(participant: ApiParticipant): ApiParticipant? {
    if (identityVersion == null || participant.accountId != id) return null
    val decor = (participant.profileDecor ?: ServedProfileDecor.EMPTY)
        .with(ProfileDecorSide.AVATAR_RING, ring)
        .takeIf { it != ServedProfileDecor.EMPTY }
    val next = participant.copy(
        displayName = name,
        username = username ?: participant.username,
        avatar = avatarUrl,
        profileDecor = decor,
        user = participant.user?.copy(
            username = username,
            displayName = name,
            avatar = avatarUrl,
            identityVersion = identityVersion,
        ),
    )
    return next.takeIf { it != participant }
}

/** La ligne repeinte de cette identité ; `null` quand aucun de ses participants ne la désigne, ou que rien ne change. */
fun KnownPerson.repainted(conversation: ApiConversation): ApiConversation? {
    var changed = false
    val participants = conversation.participants.map { participant ->
        wearing(participant)?.also { changed = true } ?: participant
    }
    return if (changed) conversation.copy(participants = participants) else null
}
