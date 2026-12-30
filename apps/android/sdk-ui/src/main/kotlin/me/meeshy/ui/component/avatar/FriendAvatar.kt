package me.meeshy.ui.component.avatar

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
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
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyMoodBadge
import me.meeshy.ui.component.battery.BatteryAvatarCapsule

/** Étiquette de test de l'avatar d'ami, et de son humeur en haut côté fin. */
const val FriendAvatarTestTag: String = "friend-avatar"
const val FriendAvatarMoodTestTag: String = "friend-avatar-mood"

/**
 * L'AVATAR COMPLET d'une ligne d'ami (vue Amis v2, A1–A3), à 44 dp (`AvatarContext.UserListItem`) ou à la taille de
 * [context] (l'aperçu le pose à 56) :
 * - le contour équipé ([decorRing]) et le point de présence en bas côté fin (rien hors ligne), par [MeeshyAvatar] ;
 * - l'humeur en HAUT côté fin, sur un disque, touchable quand [onMoodTap] l'ouvre : dans cette vue le point de présence
 *   reste visible, l'humeur ne le remplace pas — elle prend la taille et le débord de la loi, mirés de bas en haut ;
 * - la capsule de batterie en haut côté début, seulement pendant un épisode servi ([battery]) ;
 * - la pastille de cercle du kit en bas côté début, en miroir du point de présence ([level], [AvatarCircleBadgeGlyph]) ;
 * - l'orbite d'écoute autour ([listening], le texte déjà composé), au-delà de ce que le contour peint.
 *
 * Tout ce que l'avatar porte se pose dans UNE couche de badges ([AvatarBadgeLayer]), hors du contour (#20532), aux
 * tailles et aux ancres que la loi des ornements donne à l'EMPREINTE `context.size`.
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
    val painted = avatarPaintedRadius(rememberAvatarRing(decorRing), avatarSize)
    val orbitRoom = if (reservesOrbitRoom) {
        val side = AvatarListeningOrbitLayout.room(
            context.size, given = FriendAvatarNameGap.value, clearance = ORBIT_CLEARANCE, outerRadius = painted?.value,
        )
        val vertical = if (listens) {
            AvatarListeningOrbitLayout.room(
                context.size, given = ROW_VERTICAL_PADDING, clearance = ORBIT_VERTICAL_CLEARANCE, outerRadius = painted?.value,
            )
        } else {
            0f
        }
        Modifier.padding(horizontal = side.dp, vertical = vertical.dp)
    } else {
        Modifier
    }
    Box(modifier = modifier.then(orbitRoom).size(avatarSize).testTag(FriendAvatarTestTag), contentAlignment = Alignment.Center) {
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
        AvatarBadgeLayer(footprint = avatarSize, outerRadius = painted) {
            if (listening != null && listens && layout.orbit != null) {
                AvatarListeningOrbit(text = listening, avatarSize = avatarSize, outerRadius = painted)
            }
            AvatarCircleBadge.shownLevel(level)?.let { shown -> AvatarCircleBadgeGlyph(shown, layout) }
            battery?.let { state -> BatteryAvatarCapsule(state = state, modifier = Modifier.clearAndSetSemantics { }) }
            moodEmoji?.takeIf { it.isNotBlank() }?.let { emoji ->
                val frame = layout.mood.flippedVertically(layout.nominal)
                val rim = layout.rim.dp
                Box(
                    modifier = Modifier
                        .avatarBadge(frame)
                        .drawBehind { drawCircle(ringColor, radius = size.minDimension / 2 + rim.toPx()) }
                        .testTag(FriendAvatarMoodTestTag),
                    contentAlignment = Alignment.Center,
                ) {
                    MeeshyMoodBadge(emoji = emoji, diameter = frame.width.dp, animates = false, onTap = onMoodTap)
                }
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
