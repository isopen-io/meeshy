package me.meeshy.ui.sticker

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.sticker.StickerFlatChip
import me.meeshy.sdk.model.sticker.StickerFlatShelf
import me.meeshy.sdk.model.sticker.StickerKind
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.ui.R
import me.meeshy.ui.component.BrandLogo
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyGradients
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Les stickers, une seule vue à plat** (#23116, `StickerPickerView` d'iOS) — poignée exclue, chaque hôte pose la sienne :
 * une rangée de puces (Favoris · Récents · Normal · Instant · Duo), une recherche en tête, une grille rangée par intention,
 * les constructions sous leur puce, la Boutique au bout de la liste. Une puce sans contenu n'existe pas ; en changer repart
 * du haut. La [destination] décide ce que devient un choix ; poser alimente les récents.
 *
 * [embedded] : la vue vit dans un panneau qui a son fond, son nom, sa fermeture et son onglet Emoji ; elle n'en pose pas
 * d'autres. [search] : la recherche de ce panneau (#26246), la vue n'a alors pas de champ à elle.
 *
 * [accent] est l'accent du contexte (celui de la conversation, passé en paramètre — jamais calculé ici).
 */
@Composable
public fun StickerSheet(
    capabilities: StickerCapabilities,
    usage: StickerUsageStore,
    destination: StickerPlacementDestination,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    accountId: String? = null,
    accent: Color = MeeshyPalette.Indigo500,
    embedded: Boolean = false,
    search: ComposerPanelPageSearch? = null,
) {
    remember(accountId) { usage.adopt(accountId) }
    val haptics = rememberMeeshyHaptics()
    val recents by usage.recents.collectAsState()
    val favorites by usage.favorites.collectAsState()
    val actions = remember(usage, destination, haptics) {
        StickerCellActions(
            onPick = { entry ->
                usage.noteUse(entry)
                destination.place(StickerSheetChoice.from(entry))
                onDismiss()
            },
            isFavorite = usage::isFavorite,
            onToggleFavorite = usage::toggleFavorite,
            haptics = haptics,
        )
    }
    val picker = remember(actions) { stickerSheetPicker(usage, destination, onDismiss, actions) }
    val shelf = remember(capabilities.hasMee, capabilities.construction?.instants, capabilities.installedPacks, capabilities.posesPacks) {
        capabilities.shelf()
    }
    val view = StickerFlatView(
        capabilities = capabilities,
        shelf = shelf,
        favorites = favorites.filter(capabilities::knows),
        recents = recents.filter(capabilities::knows),
        searchedFavorites = favorites,
        searchedRecents = recents,
        smileys = !embedded && capabilities.emojiCategories.isNotEmpty(),
        actions = actions,
        accent = accent,
        input = rememberStickerInstantInput(capabilities.construction),
        sceneInput = rememberStickerSceneInput(),
    )

    Column(
        modifier = modifier
            .fillMaxSize()
            .then(if (embedded) Modifier else Modifier.background(MeeshyGradients.mainBackground(MeeshyTheme.isDark))),
    ) {
        if (!embedded) StickerSheetHeader(onDismiss)
        CompositionLocalProvider(LocalStickerSheetPicker provides picker) { StickerFlatHost(view, search) }
    }
}

/** Ce que la vue à plat montre, une fois ses sources réunies. */
internal class StickerFlatView(
    val capabilities: StickerCapabilities,
    val shelf: StickerFlatShelf,
    val favorites: List<StickerUsageEntry>,
    val recents: List<StickerUsageEntry>,
    /** Ce que la recherche parcourt : elle dessine elle-même ce qu'elle trouve, sans [StickerCapabilities.entryContent] (iOS `usedStickers`). */
    val searchedFavorites: List<StickerUsageEntry>,
    val searchedRecents: List<StickerUsageEntry>,
    val smileys: Boolean,
    val actions: StickerCellActions,
    val accent: Color,
    val input: StickerInstantInput,
    val sceneInput: StickerSceneInput,
) {
    val offered: List<StickerFlatChip> = StickerFlatChip.offered(
        favorites = favorites.isNotEmpty(),
        recents = recents.isNotEmpty(),
        kinds = shelf.kinds +
            (if (capabilities.construction != null) setOf(StickerKind.INSTANT) else emptySet()) +
            (if (capabilities.construction?.library != null) setOf(StickerKind.NORMAL) else emptySet()),
        smileys = smileys,
        gif = capabilities.gif != null,
        scene = capabilities.scene != null,
    )
}

private fun StickerCapabilities.shelf(): StickerFlatShelf = StickerFlatShelf.assembled(
    hasMee = hasMee,
    hasInstants = construction?.instants == true,
    installed = installedPacks,
    posesPacks = posesPacks,
)

/** Les puces, la recherche et ce que la puce montre ; ou la Boutique, ouverte depuis le bout de la liste. */
@Composable
private fun StickerFlatHost(view: StickerFlatView, search: ComposerPanelPageSearch?) {
    var chosen by rememberSaveable { mutableStateOf(StickerFlatChip.opening(view.offered)) }
    var before by remember { mutableStateOf(view.offered) }
    var shopOpen by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(view.offered) {
        chosen = StickerFlatChip.kept(chosen, before, view.offered) ?: StickerFlatChip.opening(view.offered)
        before = view.offered
    }
    val current = StickerFlatChip.resolved(chosen, view.offered)
    val shop = view.capabilities.shop.takeIf { shopOpen }
    val openShop: (() -> Unit)? = view.capabilities.shop?.let { { shopOpen = true } }
    val onScene = current in SCENE_CHIPS && shop == null
    val onGif = current == StickerFlatChip.GIF && shop == null && search?.isEverywhere() != true
    val prompt = if (onGif) StickerGifShelf.SEARCH_PROMPT else stringResource(R.string.sticker_flat_search_prompt)
    BackHandler(enabled = shop != null) { shopOpen = false }
    DisposableEffect(search, onGif) {
        search?.onPrompt?.invoke(StickerGifShelf.SEARCH_PROMPT.takeIf { onGif })
        onDispose { search?.onPrompt?.invoke(null) }
    }

    Column(Modifier.fillMaxSize()) {
        if (view.offered.size > 1) {
            StickerFlatChips(view.offered, current.takeUnless { shop != null || search?.isEverywhere() == true }) {
                chosen = it
                shopOpen = false
                search?.onEverywhere?.invoke(false)
            }
        }
        if (shop != null) StickerShopHeader { shopOpen = false }
        if (search == null && shop == null && !onScene) {
            StickerSearchField(query, { query = it }, Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs), prompt)
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                onGif && current != null -> StickerFlatPage(view, current, openShop, search?.text?.invoke() ?: query)
                onScene && current != null -> StickerFlatPage(view, current, openShop)
                search != null && search.text().isNotBlank() -> StickerPanelSearchPage(view, current, shop, search, openShop)
                shop != null -> shop()
                query.isNotBlank() -> StickerFlatSearchPage(view, query, openShop)
                current != null -> StickerFlatPage(view, current, openShop)
            }
        }
    }
}

private fun stickerSheetPicker(
    usage: StickerUsageStore,
    destination: StickerPlacementDestination,
    onDismiss: () -> Unit,
    actions: StickerCellActions,
) = StickerSheetPicker(
    pick = { choice ->
        choice.usageEntry?.let(usage::noteUse)
        destination.place(choice)
        onDismiss()
    },
    actions = actions,
)

@Composable
private fun StickerSheetHeader(onDismiss: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        BrandLogo(size = 28.dp)
        Text(
            text = stringResource(R.string.story_sticker_title),
            color = MeeshyTheme.tokens.textPrimary,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onDismiss, modifier = Modifier.size(48.dp)) {
            Icon(
                Icons.Filled.Close,
                contentDescription = stringResource(R.string.sticker_sheet_close),
                tint = MeeshyTheme.tokens.textSecondary,
            )
        }
    }
}
