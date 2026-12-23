package me.meeshy.app.chat.export

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.PermissionNature
import me.meeshy.ui.component.export.ExportAnnouncer
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonPair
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
 * LA SORTIE — image ou vidéo quand la carte défile, puis partager ou enregistrer. Demandée avant que la carte soit prête, elle
 * est RETENUE et part d'elle-même : l'aperçu d'une adresse ne la retient jamais plus de deux secondes.
 */
@Composable
internal fun ImagerOutputBar(state: CardExportState, permissions: PermissionFlow, announcer: ExportAnnouncer, onDismiss: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = MeeshySpacing.md), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        if (state.scrollPlan != null) {
            MeeshySegmented(
                label = stringResource(R.string.export_card_output_label),
                selected = state.video,
                onSelect = state::chooseVideo,
                options = listOf(
                    MeeshySegmentedOption(false, stringResource(R.string.export_card_output_image)),
                    MeeshySegmentedOption(true, stringResource(R.string.export_card_output_video)),
                ),
                tone = MeeshySegmentedTone.Theme,
                enabled = state.pending == null,
            )
        }
        state.progress?.let { done -> LinearProgressIndicator(progress = { done.toFloat() }, modifier = Modifier.fillMaxWidth()) }
        val send = rememberSend(state, permissions, announcer, onDismiss)
        val enabled = state.pending == null && !state.failed
        MeeshyButtonPair(
            primary = { m ->
                MeeshyButton(
                    title = stringResource(R.string.export_card_save),
                    onClick = { send(CardOutcome.GALLERY) },
                    icon = MeeshyIcons.Download,
                    kind = MeeshyButtonKind.Accent,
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
private fun rememberSend(state: CardExportState, permissions: PermissionFlow, announcer: ExportAnnouncer, onDismiss: () -> Unit): (CardOutcome) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberMeeshyHaptics()
    val savedMessage = stringResource(R.string.export_announce_gallery)
    val sharedMessage = stringResource(R.string.export_announce_shared)
    val shareTitle = stringResource(R.string.export_card_share)
    fun finish(outcome: CardOutcome) {
        state.pending = null
        state.progress = null
        if (outcome != CardOutcome.GALLERY && outcome != CardOutcome.SHARED) {
            state.outcome = outcome
            return
        }
        state.recordUse()
        haptics.success()
        cardExportAnnouncement(outcome, savedMessage, sharedMessage)?.let(announcer::announce)
        onDismiss()
    }
    suspend fun deliver(wanted: CardOutcome): Result<Unit> {
        val input = state.inputFor(state.format)
        val pictures = state.painted
        val onProgress: (Double) -> Unit = { done -> scope.launch { if (state.pending != null) state.progress = done } }
        val asVideo = state.video && state.scrollPlan != null
        return when {
            wanted == CardOutcome.GALLERY && asVideo -> CardVideoOutput.saveToGallery(context, input, state.speed, pictures, onProgress)
            wanted == CardOutcome.GALLERY -> CardOutput.saveToGallery(context, input, pictures)
            asVideo -> CardVideoOutput.share(context, input, state.speed, shareTitle, pictures, onProgress)
            else -> CardOutput.share(context, input, shareTitle, pictures)
        }
    }
    return { wanted ->
        state.pending = wanted
        state.outcome = null
        scope.launch {
            val allowed = wanted != CardOutcome.GALLERY || permissions.ensure(PermissionNature.PHOTO_LIBRARY_ADD, announcesRefusal = false)
            when {
                !allowed -> finish(CardOutcome.DENIED)
                !state.awaitSendable() -> finish(CardOutcome.FAILED)
                else -> finish(if (deliver(wanted).isSuccess) wanted else CardOutcome.FAILED)
            }
        }
    }
}
