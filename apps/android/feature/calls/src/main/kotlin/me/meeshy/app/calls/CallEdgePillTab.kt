package me.meeshy.app.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.shape.AbsoluteRoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallEdgePill
import me.meeshy.sdk.model.call.CallHeaderLaw
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.ui.theme.MeeshyTheme

/**
 * #24472 — la pastille de bord (iOS `CallEdgePillView`) : le réseau et la durée de l'appel, rien d'autre, collée à son
 * bord — coins droits côté écran, ronds côté intérieur. Un toucher rouvre l'appel ; le glissé est celui de la vignette.
 */
@Composable
internal fun CallEdgePillTab(
    state: CallUiState,
    edge: CallEdgePill.Edge,
    onClick: () -> Unit,
    names: CallHeaderNames,
    modifier: Modifier = Modifier,
) {
    val round = CallEdgePill.CORNER_RADIUS_DP.dp
    val shape = when (edge) {
        CallEdgePill.Edge.LEADING -> AbsoluteRoundedCornerShape(topStart = 0.dp, bottomStart = 0.dp, topEnd = round, bottomEnd = round)
        CallEdgePill.Edge.TRAILING -> AbsoluteRoundedCornerShape(topStart = round, bottomStart = round, topEnd = 0.dp, bottomEnd = 0.dp)
    }
    val title = CallReducedCaption.title(names.givenName, names.groupName, displayName = state.peerName)
    val ongoing = stringResource(R.string.call_pill_ongoing, title ?: state.peerName)
    val spoken = listOfNotNull(ongoing, state.durationLabel).joinToString(", ")
    val strength = CallHeaderLaw.signalStrength(state.connectionQuality)
    Row(
        modifier = modifier
            .size(CallEdgePill.WIDTH_DP.dp, CallEdgePill.HEIGHT_DP.dp)
            .clip(shape)
            .background(MeeshyTheme.tokens.backgroundSecondary)
            .border(1.dp, MeeshyTheme.tokens.textSecondary.copy(alpha = RIM_ALPHA), shape)
            .clickable(onClickLabel = stringResource(R.string.call_pill_reopen), onClick = onClick)
            .semantics { contentDescription = spoken }
            .padding(horizontal = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CallSignalGlyph(strength, Modifier.clearAndSetSemantics { }, size = 12.dp)
        state.durationLabel?.let {
            Text(
                text = it,
                color = MeeshyTheme.tokens.textPrimary,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                modifier = Modifier.clearAndSetSemantics { },
            )
        }
    }
}

private const val RIM_ALPHA = 0.35f
