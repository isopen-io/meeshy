package me.meeshy.app.contacts.circles

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.theme.hexColor

/**
 * L'AVATAR COMPLET D'UNE PERSONNE SUR LA CARTE (#22646), iso `UnifiedMapPersonAvatar` (iOS, loi 4 de la planche) :
 * `MeeshyAvatar` et rien d'autre — contour de story, humeur et pastille de cercle servis par l'application, décor
 * d'avatar servi avec la personne, présence servie seulement. Dans le rail et sur l'épingle, le toucher CHOISIT la personne
 * ([onTap]) : un voile posé par-dessus le prend avant que le contour ne l'envoie vers la story ; la fiche, elle, garde
 * l'avatar ouvrant. Le voile ne dit rien au lecteur d'écran : l'hôte porte le libellé et l'action.
 *
 * Le mouvement ([motion]) d'une épingle prend le point de 👀, en haut côté fin (#20532, iso `motionCenter` iOS) : le bas
 * côté fin est au point de présence, le bas côté début à la pastille de cercle.
 */
@Composable
internal fun MapPersonAvatar(
    userId: String,
    name: String,
    avatarUrl: String?,
    ring: ServedProfileDecorItem?,
    sizeDp: Int,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
    motion: SharedLocationMotion? = null,
) {
    val tap by rememberUpdatedState(onTap)
    Box(modifier, contentAlignment = Alignment.Center) {
        MeeshyAvatar(
            name = name,
            context = AvatarContext.Custom(sizeDp.toFloat()),
            containerColor = hexColor(DynamicColorGenerator.colorForName(userId)),
            presence = rememberPresence(userId),
            imageUrl = avatarUrl,
            userId = userId,
            decorRing = ring,
            badges = if (motion != null) { { layout.peek?.let { LocationMotionBadge(motion, Modifier.avatarBadge(it)) } } } else null,
        )
        Box(
            Modifier
                .matchParentSize()
                .clearAndSetSemantics {}
                .pointerInput(Unit) { detectTapGestures { tap() } },
        )
    }
}
