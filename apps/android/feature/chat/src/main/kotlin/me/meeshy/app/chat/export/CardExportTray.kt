package me.meeshy.app.chat.export

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerFacets
import me.meeshy.sdk.model.imagine.ImagerSection
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowSemantics
import me.meeshy.ui.component.kit.MeeshyChipRowSize
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.ProvideMeeshyGlassTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val CHIPS_ROOM = 48.dp

/** La hauteur gardée aux réglages : la plus haute rangée, celle des maquettes, texte agrandi compris. */
@Composable
private fun optionsRoom(): Dp = 66.dp + with(LocalDensity.current) { 34.sp.toDp() }

/**
 * LE PLATEAU DE L'ATELIER (#25967) — de haut en bas : UNE rangée de réglages, les facettes de la section, les sections. La
 * zone garde sa hauteur d'une facette à l'autre : l'aperçu ne saute pas.
 */
@Composable
internal fun CardExportTray(state: CardExportState, card: ImagerCard, modelThumbs: CardModelThumbSource, preview: CardPreviewPlayer, modifier: Modifier = Modifier) {
    val facts = state.factsOf(card)
    val sections = ImagerFacets.sections(facts)
    val facet = state.facetShown(facts)
    val facets = sections.firstOrNull { it.section == facet.section }?.facets.orEmpty()
    ProvideMeeshyGlassTone(MeeshyGlassTone.Theme) {
        Column(
            modifier = modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(28.dp))
                .background(MeeshyTheme.tokens.surfaceFill)
                .padding(top = MeeshySpacing.sm),
        ) {
            OptionsZone(facet, optionsRoom() + if (facets.size > 1) 0.dp else CHIPS_ROOM) { shown -> ImagerOptions(shown, state, card, modelThumbs, preview) }
            if (facets.size > 1) FacetRow(facet, facets, state::open)
            SectionBar(facet.section, sections.map { it.section }) { state.enter(it, facts) }
        }
    }
}

@Composable
private fun OptionsZone(facet: ImagerFacet, room: Dp, options: @Composable (ImagerFacet) -> Unit) {
    val reduce = LocalReduceMotion.current
    AnimatedContent(
        targetState = facet,
        transitionSpec = {
            meeshyContentTransform(reduce, fadeIn(MeeshyMotion.springFast()) togetherWith fadeOut(MeeshyMotion.springFast()))
        },
        modifier = Modifier.fillMaxWidth().height(room),
        contentAlignment = Alignment.Center,
        label = "imagerOptions",
    ) { shown ->
        Box(Modifier.fillMaxWidth().height(room), contentAlignment = Alignment.Center) { options(shown) }
    }
}

@Composable
private fun FacetRow(facet: ImagerFacet, facets: List<ImagerFacet>, onOpen: (ImagerFacet) -> Unit) {
    MeeshyChipRow(
        chips = facets.map { MeeshyChip(it, CardLabels.facet(it)) },
        selection = setOf(facet),
        label = CardLabels.section(facet.section),
        onChange = { _, tapped -> onOpen(tapped) },
        semantics = MeeshyChipRowSemantics.Tabs,
        surface = MeeshyChipRowSurface.Theme,
        size = MeeshyChipRowSize.Compact,
        inset = MeeshySpacing.md,
        modifier = Modifier.heightIn(min = CHIPS_ROOM),
    )
}

@Composable
private fun SectionBar(current: ImagerSection, sections: List<ImagerSection>, onOpen: (ImagerSection) -> Unit) {
    Row(Modifier.fillMaxWidth().selectableGroup().padding(horizontal = MeeshySpacing.xs)) {
        sections.forEach { section -> SectionCell(section, section == current) { onOpen(section) } }
    }
}

@Composable
private fun RowScope.SectionCell(section: ImagerSection, selected: Boolean, onOpen: () -> Unit) {
    val tokens = MeeshyTheme.tokens
    val haptics = rememberMeeshyHaptics()
    val ink = if (selected) tokens.textPrimary else tokens.textSecondary
    Column(
        modifier = Modifier
            .weight(1f)
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(16.dp))
            .selectable(selected = selected, role = Role.Tab) { haptics.light(); onOpen() }
            .padding(vertical = MeeshySpacing.sm, horizontal = MeeshySpacing.xxs),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs, Alignment.CenterVertically),
    ) {
        Icon(glyphOf(section), contentDescription = null, tint = ink, modifier = Modifier.size(22.dp))
        Text(
            CardLabels.section(section), color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium),
        )
    }
}

private fun glyphOf(section: ImagerSection): ImageVector = when (section) {
    ImagerSection.STYLE -> MeeshyIcons.Palette
    ImagerSection.CONTENT -> MeeshyIcons.ListChecklist
    ImagerSection.MEDIA -> MeeshyIcons.PhotoLibrary
    ImagerSection.LINK -> MeeshyIcons.Link
    ImagerSection.FORMAT -> MeeshyIcons.Crop
}
