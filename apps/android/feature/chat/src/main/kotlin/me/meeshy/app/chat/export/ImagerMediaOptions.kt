package me.meeshy.app.chat.export

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardFramingMove
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyLabeledSlider
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Des tuiles côte à côte, nommées ensemble quand [label] le dit. */
@Composable
internal fun TileRow(label: String? = null, content: @Composable RowScope.() -> Unit) {
    Row(
        modifier = if (label == null) Modifier else Modifier.semantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        verticalAlignment = Alignment.Top,
        content = content,
    )
}

private enum class BackdropCommand { PICK, REMOVE }

/**
 * LE FOND CHOISI (#18672) — une photo ou une vidéo de la galerie, sous un voile de la couleur de la palette. Une vidéo y pose
 * sa première image.
 */
@Composable
internal fun BackdropOptions(state: CardExportState, card: ImagerCard) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        val kind = if (context.contentResolver.getType(uri)?.startsWith("video/") == true) CardMediaKind.VIDEO else CardMediaKind.IMAGE
        val media = CardMedia(id = CardBackdrop.MEDIA_ID, kind = kind, url = uri.toString())
        scope.launch { state.dressBackdrop(media, CardPictureLoader.one(context, media)) }
    }
    val chosen = state.backdrop
    val pick = command(BackdropCommand.PICK, if (chosen == null) R.string.export_card_backdrop_pick else R.string.export_card_backdrop_change) {
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
    }
    val remove = command(BackdropCommand.REMOVE, R.string.export_card_backdrop_remove, state::removeBackdrop)
    val reframe = reframeChip(state, card, CardBackdrop.MEDIA_ID)
    ImagerStrip(
        buildList<@Composable () -> Unit> {
            add { ImagerChips(pick) }
            if (state.backdropFailed) add { BackdropFailure() }
            if (chosen != null) {
                add { VeilSlider(chosen) { state.backdrop = it } }
                if (reframe.chips.isNotEmpty()) add { ImagerChips(reframe) }
                add { ImagerChips(remove) }
            }
        },
    )
}

@Composable
private fun command(id: BackdropCommand, text: Int, onTap: () -> Unit): ChipGroup<BackdropCommand> {
    val title = stringResource(text)
    val icon = if (id == BackdropCommand.PICK) MeeshyIcons.Photo else MeeshyIcons.Delete
    return ChipGroup(title, listOf(MeeshyChip(id, title, icon = icon, kind = MeeshyChipKind.Action)), emptySet(), MeeshyChipRowMode.Actions) { onTap() }
}

@Composable
private fun BackdropFailure() {
    Text(
        stringResource(R.string.export_card_backdrop_failed), color = MeeshyTheme.tokens.error, style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
    )
}

@Composable
private fun VeilSlider(backdrop: CardBackdrop, onChange: (CardBackdrop) -> Unit) {
    MeeshyLabeledSlider(
        label = stringResource(R.string.export_card_backdrop_veil),
        value = backdrop.veil.toFloat(),
        onValueChange = { onChange(CardBackdrop(backdrop.media, it.toDouble())) },
        valueText = NumberFormat.getPercentInstance(Locale.getDefault()).format(backdrop.veil),
        range = 0f..CardBackdrop.MAX_VEIL.toFloat(),
        step = 0.05f,
        modifier = Modifier.width(SLIDER_WIDTH),
    )
}

/** Le visuel réglé, son zoom, « Recentrer ». Le doigt, lui, règle sur l'aperçu. */
@Composable
internal fun FramingOptions(state: CardExportState, card: ImagerCard) {
    val id = state.framedId(card) ?: return
    val haptics = rememberMeeshyHaptics()
    val framing = state.choices.framingOf(id)
    val recenter = stringResource(R.string.imager_framing_recenter)
    val label = CardLabels.facet(ImagerFacet.FRAMING)
    ImagerStrip(
        buildList<@Composable () -> Unit> {
            if (card.framable.size > 1) add {
                TileRow(label) {
                    card.framable.forEachIndexed { index, target ->
                        CardTile(framedName(target, index, card.framable.size), target == id, { haptics.light(); state.aim(target) }, captioned = false) {
                            VisualThumb(state.painted[target])
                        }
                    }
                }
            }
            add {
                MeeshyLabeledSlider(
                    label = stringResource(R.string.imager_framing_zoom),
                    value = framing.zoom.toFloat(),
                    onValueChange = { zoom ->
                        state.reframe(id) { current, pixels, frame -> CardFramingMove(CardFramingRule.zoomedTo(current, zoom.toDouble(), pixels, frame), hitEdge = false) }
                    },
                    valueText = zoomText(framing),
                    range = CardFraming.MIN_ZOOM.toFloat()..CardFraming.MAX_ZOOM.toFloat(),
                    step = 0.1f,
                    neutral = CardFraming.MIN_ZOOM.toFloat(),
                    resetLabel = recenter,
                    modifier = Modifier.width(SLIDER_WIDTH),
                )
            }
            add {
                ImagerChips(
                    ChipGroup(recenter, listOf(MeeshyChip(id, recenter, kind = MeeshyChipKind.Action, isEnabled = !framing.isCentered)), emptySet(), MeeshyChipRowMode.Actions) {
                        state.choices = state.choices.framed(it, CardFraming.CENTERED)
                    },
                )
            }
        },
    )
}

/** Le nom d'un visuel à cadrer, le même dans la rangée et sur l'aperçu : le fond, la seule photo, ou son rang. */
@Composable
internal fun framedName(id: String, index: Int, count: Int): String = when {
    id == CardBackdrop.MEDIA_ID -> stringResource(R.string.export_card_crop_backdrop)
    count == 1 -> stringResource(R.string.export_card_crop_photo)
    else -> stringResource(R.string.imager_visual_item, index + 1)
}

internal fun zoomText(framing: CardFraming): String = "×" + NumberFormat.getNumberInstance(Locale.getDefault()).apply { maximumFractionDigits = 1 }.format(framing.zoom)

/** LA CARTE QUI DÉFILE (#18671) : neuf vitesses, de ×0,5 à ×3, et la durée qu'elles donnent, vue avant d'enregistrer. */
@Composable
internal fun ScrollOptions(state: CardExportState) {
    val plan = state.scrollPlan ?: return
    val durationLabel = stringResource(R.string.export_card_scroll_duration)
    val duration = CardScrollPlan.durationLabel(plan.duration)
    val speeds = ChipGroup(stringResource(R.string.export_card_scroll_speed), CardScrollSpeed.entries.map { MeeshyChip(it, it.label()) }, setOf(state.speed)) { state.speed = it }
    ImagerStrip(
        listOf(
            {
                Text(
                    duration, color = MeeshyTheme.tokens.textPrimary, style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier.semantics { contentDescription = durationLabel; stateDescription = duration },
                )
            },
            { ImagerChips(speeds) },
        ),
    )
}

private val SLIDER_WIDTH = 200.dp
