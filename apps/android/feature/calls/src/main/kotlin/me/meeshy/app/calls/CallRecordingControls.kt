package me.meeshy.app.calls

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingNotice
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingRegime
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

private val RECORDING_DOT_SIZE = 10.dp

/** Ce que la pastille de statut dit et ce que son bouton fait. Pur : prouvé hors appareil. */
internal data class CallRecordingStatus(
    @StringRes val textRes: Int,
    @StringRes val stopLabelRes: Int,
    /** R3.3 — le mot du bouton blanc de la capsule (« Arrêter ») ; le libellé accessible garde la phrase entière. */
    @StringRes val stopWordRes: Int,
)

internal object CallRecordingPresenter {
    /** `null` : rien à montrer en haut — la question et l'attente vivent dans la plaque de la barre du bas. */
    fun status(phase: CallRecordingPhase): CallRecordingStatus? =
        if (phase is CallRecordingPhase.Recording) {
            CallRecordingStatus(R.string.call_recording_active, R.string.call_recording_stop, R.string.call_recording_stop_word)
        } else {
            null
        }

    /** Le participant requis qui n'a pas encore répondu. */
    fun asksConsent(phase: CallRecordingPhase): Boolean = (phase as? CallRecordingPhase.Pending)?.mustAnswer == true

    @StringRes
    fun noticeRes(notice: CallRecordingNotice): Int = when (notice) {
        is CallRecordingNotice.Stopped -> when (notice.reason) {
            "refused" -> R.string.call_recording_stopped_refused
            "timeout" -> R.string.call_recording_stopped_timeout
            "participant-joined" -> R.string.call_recording_stopped_joined
            else -> R.string.call_recording_stopped_other
        }
        is CallRecordingNotice.Unavailable -> R.string.call_recording_unavailable
        CallRecordingNotice.Saved -> R.string.call_recording_saved
        CallRecordingNotice.SaveFailed -> R.string.call_recording_saveFailed
        CallRecordingNotice.EndToEndRefused -> R.string.call_recording_refused_e2ee
    }
}

/**
 * « Enregistrement en cours » (chez tous, pendant toute la capture), avec son arrêt : UNE capsule de verre, sous le voile du ton
 * de l'écran (R3.12) ; le bouton est la capsule blanche à encre rouge de la planche, qui dit le mot (R3.3).
 */
@Composable
internal fun CallRecordingStatusPill(
    text: String,
    stopWord: String,
    stopLabel: String,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    CallGlassPlate(
        modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite },
        shape = CircleShape,
    ) {
        CallToneScrim()
        Row(
            modifier = Modifier.padding(start = MeeshySpacing.mdPlus, end = MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        ) {
            RecordingDot()
            Text(
                text = text,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            CallShareStopButton(onStop = onStop, label = stopLabel, word = stopWord)
        }
    }
}

@Composable
internal fun RecordingDot(modifier: Modifier = Modifier) {
    Box(modifier.size(RECORDING_DOT_SIZE).clip(CircleShape).background(MeeshyPalette.Error))
}

/**
 * G3.2 — le panneau « Enregistrer » dans la pilule : la phrase d'accord, puis deux puces larges Audio | Vidéo qui
 * LANCENT aussitôt la demande (pas de bouton de lancement). Le titre et les deux disques d'en-tête sont ceux de
 * [CallPillPanel]. En conversation chiffrée de bout en bout, ou de régime illisible, la phrase du refus prend leur
 * place (#22294) ; les puces n'existent que pour un régime LU clair. Miroir de iOS `CallRecordingPanel`.
 */
@Composable
internal fun CallRecordingKindPanel(
    regime: CallRecordingRegime,
    onPick: (CallRecordingKind) -> Unit,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit = {},
) {
    LaunchedEffect(Unit) { onOpen() }
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = stringResource(
                if (regime == CallRecordingRegime.Refused) R.string.call_recording_refused_e2ee else R.string.call_recording_consent,
            ),
            style = MaterialTheme.typography.bodySmall,
            color = MeeshyMediaChromeColors.OnMediaSecondary,
            modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
        )
        if (regime == CallRecordingRegime.Open) CallRecordingKindChips(onPick)
    }
}

@Composable
private fun CallRecordingKindChips(onPick: (CallRecordingKind) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg).padding(bottom = MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm, Alignment.CenterHorizontally),
    ) {
        listOf(CallRecordingKind.AUDIO, CallRecordingKind.VIDEO).forEach { kind ->
            CallRecordingChoiceChip(
                label = stringResource(if (kind == CallRecordingKind.VIDEO) R.string.call_recording_kind_video else R.string.call_recording_kind_audio),
                hint = stringResource(R.string.call_recording_kind_hint),
                onClick = { onPick(kind) },
            )
        }
    }
}

/** G3.2 · #24255 — un choix de l'option : une puce de verre à la taille de « Journal », qui lance aussitôt la demande. */
@Composable
private fun CallRecordingChoiceChip(label: String, hint: String, onClick: () -> Unit) {
    CallPlaqueChip(
        title = label,
        accepts = false,
        onClickLabel = hint,
        onClick = onClick,
        modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = label },
    )
}
