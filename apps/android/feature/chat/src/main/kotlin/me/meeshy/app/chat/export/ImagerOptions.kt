package me.meeshy.app.chat.export

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import java.util.Locale
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.imagine.CardKindBadge
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerIdentity
import me.meeshy.sdk.model.imagine.ImagerParts
import me.meeshy.ui.component.MeeshyInfoNote
import me.meeshy.ui.component.MeeshyInfoNoteButton
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyColorDot
import me.meeshy.ui.component.kit.MeeshyColorDotFill
import me.meeshy.ui.component.kit.MeeshyColorDotSize
import me.meeshy.ui.component.kit.MeeshyColorDots
import me.meeshy.ui.component.kit.MeeshyColorDotsLayout
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **CE QUE RÈGLE CHAQUE FACETTE** (#25967, `docs/product/imager-vue-finale.md` § 2) — une facette, une ligne. Ce qui
 * s'offre se décide dans `ImagerFacets` ; ici se dessine la facette ouverte, et ne s'écrit que ce qui change la carte montrée.
 */
@Composable
internal fun ImagerOptions(facet: ImagerFacet, state: CardExportState, card: ImagerCard, modelThumbs: CardModelThumbSource, preview: CardPreviewPlayer) {
    val format = state.format
    val label = CardLabels.facet(facet)
    when (facet) {
        ImagerFacet.MODELS -> ModelOptions(state, modelThumbs)
        ImagerFacet.PALETTE -> PaletteOptions(state, label)
        ImagerFacet.BACKDROP -> BackdropOptions(state, card)
        ImagerFacet.TYPEFACE -> TypefaceOptions(state)
        ImagerFacet.CONNECTOR -> ConnectorOptions(state)
        ImagerFacet.DECOR -> DecorOptions(state, label)
        ImagerFacet.KIND -> ImagerStrip(
            oneOf(label, CardKindBadge.entries, format.kindBadge, { CardLabels.kindBadge(it) }) { state.format = format.copy(kindBadge = it) },
        )
        ImagerFacet.PARTS -> PartOptions(state, card, label)
        ImagerFacet.NAMES -> IdentityOptions(state, card, label, quoted = false)
        ImagerFacet.QUOTED_NAME -> IdentityOptions(state, card, label, quoted = true)
        ImagerFacet.SIGNATURE -> ImagerStrip(
            oneOf(label, CardAuthorPlacement.entries, format.authorPlacement, { CardLabels.placement(it) }) { state.format = format.copy(authorPlacement = it) },
        )
        ImagerFacet.LANGUAGE -> LanguageOptions(state, label)
        ImagerFacet.MEDIA_PLACE -> ImagerStrip(
            oneOf(label, placesOf(card), placeShown(card, format.mediaPlace), { CardLabels.mediaPlace(it) }) { state.format = format.copy(mediaPlace = it) },
        )
        ImagerFacet.ARRANGEMENT -> ImagerStrip(
            oneOf(label, CardMediaArrangement.entries, format.mediaArrangement, { CardLabels.arrangement(it) }) { state.format = format.copy(mediaArrangement = it) },
        )
        ImagerFacet.PICK -> PickOptions(state, card)
        ImagerFacet.FRAMING -> FramingOptions(state, card)
        ImagerFacet.LINK_FORM -> LinkFormOptions(state, card, label)
        ImagerFacet.LINK_PLACE -> ImagerStrip(
            oneOf(label, CardLinkPlace.entries, format.linkPlace, { CardLabels.linkPlace(it) }) { state.format = format.copy(linkPlace = it) },
        )
        ImagerFacet.ASPECT -> ImagerStrip(
            oneOf(label, CardAspect.entries, format.aspect, { CardLabels.aspect(it) }) { state.format = format.copy(aspect = it) },
        )
        ImagerFacet.HEADER -> ImagerStrip(
            oneOf(label, CardHeaderOrientation.entries, format.headerOrientation, { CardLabels.header(it) }) { state.format = format.copy(headerOrientation = it) },
        )
        ImagerFacet.TILT -> ImagerStrip(oneOf(label, CardTilt.entries, format.tilt, { CardLabels.tilt(it) }) { state.format = format.copy(tilt = it) })
        ImagerFacet.SCROLL -> ScrollOptions(state)
        ImagerFacet.SOUND -> SoundOptions(state, card, label)
        ImagerFacet.CLIP -> ClipOptions(state, card, preview)
        // La carte d'un commentaire arrive composée : la loi n'offre pas de la recomposer ici.
        ImagerFacet.COMPOSE -> Unit
    }
}

/** Un son seul n'a pas de colonne : au-dessus, en dessous ou en fond. */
private fun placesOf(card: ImagerCard): List<CardMediaPlace> =
    if (card.subject.media.isEmpty()) CardMediaPlace.entries.filterNot { it.isBeside } else CardMediaPlace.entries

private fun placeShown(card: ImagerCard, place: CardMediaPlace): CardMediaPlace = if (place in placesOf(card)) place else CardMediaPlace.ABOVE

/** Comment se nomme l'auteur de ce bloc ; avec lui, « Auteur du média » quand la carte en connaît un. */
@Composable
private fun IdentityOptions(state: CardExportState, card: ImagerCard, label: String, quoted: Boolean) {
    val format = state.format
    val offered = ImagerIdentity.offered(card.subject.handleOf(quoted))
    ImagerStrip(
        oneOf(label, offered, format.identityOf(quoted), { CardLabels.identity(it) }) { state.format = format.withIdentity(quoted, it) },
        toggles(state, if (quoted) emptyList() else format.nameToggles(card.subject.hasMediaAuthors), label),
    )
}

/** Un choix parmi plusieurs : une puce par valeur, la courante allumée. */
@Composable
internal fun <T> oneOf(label: String, values: List<T>, current: T, name: @Composable (T) -> String, onPick: (T) -> Unit): ChipGroup<T> =
    ChipGroup(label, values.map { MeeshyChip(it, name(it)) }, setOf(current), onTap = onPick)

@Composable
internal fun toggles(state: CardExportState, offered: List<CardToggle>, label: String): ChipGroup<CardToggle> = ChipGroup(
    label = label,
    chips = offered.map { MeeshyChip(it, CardLabels.toggle(it)) },
    selection = offered.filter { state.format[it] }.toSet(),
    mode = MeeshyChipRowMode.Multiple,
) { state.format = state.format.with(it, !state.format[it]) }

/** « Cadrage », depuis la facette qui a posé le visuel : l'aperçu passe en mode cadrage sur lui. */
@Composable
internal fun reframeChip(state: CardExportState, card: ImagerCard, id: String): ChipGroup<String> {
    val label = CardLabels.facet(ImagerFacet.FRAMING)
    val chips = if (id in card.framable) listOf(MeeshyChip(id, label, icon = MeeshyIcons.Crop, kind = MeeshyChipKind.Action)) else emptyList()
    return ChipGroup(label, chips, emptySet(), MeeshyChipRowMode.Actions, state::frame)
}

@Composable
private fun ModelOptions(state: CardExportState, thumbs: CardModelThumbSource) {
    val haptics = rememberMeeshyHaptics()
    CardModelRow(
        models = CardModels.builtIn,
        selectedId = state.format.model,
        source = thumbs,
        onPick = { haptics.light(); state.format = it.applied(state.format) },
        onCombinations = { haptics.light(); state.galleryOpen = true },
    )
}

@Composable
private fun PaletteOptions(state: CardExportState, label: String) {
    val template = state.format.template
    val dots = CardPaletteId.entries.map { id ->
        val colors = id.palette.background.map { Color(it.color.toArgb()) }
        MeeshyColorDot(id.name, if (colors.size > 1) MeeshyColorDotFill.Gradient(colors) else MeeshyColorDotFill.Solid(colors.first()), id.palette.name)
    }
    MeeshyColorDots(
        dots = dots,
        label = label,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
        selection = template.palette.name,
        size = MeeshyColorDotSize.S32,
        layout = MeeshyColorDotsLayout.Row,
        onSelect = { name -> state.format = state.format.dressed(template.with(palette = CardPaletteId.valueOf(name))) },
    )
}

@Composable
private fun TypefaceOptions(state: CardExportState) {
    val haptics = rememberMeeshyHaptics()
    val template = state.format.template
    val note = MeeshyInfoNote(
        question = stringResource(R.string.export_card_typeface_pairs_question),
        text = stringResource(R.string.export_card_typeface_pairs),
    )
    var noteOpen by rememberSaveable { mutableStateOf(false) }
    ImagerStrip(
        listOf(
            {
                TileRow {
                    CardTypefaceId.entries.forEach { id ->
                        CardTile(CardLabels.typeface(id), id == template.typeface, {
                            haptics.light()
                            state.format = state.format.dressed(template.with(typeface = id))
                        }) { CardTypefaceGlyph(id) }
                    }
                }
            },
            {
                MeeshyInfoNoteButton(note = note, expanded = noteOpen, onToggle = { noteOpen = !noteOpen })
                if (noteOpen) {
                    Text(
                        note.text, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.widthIn(max = 260.dp),
                    )
                }
            },
        ),
    )
}

@Composable
private fun ConnectorOptions(state: CardExportState) {
    val haptics = rememberMeeshyHaptics()
    val template = state.format.template
    val offered = CardModels.model(state.format.model)?.offeredLinks ?: CardLinkId.entries
    ImagerStrip(
        listOf({
            TileRow {
                offered.forEach { id ->
                    CardTile(CardLabels.link(id), id == template.link, {
                        haptics.light()
                        state.format = state.format.dressed(template.with(link = id))
                    }) { ConnectorSketch(id, template.palette) }
                }
            }
        }),
    )
}

/** Le décor (#18673) : centrer, encadrer, signer — les mêmes briques qu'une maquette combine. */
@Composable
private fun DecorOptions(state: CardExportState, label: String) {
    val decor = state.format.decor
    fun set(next: CardDecor) { state.format = state.format.copy(decor = next) }
    val centred = decor.alignment == CardDecor.Alignment.CENTER
    ImagerStrip(
        ChipGroup(
            label, listOf(MeeshyChip(CardDecor.Alignment.CENTER, stringResource(R.string.export_card_decor_center))),
            if (centred) setOf(CardDecor.Alignment.CENTER) else emptySet(), MeeshyChipRowMode.Multiple,
        ) { set(decor.copy(alignment = if (centred) CardDecor.Alignment.START else it)) },
        oneOf(label, CardDecor.Frame.entries, decor.frame, { CardLabels.frame(it) }) { set(decor.copy(frame = it)) },
        oneOf(label, CardDecor.Ornament.entries, decor.ornament, { CardLabels.ornament(it) }) { set(decor.copy(ornament = it)) },
    )
}

/** Une puce par élément présent ; le dernier du corps ne se retire pas, et le dit. Puis le titre, la date, les heures. */
@Composable
private fun PartOptions(state: CardExportState, card: ImagerCard, label: String) {
    val last = stringResource(R.string.imager_parts_last)
    val offered = ImagerParts.offered(card.present)
    val chips = card.present.map { part ->
        val locked = part !in offered || ImagerParts.isLast(card.present, state.choices.hidden, part)
        MeeshyChip(part, CardLabels.element(part), isEnabled = !locked, hint = if (locked) last else null)
    }
    ImagerStrip(
        ChipGroup(label, chips, card.visible.toSet(), MeeshyChipRowMode.Multiple) { state.togglePart(card, it) },
        toggles(state, state.format.elementToggles(state.title != null, state.canSign), label),
    )
}

@Composable
private fun LanguageOptions(state: CardExportState, label: String) {
    val spoken = { code: String -> Locale.forLanguageTag(code).getDisplayLanguage(Locale.getDefault()).ifBlank { code.uppercase() } }
    val chips = listOf(MeeshyChip(AS_READ, stringResource(R.string.export_card_language_asRead))) +
        state.languages.map { MeeshyChip(it.code, spoken(it.code)) }
    ImagerStrip(ChipGroup(label, chips, setOf(state.exportLanguage ?: AS_READ)) { state.exportLanguage = it.takeIf { code -> code != AS_READ } })
}

@Composable
private fun PickOptions(state: CardExportState, card: ImagerCard) {
    val haptics = rememberMeeshyHaptics()
    val label = if (card.exclusive) stringResource(R.string.export_card_media_featured) else CardLabels.facet(ImagerFacet.PICK)
    ImagerStrip(
        listOf({
            TileRow(label) {
                card.visuals.forEachIndexed { index, visual ->
                    val chosen = if (card.exclusive) visual.media.id == card.featured else visual.kept
                    CardTile(stringResource(R.string.imager_visual_item, index + 1), chosen, {
                        haptics.light()
                        state.tapVisual(card, visual.media.id)
                    }, captioned = false) { VisualThumb(state.painted[visual.media.id], dimmed = !visual.kept) }
                }
            }
        }),
    )
}

@Composable
private fun LinkFormOptions(state: CardExportState, card: ImagerCard, label: String) {
    val link = card.link ?: return
    ImagerStrip(
        oneOf(label, link.forms, link.form, { CardLabels.linkForm(it) }) { state.format = state.format.copy(linkForm = it) },
        reframeChip(state, card, CardWebLink.MEDIA_ID),
    )
}

private const val AS_READ = ""
