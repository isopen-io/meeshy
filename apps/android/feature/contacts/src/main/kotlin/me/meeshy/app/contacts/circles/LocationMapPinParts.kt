package me.meeshy.app.contacts.circles

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.Date
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.ProfileWhereStamp
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

private val GROUP_SIDE = 44.dp

/**
 * LA PASTILLE D'UN GROUPE DE PERSONNES (#22682), iso `LocationMapGroupPin` (iOS, #22664) : le nombre, en cible de 44 dp ; la
 * toucher rapproche la carte (ou ouvre la seule personne d'un groupe qui tient en un point).
 */
@Composable
internal fun LocationMapGroupPin(count: Int, onTap: () -> Unit, modifier: Modifier = Modifier) {
    val label = stringResource(R.string.map_group_label, count)
    val hint = stringResource(R.string.map_group_zoom)
    Box(
        modifier
            .sizeIn(minWidth = GROUP_SIDE, minHeight = GROUP_SIDE)
            .shadow(8.dp, CircleShape)
            .clip(CircleShape)
            .background(MeeshyPalette.Indigo500)
            .border(2.dp, Color.White, CircleShape)
            .clickable(role = Role.Button, onClickLabel = hint, onClick = onTap)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = count.toString(),
            color = Color.White,
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
            modifier = Modifier.padding(horizontal = 8.dp).decorative(),
        )
    }
}

/** L'âge d'une position, posé sous l'épingle dès qu'elle n'est plus en direct (#22682, #25270, iso `LocationMapPinStamp`) ; la voix le lit sur l'épingle. */
@Composable
internal fun LocationMapPinStamp(text: String, modifier: Modifier = Modifier) {
    Box(
        modifier
            .sizeIn(minHeight = 18.dp)
            .background(MeeshyTheme.tokens.backgroundPrimary.copy(alpha = 0.92f), CircleShape)
            .padding(horizontal = 8.dp)
            .decorative(),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = MeeshyTheme.tokens.textPrimary,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Clip,
        )
    }
}

/** « à l'instant », « il y a 7 min », puis « à 14:05 » (avec la date si c'est un autre jour), iso `ProfileWhereStamp.text`. */
@Composable
internal fun locationStampText(stamp: ProfileWhereStamp): String {
    val context = LocalContext.current
    return when (stamp) {
        ProfileWhereStamp.JustNow -> stringResource(R.string.map_pin_stamp_just_now)
        is ProfileWhereStamp.MinutesAgo -> stringResource(R.string.map_pin_stamp_minutes, stamp.minutes)
        is ProfileWhereStamp.At -> {
            val date = Date(stamp.epochMillis)
            val time = DateFormat.getTimeFormat(context).format(date)
            val shown = if (stamp.sameDay) time else "${DateFormat.getMediumDateFormat(context).format(date)} $time"
            stringResource(R.string.map_pin_stamp_at, shown)
        }
    }
}

/**
 * Ce que la voix dit d'une épingle : hors ligne, « Awa…, dernière position connue · il y a 7 min » ; en ligne, le nom, puis
 * l'âge d'une position posée (#25270, iso `spokenLabel`) — une position en direct ne dit aucun âge.
 */
@Composable
internal fun offlinePinLabel(base: String, isOffline: Boolean, stamp: String?): String {
    if (!isOffline) return stamp?.let { "$base · $it" } ?: base
    val lastKnown = "$base, ${stringResource(R.string.map_pin_last_known)}"
    return stamp?.let { "$lastKnown · $it" } ?: lastKnown
}
