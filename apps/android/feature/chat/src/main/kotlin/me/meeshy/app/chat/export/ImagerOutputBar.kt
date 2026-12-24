package me.meeshy.app.chat.export

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.ui.component.export.ExportAnnouncer
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonPair
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.kit.MeeshySegmentedTone
import me.meeshy.ui.component.permission.PermissionFlow
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce qu'il faut savoir avant de partir : un refus, un échec, un rendu en cours, un texte coupé. */
@Composable
internal fun ImagerNotice(state: CardExportState) {
    val tokens = MeeshyTheme.tokens
    val outcome = state.outcome
    val text = when {
        outcome == CardOutcome.DENIED -> R.string.export_announce_photosDenied
        outcome == CardOutcome.FAILED -> R.string.export_announce_failed
        state.preparing -> R.string.export_card_rendering
        state.ready && state.rendered?.truncated == true -> R.string.export_card_truncated
        else -> null
    } ?: return
    Text(
        stringResource(text),
        color = if (outcome != null) tokens.error else tokens.textSecondary,
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
    )
}

/**
 * LA SORTIE — image, GIF ou vidéo selon ce que la carte anime, puis envoyer dans Meeshy, enregistrer ou partager. Demandée avant que la carte soit prête, elle
 * est RETENUE et part d'elle-même : l'aperçu d'une adresse ne la retient jamais plus de deux secondes. Une sortie
 * animée dit où elle en est et s'annule.
 */
@Composable
internal fun ImagerOutputBar(
    state: CardExportState,
    card: ImagerCard,
    permissions: PermissionFlow,
    announcer: ExportAnnouncer,
    onStart: () -> Unit,
    job: suspend () -> CardMotionJob?,
    onDismiss: () -> Unit,
) {
    val moving = state.movingOf(card)
    Column(Modifier.fillMaxWidth().padding(bottom = MeeshySpacing.md), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        if (moving.outputs.size > 1) {
            MeeshySegmented(
                label = stringResource(R.string.export_card_output_label),
                selected = moving.output,
                onSelect = { state.chooseOutput(it, card) },
                options = moving.outputs.map { MeeshySegmentedOption(it, CardLabels.output(it)) },
                tone = MeeshySegmentedTone.Theme,
                enabled = state.pending == null,
            )
        }
        val send = rememberSend(state, moving.output, permissions, announcer, onStart, job, onDismiss)
        if (state.pending != null && moving.animates) {
            ExportProgress(state)
            return@Column
        }
        val enabled = state.pending == null && !state.failed
        MeeshyButton(
            title = stringResource(R.string.common_send),
            onClick = { send(CardOutcome.SENT) },
            icon = MeeshyIcons.Send,
            kind = MeeshyButtonKind.Accent,
            isPending = state.pending == CardOutcome.SENT,
            enabled = enabled,
            width = MeeshyButtonWidth.Fill,
        )
        MeeshyButtonPair(
            primary = { m ->
                MeeshyButton(
                    title = stringResource(R.string.export_card_save),
                    onClick = { send(CardOutcome.GALLERY) },
                    icon = MeeshyIcons.Download,
                    kind = MeeshyButtonKind.Tinted,
                    isPending = state.pending == CardOutcome.GALLERY,
                    enabled = enabled,
                    modifier = m,
                )
            },
            secondary = { m ->
                MeeshyButton(
                    title = stringResource(R.string.export_card_share),
                    onClick = { send(CardOutcome.SHARED) },
                    icon = MeeshyIcons.Share,
                    kind = MeeshyButtonKind.Tinted,
                    isPending = state.pending == CardOutcome.SHARED,
                    enabled = enabled,
                    modifier = m,
                )
            },
        )
    }
}

