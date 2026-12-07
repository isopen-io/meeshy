package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.friend.FriendsOrderChoice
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
 * [openOn] (#22022) : la vue s'ouvre sur cette section. Sa puce devient active dès qu'elle paraît dans le rail
 * ([SectionRail.opening]) — pas avant : pendant le chargement la section est vide et « Tout » tient. Elle n'est posée
 * qu'UNE fois par ouverture (gardée elle aussi dans `rememberSaveable`, donc ni rejouée au retour ni après une
 * rotation), et un choix de l'utilisateur l'annule.
 */
@Composable
internal fun rememberSectionRail(
    sections: List<RailSection<String>>,
    isSearching: Boolean,
    openOn: String? = null,
): SectionRailHost {
    var saved by rememberSaveable { mutableStateOf<String?>(null) }
    var opening by rememberSaveable { mutableStateOf(openOn) }
    val openedNow = opening?.let { SectionRail.opening(sections, it, isSearching) }
    val selected: RailChoice<String> = openedNow ?: saved?.let { RailChoice.Section(it) } ?: RailChoice.All
    val settled = SectionRail.settle(sections, selected, isSearching)
    LaunchedEffect(settled, openedNow) {
        if (openedNow != null) opening = null
        saved = settled.keyOrNull()
    }
    return SectionRailHost(
        state = SectionRail.resolve(sections, selected, isSearching),
        onSelect = { choice ->
            opening = null
            saved = choice.keyOrNull()
        },
    )
}

private fun RailChoice<String>.keyOrNull(): String? = when (this) {
    RailChoice.All -> null
    is RailChoice.Section -> key
}

/** Une puce du rail : le bouton « Classer » en tête (vue Amis v3, L1), ou le choix d'une section. */
private sealed interface RailChipId {
    data object Order : RailChipId

    data class Choice(val choice: RailChoice<String>) : RailChipId
}

/**
 * Le rail de sections d'une vue complexe (planche `vues-complexes-vue-finale.md`, lois 1 à 15) : la rangée de puces du
 * kit, choix unique, qui défile, sur la surface du thème. « Tout » d'abord, puis une puce par section non vide, dans
 * l'ordre de la liste, son compte après le libellé (« À répondre · 2 », « 99+ » au-delà, le vrai nombre lu). Sans
 * rail résolu, rien ne se dessine.
 *
 * [order] (vue Amis v3, L1) : mes amis se classent — la PREMIÈRE puce du rail est alors le bouton « Classer », qui ouvre
 * son menu ([FriendsOrderMenu]) sans jamais entrer dans la sélection. Sans rail résolu, « Classer » tient une rangée à
 * lui ([FriendsOrderRow]).
 */
@Composable
internal fun SectionRailRow(
    rail: SectionRailHost,
    title: @Composable (key: String) -> String,
    modifier: Modifier = Modifier,
    order: FriendsListing? = null,
    onOrderChange: (FriendsOrderChoice) -> Unit = {},
) {
    val state = rail.state
    if (!state.showsRail) {
        if (order != null) FriendsOrderRow(listing = order, onChange = onOrderChange, modifier = modifier)
        return
    }
    val chips = ArrayList<MeeshyChip<RailChipId>>(state.sections.size + 2)
    if (order != null) chips.add(friendsOrderChip<RailChipId>(id = RailChipId.Order, choice = order.choice))
    chips.add(MeeshyChip<RailChipId>(id = RailChipId.Choice(RailChoice.All), title = stringResource(R.string.contacts_rail_all)))
    for (section in state.sections) {
        val name = title(section.key)
        val count = section.count
        val shown = count?.let { MeeshyBadgeCount.text(it) }
        chips.add(
            MeeshyChip<RailChipId>(
                id = RailChipId.Choice(RailChoice.Section(section.key)),
                title = if (shown == null) name else stringResource(R.string.contacts_rail_chip_count, name, shown),
                accessibilityLabel = count?.let { stringResource(R.string.contacts_rail_chip_a11y, name, MeeshyBadgeCount.spoken(it)) },
            ),
        )
    }
    val onSelect = rail.onSelect
    var menuOpen by remember { mutableStateOf(false) }
    Box(modifier = modifier.fillMaxWidth()) {
        MeeshyChipRow(
            chips = chips,
            selection = setOf<RailChipId>(RailChipId.Choice(state.active)),
            label = stringResource(R.string.contacts_rail_label),
            onChange = { _, tapped -> if (tapped is RailChipId.Choice) onSelect(tapped.choice) },
            modifier = Modifier.fillMaxWidth().testTag(SectionRailTags.RAIL),
            mode = MeeshyChipRowMode.Single,
            layout = MeeshyChipRowLayout.Scroll,
            surface = MeeshyChipRowSurface.Theme,
            inset = MeeshySpacing.lg,
            onAction = { tapped -> if (tapped == RailChipId.Order) menuOpen = true },
        )
        if (order != null) FriendsOrderMenu(menuOpen, order.choice, order.available, onOrderChange) { menuOpen = false }
    }
}

/** Les étiquettes de test du rail de sections. */
internal object SectionRailTags {
    const val RAIL: String = "section-rail"
}
