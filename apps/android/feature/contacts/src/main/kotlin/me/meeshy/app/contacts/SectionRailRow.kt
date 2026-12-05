package me.meeshy.app.contacts

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.rail.RailChoice
import me.meeshy.sdk.model.rail.RailSection
import me.meeshy.sdk.model.rail.SectionRail
import me.meeshy.sdk.model.rail.SectionRailState
import me.meeshy.ui.component.kit.MeeshyBadgeCount
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.theme.MeeshySpacing

/** Le rail résolu d'un écran et le geste qui change sa puce. */
internal class SectionRailHost(
    val state: SectionRailState<String>,
    val onSelect: (RailChoice<String>) -> Unit,
)

/**
 * La puce gardée par l'écran, et le rail que la règle pure [SectionRail] en tire. La sélection vit dans
 * `rememberSaveable` : gardée au retour dans la vue (son entrée de pile la conserve), remise à « Tout » à une
 * nouvelle ouverture, qui crée une entrée neuve (loi 10). Une section qui se vide rend la main à « Tout » ; une
 * recherche ne touche pas la sélection (loi 9).
 *
 * Toucher une puce remonte [list] en tête : la liste paresseuse garde sinon la ligne qu'elle montrait, et « Tout »
 * rendu après « En attente » laisserait les tuiles et « À répondre » au-dessus de l'écran — la liste d'iOS, elle,
 * repart du haut. La remontée part APRÈS la recomposition qui pose les sections choisies : partie dans le toucher,
 * elle se mesurait sur l'ancienne liste, et la liste retrouvait ensuite « En attente » par sa clé.
 */
@Composable
internal fun rememberSectionRail(
    sections: List<RailSection<String>>,
    isSearching: Boolean,
    list: LazyListState? = null,
): SectionRailHost {
    var saved by rememberSaveable { mutableStateOf<String?>(null) }
    var touches by remember { mutableIntStateOf(0) }
    val selected: RailChoice<String> = saved?.let { RailChoice.Section(it) } ?: RailChoice.All
    val settled = SectionRail.settle(sections, selected, isSearching)
    LaunchedEffect(settled) { saved = settled.keyOrNull() }
    LaunchedEffect(touches) { if (touches > 0) list?.scrollToItem(0) }
    return SectionRailHost(
        state = SectionRail.resolve(sections, selected, isSearching),
        onSelect = { choice ->
            saved = choice.keyOrNull()
            touches += 1
        },
    )
}

private fun RailChoice<String>.keyOrNull(): String? = when (this) {
    RailChoice.All -> null
    is RailChoice.Section -> key
}

/**
 * Le rail de sections d'une vue complexe (planche `vues-complexes-vue-finale.md`, lois 1 à 15) : la rangée de puces du
 * kit, choix unique, qui défile, sur la surface du thème. « Tout » d'abord, puis une puce par section non vide, dans
 * l'ordre de la liste, son compte après le libellé (« À répondre · 2 », « 99+ » au-delà, le vrai nombre lu). Sans
 * rail résolu, rien ne se dessine.
 */
@Composable
internal fun SectionRailRow(
    rail: SectionRailHost,
    title: @Composable (key: String) -> String,
    modifier: Modifier = Modifier,
) {
    val state = rail.state
    if (!state.showsRail) return
    val chips = ArrayList<MeeshyChip<RailChoice<String>>>(state.sections.size + 1)
    chips.add(MeeshyChip<RailChoice<String>>(id = RailChoice.All, title = stringResource(R.string.contacts_rail_all)))
    for (section in state.sections) {
        val name = title(section.key)
        val count = section.count
        val shown = count?.let { MeeshyBadgeCount.text(it) }
        chips.add(
            MeeshyChip<RailChoice<String>>(
                id = RailChoice.Section(section.key),
                title = if (shown == null) name else stringResource(R.string.contacts_rail_chip_count, name, shown),
                accessibilityLabel = count?.let { stringResource(R.string.contacts_rail_chip_a11y, name, MeeshyBadgeCount.spoken(it)) },
            ),
        )
    }
    val onSelect = rail.onSelect
    MeeshyChipRow(
        chips = chips,
        selection = setOf(state.active),
        label = stringResource(R.string.contacts_rail_label),
        onChange = { _, tapped -> onSelect(tapped) },
        modifier = modifier.fillMaxWidth().testTag(SectionRailTags.RAIL),
        mode = MeeshyChipRowMode.Single,
        layout = MeeshyChipRowLayout.Scroll,
        surface = MeeshyChipRowSurface.Theme,
        inset = MeeshySpacing.lg,
    )
}

/** Les étiquettes de test du rail de sections. */
internal object SectionRailTags {
    const val RAIL: String = "section-rail"
}