@Composable
private fun ColumnScope.ExportProgress(state: CardExportState) {
    val done = state.progress ?: 0.0
    val percent = remember { NumberFormat.getPercentInstance(Locale.getDefault()) }
    Text(
        percent.format(done), color = MeeshyTheme.tokens.textPrimary, style = MaterialTheme.typography.labelLarge,
        modifier = Modifier.align(Alignment.CenterHorizontally).clearAndSetSemantics { },
    )
    LinearProgressIndicator(progress = { done.toFloat() }, modifier = Modifier.fillMaxWidth())
    MeeshyButton(
        title = stringResource(R.string.imager_motion_cancel),
        onClick = { state.exporting?.cancel() },
        icon = MeeshyIcons.Close,
        kind = MeeshyButtonKind.Tinted,
        width = MeeshyButtonWidth.Fill,
    )
}

@Composable
private fun rememberSend(
    state: CardExportState,
    output: CardOutputKind,
    permissions: PermissionFlow,
    announcer: ExportAnnouncer,
    onStart: () -> Unit,
    job: suspend () -> CardMotionJob?,
    onDismiss: () -> Unit,
): (CardOutcome) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val savedMessage = stringResource(R.string.export_announce_gallery)
    val sharedMessage = stringResource(R.string.export_announce_shared)
    val shareTitle = stringResource(R.string.export_card_share)
    fun finish(outcome: CardOutcome) {
        state.pending = null
        state.progress = null
        // La carte est faite, pas encore partie : l'atelier reste ouvert derrière l'écran d'envoi.
        if (outcome == CardOutcome.SENT) return
        if (outcome != CardOutcome.GALLERY && outcome != CardOutcome.SHARED) {
            state.outcome = outcome
            return
        }
        state.recordUse()
        haptics.success()
        cardExportAnnouncement(outcome, savedMessage, sharedMessage)?.let(announcer::announce)
        onDismiss()
    }
    fun propose(made: Result<MediaUploadItem>): Result<Unit> = made.map { state.sending = it }
    suspend fun deliver(wanted: CardOutcome): Result<Unit> {
        val format = when (output) {
            CardOutputKind.IMAGE -> {
                val input = state.inputFor(state.format)
                return when (wanted) {
                    CardOutcome.GALLERY -> CardOutput.saveToGallery(context, input, state.painted)
                    CardOutcome.SENT -> propose(CardOutput.item(input, state.painted))
                    else -> CardOutput.share(context, input, shareTitle, state.painted)
                }
            }
            CardOutputKind.GIF -> CardMotionFormat.GIF
            CardOutputKind.VIDEO -> CardMotionFormat.VIDEO
        }
        val built = job() ?: return Result.failure(IllegalStateException("media"))
        val onProgress: (Double) -> Unit = { done -> scope.launch { if (state.pending != null) state.progress = done } }
        return when (wanted) {
            CardOutcome.GALLERY -> CardMotionOutput.saveToGallery(context, built, format, onProgress)
            CardOutcome.SENT -> propose(CardMotionOutput.item(context, built, format, onProgress))
            else -> CardMotionOutput.share(context, built, format, shareTitle, onProgress)
        }
    }
    return { wanted ->
        state.pending = wanted
        state.outcome = null
        onStart()
        state.exporting = scope.launch {
            try {
                val allowed = wanted != CardOutcome.GALLERY || permissions.ensure(PermissionNature.PHOTO_LIBRARY_ADD, announcesRefusal = false)
                when {
                    !allowed -> finish(CardOutcome.DENIED)
                    !state.awaitSendable() -> finish(CardOutcome.FAILED)
                    else -> finish(if (attempted { deliver(wanted) }.isSuccess) wanted else CardOutcome.FAILED)
                }
            } finally {
                state.pending = null
                state.progress = null
            }
        }
    }
}

/** Un export qui casse se dit ; une annulation n'est pas un échec, elle remonte. */
private suspend fun attempted(work: suspend () -> Result<Unit>): Result<Unit> = try {
    work()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (@Suppress("TooGenericExceptionCaught") failure: Exception) {
    Result.failure(failure)
}
