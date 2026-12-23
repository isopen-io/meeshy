package me.meeshy.app.calls

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.AbsoluteRoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallEdgeCorners
import me.meeshy.sdk.model.call.CallHeaderLaw
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.CallReducedCaption
import me.meeshy.sdk.model.call.CallReducedEnding
import me.meeshy.sdk.model.call.CallSignalStrength
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal fun CallEdgeCorners.toShape(): AbsoluteRoundedCornerShape =
    AbsoluteRoundedCornerShape(
        topLeft = topLeft.dp,
        topRight = topRight.dp,
        bottomRight = bottomRight.dp,
        bottomLeft = bottomLeft.dp,
    )

/** Le réseau lu sur la pilule : pendant une reprise après coupure, le lien est perdu, pas « bon » d'après un vieux relevé. */
internal fun edgePillSignal(state: CallUiState): CallSignalStrength =
    if (state.status == CallStatus.RECONNECTING) {
        CallSignalStrength.LOST
    } else {
        CallHeaderLaw.signalStrength(state.connectionQuality)
    }

/**
 * #24349 — la pilule de bord (iOS `CallEdgePillView`) : le réseau et la durée de l'appel sur le verre du kit, rien
 * d'autre, coins droits côté écran et ronds côté intérieur ([corners]). Lue comme UN élément ; un toucher rouvre
 * l'appel. L'appel fini ([farewell]), elle dit la fin comme la vignette et ne se rouvre plus. Le glissé est celui de la
 * vignette, porté par l'hôte.
 */
@Composable
internal fun CallEdgePillTab(
    state: CallUiState,
    names: CallHeaderNames,
    corners: CallEdgeCorners,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    farewell: CallVignetteFarewell? = null,
) {
    val shape = corners.toShape()
    val resources = LocalContext.current.resources
    val title = CallReducedCaption.title(names.givenName, names.groupName, displayName = state.peerName)
    val ongoing = stringResource(R.string.call_pill_ongoing, title ?: state.peerName)
    val strength = edgePillSignal(state)
    val signalSpeech = strength.label.text()
    val duration = state.durationLabel?.let { CallSpokenDuration.spoken(resources, state.durationSeconds) }
    val farewellTitle = farewell?.let { endedMotiveLabel(CallReducedEnding.motive(it.reason)) }
    val spoken = farewellTitle?.let { CallReducedEnding.spoken(it, duration.takeIf { farewell?.duration != null }) }
        ?: listOfNotNull(ongoing, signalSpeech, duration).joinToString(", ")
    val reopenLabel = stringResource(R.string.call_pill_reopen)
    CallGlassPlate(modifier = modifier, shape = shape) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .then(if (farewell == null) Modifier.clickable(onClickLabel = reopenLabel, onClick = onClick) else Modifier)
                .semantics(mergeDescendants = true) {
                    contentDescription = spoken
                    if (farewell != null) liveRegion = LiveRegionMode.Polite
                },
            contentAlignment = Alignment.Center,
        ) {
            CallEdgePillFace(state, strength, farewell, farewellTitle, shape)
        }
    }
}

/** Ce que la pilule montre : la fin si l'appel est fini, sinon le réseau et la durée — rien que TalkBack relise. */
@Composable
private fun CallEdgePillFace(
    state: CallUiState,
    strength: CallSignalStrength,
    farewell: CallVignetteFarewell?,
    farewellTitle: String?,
    shape: Shape,
) {
    if (farewell != null && farewellTitle != null) {
        CallVignetteFarewellFace(farewellTitle, farewell.duration, shape, Modifier.fillMaxSize(), compact = true)
    } else {
        Row(
            modifier = Modifier.padding(horizontal = MeeshySpacing.sm).clearAndSetSemantics { },
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CallSignalGlyph(strength)
            state.durationLabel?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = TABULAR_DIGITS),
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private const val TABULAR_DIGITS = "tnum"
