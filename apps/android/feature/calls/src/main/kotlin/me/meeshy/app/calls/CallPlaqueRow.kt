package me.meeshy.app.calls

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallButtonRole
import me.meeshy.sdk.model.call.CallJournalButtonMetrics
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.CallPlaqueSymbol
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

/**
 * #24220 — LA PLAQUE de l'appel (miroir de iOS `CallPlaqueRow`, #24192 · #24255) : ce que l'appel dit ou demande, dessiné
 * DANS le verre de la pilule ([CallControlsPill]), sur la ligne des informations secondaires — sous les sous-titres,
 * juste au-dessus des boutons. Une annonce se ferme seule au bout de [CallPlaque.ANNOUNCEMENT_MILLIS] (ou par ✕) ; une
 * demande offre ses deux réponses et attend ; une attente n'offre qu'« Annuler », sur la ligne de ses mots. Le délai court
 * tant que la plaque est montrée (iOS `.task(id: plaque)`) : une annonce qui attend son tour n'use pas ses secondes.
 *
 * La couleur ne porte jamais le sens seule : les mots le disent. Toutes les cibles tiennent 48 dp.
 */
@Composable
internal fun CallPlaqueRow(
    plaque: CallPlaque,
    tappable: Boolean,
    onAnswer: (Boolean) -> Unit,
    onDismiss: () -> Unit,
    onTap: () -> Unit,
) {
    val dismiss by rememberUpdatedState(onDismiss)
    LaunchedEffect(plaque) {
        val after = plaque.autoDismissAfterMillis ?: return@LaunchedEffect
        delay(after)
        dismiss()
    }
    Column(
        horizontalAlignment = Alignment.End,
        modifier = Modifier
            .fillMaxWidth()
            .then(if (tappable) Modifier.clickable(role = Role.Button, onClick = onTap) else Modifier)
            .padding(start = MeeshySpacing.mdPlus, end = MeeshySpacing.sm, top = MeeshySpacing.xsPlus, bottom = MeeshySpacing.xsPlus),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            if (plaque.symbol == CallPlaqueSymbol.Record) {
                Icon(MeeshyIcons.Record, contentDescription = null, tint = Color.White, modifier = Modifier.size(SYMBOL_SIZE))
            }
            Text(
                text = plaque.text,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Medium,
                color = Color.White,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(vertical = MeeshySpacing.xsPlus),
            )
            when (val kind = plaque.kind) {
                is CallPlaqueKind.Waiting -> CallPlaqueChip(kind.cancel, accepts = false) { onAnswer(false) }
                CallPlaqueKind.Announcement -> CallPlaqueClose(onDismiss)
                is CallPlaqueKind.Request -> Unit
            }
        }
        (plaque.kind as? CallPlaqueKind.Request)?.let { request ->
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                CallPlaqueChip(request.decline, accepts = false) { onAnswer(false) }
                CallPlaqueChip(request.accept, accepts = true) { onAnswer(true) }
            }
        }
    }
}

/** #24255 — une action de la plaque : une puce de verre à la taille de « Journal » ([CallJournalButton]), l'accord en actif. */
@Composable
internal fun CallPlaqueChip(
    title: String,
    accepts: Boolean,
    modifier: Modifier = Modifier,
    onClickLabel: String? = null,
    onClick: () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    Box(
        modifier = modifier
            .defaultMinSize(minHeight = PLAQUE_TARGET, minWidth = PLAQUE_TARGET)
            .clickable(interactionSource = source, indication = null, onClickLabel = onClickLabel, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        CallGlassButtonSurface(
            role = if (accepts) CallButtonRole.Active else CallButtonRole.Neutral,
            shape = CircleShape,
            isPressed = pressed,
            modifier = Modifier.height(PLAQUE_DISC_HEIGHT).clip(CircleShape),
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = if (accepts) MeeshyPalette.Indigo950 else Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.align(Alignment.Center).padding(horizontal = MeeshySpacing.md),
            )
        }
    }
}

@Composable
private fun CallPlaqueClose(onClick: () -> Unit) {
    Icon(
        imageVector = MeeshyIcons.Close,
        contentDescription = stringResource(R.string.call_action_close),
        tint = CallPalette.InkSecondary,
        modifier = Modifier
            .minimumInteractiveComponentSize()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(MeeshySpacing.sm),
    )
}

private val PLAQUE_TARGET = 48.dp
private val SYMBOL_SIZE = 16.dp
private val PLAQUE_DISC_HEIGHT = CallJournalButtonMetrics.VISUAL_HEIGHT_DP.dp
