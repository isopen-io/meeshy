package me.meeshy.ui.component.phonereachability

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.ui.R
import me.meeshy.ui.component.avatar.AvatarBadgeScope
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.component.battery.BatteryAvatarBadge

/**
 * Le téléphone injoignable de [userId] posé sur son avatar, dans sa couche de badges ([AvatarBadgeScope]) : il prend le
 * COIN DE LA PILE, en haut côté début, à la taille et au débord que la loi des ornements donne à l'empreinte ; le
 * liseré de la loi le détache du visage sans entamer le glyphe. Rien quand le téléphone répond. Sous le seuil de la
 * loi, rien ne se peint ; TalkBack le dit toujours.
 */
@Composable
fun AvatarBadgeScope.PhoneReachabilityAvatarBadge(userId: String?, name: String, modifier: Modifier = Modifier) {
    rememberPhoneReachability(userId) ?: return
    val description = stringResource(R.string.phone_reachability_a11y, name)
    val spoken = modifier.semantics { contentDescription = description }
    val frame = layout.phone
    if (frame == null) {
        Box(spoken)
        return
    }
    val rim = layout.rim.dp
    val surface = MaterialTheme.colorScheme.surface
    Box(
        modifier = spoken
            .avatarBadge(frame)
            .drawBehind { drawCircle(surface, radius = size.minDimension / 2 + rim.toPx()) },
        contentAlignment = Alignment.Center,
    ) {
        PhoneUnreachableGlyph(size = frame.width.dp)
    }
}

/**
 * LE COIN HAUT CÔTÉ DÉBUT D'UN AVATAR : le téléphone injoignable de [userId] ou, quand il répond, sa batterie pendant
 * un épisode servi. Les deux partagent le coin, l'injoignable l'emporte : un seul des deux se pose.
 */
@Composable
fun AvatarBadgeScope.AvatarDeviceCorner(userId: String?, name: String) {
    if (rememberPhoneReachability(userId) != null) {
        PhoneReachabilityAvatarBadge(userId = userId, name = name)
    } else {
        BatteryAvatarBadge(userId = userId, name = name)
    }
}
