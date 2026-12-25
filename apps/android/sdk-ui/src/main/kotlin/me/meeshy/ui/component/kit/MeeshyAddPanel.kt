package me.meeshy.ui.component.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Le panneau d'ajout (K56)** — planche `panneau-d-ajout-vue-finale`, loi 1 : UN panneau, deux présentations. Sous la barre
 * de saisie, à la place du clavier ([MeeshyAddPanelPresentation.Embedded]) ; ou en feuille sur une scène, avec un titre et le
 * verbe de l'hôte ([MeeshyAddPanelPresentation.Sheet]).
 *
 * De haut en bas : l'en-tête de l'hôte (sa poignée), en feuille le titre, le verbe de l'hôte quand il en passe un, les
 * filtres de l'onglet courant (K04), les pages qui se balayent avec la poignée de défilement rapide d'une liste longue dans
 * leur marge droite, puis la rangée des onglets EN BAS (K04, rôle onglets). Un seul onglet : la page seule.
 *
 * Agnostique : l'hôte passe les onglets qu'il sert (une porte fermée n'a pas d'onglet), les mots déjà traduits, les filtres
 * et les repères de chaque onglet, et construit les pages. Le panneau garde l'onglet courant et les pages visitées ; une
 * page lourde attend sa première visite, ou d'être la voisine d'un panneau posé ([MeeshyAddPanelRule]). Chaque changement
 * d'onglet, au toucher comme au balayage, est dit à l'hôte par [onSelectionChange].
 *
 * [tabsShare] : la part que garde la rangée d'onglets (1 entière, 0 retirée), lue sans recomposer ; les pages restent montées
 * (l'onglet en entier, #26155). Quand l'hôte passe un [header], il reçoit la recherche et les filtres de l'onglet courant et
 * les pose lui-même, à la place du nom (#26178). [search] : les onglets qui savent chercher ; leur champ s'ouvre au-dessus des
 * filtres quand le panneau dépasse sa hauteur d'ouverture, lue dans [searchRoom] (#26246). [request] : l'onglet que l'hôte
 * demande, panneau déjà ouvert (#26281).
 *
 * Pendant iOS : `MeeshyAddPanel`.
 */
@Composable
public fun <T> MeeshyAddPanel(
    label: String,
    tabsLabel: String,
    tabs: List<MeeshyAddPanelTab<T>>,
    modifier: Modifier = Modifier,
    presentation: MeeshyAddPanelPresentation = MeeshyAddPanelPresentation.Embedded,
    initialTab: T? = null,
    title: String? = null,
    tabsShare: () -> Float = { 1f },
    verb: MeeshyAddPanelVerb? = null,
    surface: MeeshyChipRowSurface = MeeshyChipRowSurface.Theme,
    tint: Color = MeeshyPalette.Indigo500,
    filters: Map<T, MeeshyAddPanelFilters> = emptyMap(),
    marks: Map<T, MeeshyAddPanelMarks> = emptyMap(),
    onSelectionChange: (T) -> Unit = {},
    search: Map<T, MeeshyAddPanelSearch> = emptyMap(),
    searchRoom: MeeshyAddPanelRoom? = null,
    request: MeeshyAddPanelRequest<T>? = null,
    header: (@Composable (search: (@Composable () -> Unit)?, filters: (@Composable () -> Unit)?) -> Unit)? = null,
    page: @Composable (T) -> Unit,
) {
    assert(label.isNotEmpty()) { "MeeshyAddPanel : le nom du panneau est obligatoire et non vide" }
    val order = tabs.map { it.id }
    var chosen by remember { mutableStateOf(initialTab) }
    var visited by remember { mutableStateOf(emptySet<T>()) }
    var settled by remember { mutableStateOf(false) }
    val current = MeeshyAddPanelRule.current(chosen, order)
    val latestCurrent by rememberUpdatedState(current)
    val latestOrder by rememberUpdatedState(order)
    val latestOnSelectionChange by rememberUpdatedState(onSelectionChange)
    val select: (T) -> Unit = remember {
        { tab ->
            if (tab != latestCurrent && tab in latestOrder) {
                visited = visited + tab
                chosen = tab
                latestOnSelectionChange(tab)
            }
        }
    }
    LaunchedEffect(request) { request?.let { select(it.tab) } }
    val band = remember { MeeshyAddPanelBand() }
    val density = LocalDensity.current.density
    LaunchedEffect(Unit) {
        withFrameNanos { }
        settled = true
    }

    Column(
        modifier = modifier.fillMaxSize().semantics {
            contentDescription = label
            isTraversalGroup = true
        },
    ) {
        val served = current?.let { filters[it] }?.takeIf { it.chips.isNotEmpty() || it.trailing != null }
        val row = served?.let { filtersSlot(current, it, surface, padded = header == null) { height -> band.filters = height } }
        val field = current?.let { search[it] }?.let { shown ->
            searchSlot(current, shown, searchRoom, { band.heightDp(density, filtered = served != null) }, surface)
        }
        header?.invoke(field, row)
        SheetBar(presentation = presentation, title = title, verb = verb, tint = tint)
        if (header == null) {
            field?.invoke()
            row?.invoke()
        }
        if (tabs.isNotEmpty() && current != null) {
            Pages(
                tabs = tabs,
                current = current,
                visited = visited,
                settled = settled,
                marks = marks,
                tint = tint,
                onSettled = select,
                page = page,
                modifier = Modifier.weight(1f).fillMaxWidth(),
            )
        }
        if (MeeshyAddPanelRule.showsTabRow(tabs.size) && current != null) {
            TabsRow(tabs, current, tabsLabel, surface, select, Modifier.collapsing(tabsShare).onSizeChanged { band.tabs = it.height })
        }
    }
}

/** L'onglet demandé par l'hôte. Chaque demande est un objet neuf : redemander le même onglet y ramène. */
@Stable
public class MeeshyAddPanelRequest<T>(public val tab: T)

/** Les deux rangées de puces du panneau : ce qui n'est pas la liste, en pixels. */
@Stable
private class MeeshyAddPanelBand {
    var filters by mutableIntStateOf(0)
    var tabs by mutableIntStateOf(0)

    fun heightDp(density: Float, filtered: Boolean): Float = ((if (filtered) filters else 0) + tabs) / density
}

/** Les rangées de tête, prêtes à poser par le panneau ou par la poignée de l'hôte ; chacune repart de zéro à chaque onglet. */
private fun <T> filtersSlot(
    tab: T,
    served: MeeshyAddPanelFilters,
    surface: MeeshyChipRowSurface,
    padded: Boolean,
    onHeight: (Int) -> Unit,
): @Composable () -> Unit = { key(tab) { FiltersRow(served, surface, padded, Modifier.onSizeChanged { onHeight(it.height) }) } }

private fun <T> searchSlot(
    tab: T,
    served: MeeshyAddPanelSearch,
    room: MeeshyAddPanelRoom?,
    bandDp: () -> Float,
    surface: MeeshyChipRowSurface,
): @Composable () -> Unit = { key(tab) { MeeshyAddPanelSearchField(served, room, bandDp, surface) } }

@Composable
private fun <T> TabsRow(
    tabs: List<MeeshyAddPanelTab<T>>,
    current: T,
    label: String,
    surface: MeeshyChipRowSurface,
    onSelect: (T) -> Unit,
    modifier: Modifier,
) {
    MeeshyChipRow(
        chips = tabs.map { it.chip },
        selection = setOf(current),
        label = label,
        onChange = { _, tapped -> onSelect(tapped) },
        semantics = MeeshyChipRowSemantics.Tabs,
        glidingSelection = MeeshyAddPanelRule.selectionGlides(MeeshyAddPanelRow.Tabs),
        surface = surface,
        size = MeeshyChipRowSize.Compact,
        inset = MeeshySpacing.md,
        modifier = Modifier.fillMaxWidth().then(modifier).padding(top = MeeshySpacing.xsPlus, bottom = MeeshySpacing.xs),
    )
}

@Composable
private fun FiltersRow(served: MeeshyAddPanelFilters, surface: MeeshyChipRowSurface, padded: Boolean, modifier: Modifier) {
    Row(
        modifier.fillMaxWidth().padding(top = if (padded) MeeshySpacing.sm else 0.dp, bottom = if (padded) MeeshySpacing.md else 0.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (served.chips.isEmpty()) {
            Spacer(Modifier.weight(1f))
        } else {
            MeeshyChipRow(
                chips = served.chips,
                selection = served.selection,
                label = served.label,
                onChange = served.onChange,
                mode = served.mode,
                surface = surface,
                size = MeeshyChipRowSize.Compact,
                inset = MeeshySpacing.md,
                onAction = served.onAction,
                glidingSelection = MeeshyAddPanelRule.selectionGlides(MeeshyAddPanelRow.Filters),
                modifier = Modifier.weight(1f),
            )
        }
        served.trailing?.invoke()
    }
}

/** En feuille, le titre ; le verbe de l'hôte dès qu'il en passe un ([MeeshyAddPanelRule.showsVerb]). */
@Composable
private fun SheetBar(presentation: MeeshyAddPanelPresentation, title: String?, verb: MeeshyAddPanelVerb?, tint: Color) {
    val showsVerb = MeeshyAddPanelRule.showsVerb(presentation, hasVerb = verb != null)
    val shownTitle = title?.takeIf { presentation == MeeshyAddPanelPresentation.Sheet }
    if (shownTitle == null && !showsVerb) return
    Row(
        modifier = Modifier.fillMaxWidth().padding(
            horizontal = MeeshySpacing.lg,
            vertical = if (presentation == MeeshyAddPanelPresentation.Sheet) MeeshySpacing.sm else MeeshySpacing.xs,
        ),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (shownTitle != null) {
            Text(
                text = shownTitle,
                color = MeeshyTheme.tokens.textPrimary,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() },
            )
        }
        Spacer(Modifier.weight(1f))
        if (showsVerb && verb != null) {
            MeeshyButton(
                title = verb.title,
                onClick = verb.perform,
                size = MeeshyButtonSize.S36,
                tint = tint,
                enabled = verb.isEnabled,
            )
        }
    }
}

/**
 * Les pages qui se balayent : le balayage qui se pose choisit l'onglet ([onSettled]), et l'onglet choisi ailleurs (la
 * rangée du bas) amène sa page — d'un coup sous « réduire les animations ». La voisine est composée d'avance pour que le
 * doigt la trouve ; une page lourde n'y est construite que selon [MeeshyAddPanelRule.isMounted].
 */
@Composable
private fun <T> Pages(
    tabs: List<MeeshyAddPanelTab<T>>,
    current: T,
    visited: Set<T>,
    settled: Boolean,
    marks: Map<T, MeeshyAddPanelMarks>,
    tint: Color,
    onSettled: (T) -> Unit,
    page: @Composable (T) -> Unit,
    modifier: Modifier,
) {
    val order = tabs.map { it.id }
    val currentIndex = order.indexOf(current).coerceAtLeast(0)
    val pager = rememberPagerState(initialPage = currentIndex) { tabs.size }
    val reduceMotion = LocalReduceMotion.current
    val latestOrder by rememberUpdatedState(order)
    val latestOnSettled by rememberUpdatedState(onSettled)
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { index -> latestOrder.getOrNull(index)?.let { latestOnSettled(it) } }
    }
    LaunchedEffect(currentIndex, tabs.size) {
        if (pager.currentPage == currentIndex && pager.currentPageOffsetFraction == 0f) return@LaunchedEffect
        if (reduceMotion) pager.scrollToPage(currentIndex) else pager.animateScrollToPage(currentIndex)
    }
    HorizontalPager(
        state = pager,
        modifier = modifier,
        beyondViewportPageCount = 1,
        verticalAlignment = Alignment.Top,
    ) { index ->
        val tab = tabs[index]
        Row(Modifier.fillMaxSize()) {
            Box(Modifier.weight(1f).fillMaxHeight()) {
                val mounted = MeeshyAddPanelRule.isMounted(
                    tab = tab.id,
                    current = current,
                    visited = visited,
                    settled = settled,
                    order = order,
                    defersMount = tab.defersMount,
                )
                if (mounted) page(tab.id)
            }
            marks[tab.id]?.let { served ->
                MeeshyAddPanelScroller(
                    marks = served,
                    tint = tint,
                    modifier = Modifier
                        .width(MeeshyAddPanelScrollRule.TOUCH_WIDTH_DP.dp)
                        .fillMaxHeight()
                        .padding(vertical = MeeshySpacing.sm),
                )
            }
        }
    }
}
