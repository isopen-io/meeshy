package me.meeshy.ui.component.avatar

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.battery.BatteryState
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyMoodBadge
import me.meeshy.ui.component.battery.BatteryAvatarCapsule

/** Étiquette de test de l'avatar d'ami, et de son humeur en haut à droite. */
const val FriendAvatarTestTag: String = "friend-avatar"
const val FriendAvatarMoodTestTag: String = "friend-avatar-mood"

/**
 * L'AVATAR COMPLET d'une ligne d'ami (vue Amis v2, A1–A3), à 44 dp (`AvatarContext.UserListItem`) :
 * - le contour équipé ([decorRing]) et le point de présence en bas à droite (rien hors ligne), par [MeeshyAvatar] ;
 * - l'humeur en haut à droite, sur un disque, touchable quand [onMoodTap] l'ouvre ;
 * - la capsule de batterie en haut à gauche, seulement pendant un épisode servi ([battery]) ;
 * - la pastille de cercle en bas à gauche, en miroir du point de présence ([level]) ;
 * - l'orbite d'écoute autour ([listening], le texte déjà composé), qui reçoit sa marge pour ne jamais toucher le nom.
 *
 * Chaque élément n'existe que si sa donnée est servie. Muet pour TalkBack, sauf l'humeur touchable : la phrase de la
 * ligne dit tout ce qui est montré.
 */
@Composable
fun FriendAvatar(
    name: String,
    imageUrl: String?,
    containerColor: Color,
    presence: PresenceState?,
    modifier: Modifier = Modifier,
    level: RelationLevel? = null,
    decorRing: ServedProfileDecorItem? = null,
    moodEmoji: String? = null,
    onMoodTap: (() -> Unit)? = null,
    battery: BatteryState? = null,
    listening: String? = null,
) {
    val context = AvatarContext.UserListItem
    val avatarSize = context.size.dp
    val ringColor = MaterialTheme.colorScheme.surface
    val orbitMargin = if (listening.isNullOrEmpty()) {
        Modifier
    } else {
        Modifier.padding(start = ORBIT_START_MARGIN.dp, end = ORBIT_END_MARGIN.dp, top = ORBIT_VERTICAL_MARGIN.dp, bottom = ORBIT_VERTICAL_MARGIN.dp)
    }
    Box(modifier = modifier.then(orbitMargin).size(avatarSize).testTag(FriendAvatarTestTag), contentAlignment = Alignment.Center) {
        if (!listening.isNullOrEmpty()) AvatarListeningOrbit(text = listening, avatarSize = avatarSize)
        Box(Modifier.clearAndSetSemantics { }) {
            MeeshyAvatar(
                name = name,
                context = context,
                containerColor = containerColor,
                presence = presence,
                imageUrl = imageUrl,
                decorRing = decorRing,
            )
        }
        val badge = AvatarCircleBadge.diameter(context.size)
        val shift = AvatarCircleBadge.centerOffset(context.size, context.size, badge)
        CircleLevelBadge(
            level = level,
            avatarSize = avatarSize,
            ringColor = ringColor,
            modifier = Modifier.align(Alignment.BottomStart).offset(x = (-shift).dp, y = shift.dp),
        )
        battery?.let { state ->
            BatteryAvatarCapsule(
                state = state,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .offset(x = (-CORNER_OUTSET).dp, y = (-CORNER_OUTSET).dp)
                    .clearAndSetSemantics { },
            )
        }
        moodEmoji?.takeIf { it.isNotBlank() }?.let { emoji ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = CORNER_OUTSET.dp, y = (-CORNER_OUTSET).dp)
                    .size(MOOD_DISC.dp)
                    .background(ringColor, CircleShape)
                    .testTag(FriendAvatarMoodTestTag),
                contentAlignment = Alignment.Center,
            ) {
                MeeshyMoodBadge(emoji = emoji, diameter = context.badgeSize.dp, animates = false, onTap = onMoodTap)
            }
        }
    }
}

/**
 * La marge que l'orbite réclame autour d'un avatar de 44 posé dans une ligne de 16 dp de marge latérale et 8 dp de marge
 * verticale (la maquette : avatar à 14 / 8, ligne à 18) : le carré de 82 déborde de 19 dp de chaque côté.
 */
private const val ORBIT_START_MARGIN = 14
private const val ORBIT_END_MARGIN = 8
private const val ORBIT_VERTICAL_MARGIN = 10

/** Le débord des pastilles du haut hors du carré de l'avatar (la maquette : −6). */
private const val CORNER_OUTSET = 6

/** Le disque blanc qui porte l'humeur (la maquette : 22). */
private const val MOOD_DISC = 22
