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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.avatar.AvatarListeningOrbitLayout
import me.meeshy.sdk.model.battery.BatteryState
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyMoodBadge
import me.meeshy.ui.component.battery.BatteryAvatarCapsule

/** Étiquette de test de l'avatar d'ami, et de son humeur en haut à droite. */
const val FriendAvatarTestTag: String = "friend-avatar"
const val FriendAvatarMoodTestTag: String = "friend-avatar-mood"

/**
 * L'AVATAR COMPLET d'une ligne d'ami (vue Amis v2, A1–A3), à 44 dp (`AvatarContext.UserListItem`) ou à la taille de
 * [context] (l'aperçu le pose à 56) :
 * - le contour équipé ([decorRing]) et le point de présence en bas à droite (rien hors ligne), par [MeeshyAvatar] ;
 * - l'humeur en haut à droite, sur un disque, touchable quand [onMoodTap] l'ouvre ;
 * - la capsule de batterie en haut à gauche, seulement pendant un épisode servi ([battery]) ;
 * - la pastille de cercle en bas à gauche, en miroir du point de présence ([level]) ;
 * - l'orbite d'écoute autour ([listening], le texte déjà composé).
 *
 * Avec [reservesOrbitRoom], l'avatar réserve sur ses côtés la place de l'orbite, QU'UNE ÉCOUTE TOURNE OU NON : le nom,
 * posé à [FriendAvatarNameGap], ne bouge pas quand l'orbite paraît et ne la touche jamais (iso `FriendRowLayout` iOS) ;
 * en hauteur, la place ne se prend que pendant une écoute. Un repère de carte s'en passe.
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
    context: AvatarContext = AvatarContext.UserListItem,
    level: RelationLevel? = null,
    decorRing: ServedProfileDecorItem? = null,
    moodEmoji: String? = null,
    onMoodTap: (() -> Unit)? = null,
    battery: BatteryState? = null,
    listening: String? = null,
    reservesOrbitRoom: Boolean = true,
) {
    val avatarSize = context.size.dp
    val ringColor = MaterialTheme.colorScheme.surface
    val listens = !listening.isNullOrEmpty()
    val orbitRoom = if (reservesOrbitRoom) {
        val side = AvatarListeningOrbitLayout.room(context.size, given = FriendAvatarNameGap.value, clearance = ORBIT_CLEARANCE)
        val vertical = if (listens) {
            AvatarListeningOrbitLayout.room(context.size, given = ROW_VERTICAL_PADDING, clearance = ORBIT_VERTICAL_CLEARANCE)
        } else {
            0f
        }
        Modifier.padding(horizontal = side.dp, vertical = vertical.dp)
    } else {
        Modifier
    }
    Box(modifier = modifier.then(orbitRoom).size(avatarSize).testTag(FriendAvatarTestTag), contentAlignment = Alignment.Center) {
        if (listening != null && listens) AvatarListeningOrbit(text = listening, avatarSize = avatarSize)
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
                    .size((context.badgeSize + MOOD_DISC_RIM).dp)
                    .background(ringColor, CircleShape)
                    .testTag(FriendAvatarMoodTestTag),
                contentAlignment = Alignment.Center,
            ) {
                MeeshyMoodBadge(emoji = emoji, diameter = context.badgeSize.dp, animates = false, onTap = onMoodTap)
            }
        }
    }
}

/** L'écart entre l'avatar d'ami et le nom qui le suit : la place réservée à l'orbite le complète ([FriendAvatar]). */
val FriendAvatarNameGap: Dp = 12.dp

/** Le jeu laissé entre le haut des lettres de l'orbite et le nom (iso `MeeshySpacing.xs` d'`identityGap` iOS). */
private const val ORBIT_CLEARANCE = 4f

/** La marge verticale d'une ligne d'ami, et le jeu gardé avec la ligne voisine pendant une écoute. */
private const val ROW_VERTICAL_PADDING = 8f
private const val ORBIT_VERTICAL_CLEARANCE = 2f

/** Le débord des pastilles du haut hors du carré de l'avatar (la maquette : −6). */
private const val CORNER_OUTSET = 6

/** Le liseré du disque qui porte l'humeur autour de sa pastille (la maquette : un disque de 22 pour un avatar de 44). */
private const val MOOD_DISC_RIM = 3.5f
