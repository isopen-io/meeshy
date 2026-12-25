package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.core.kernel.screen.KernelBack
import me.meeshy.core.kernel.screen.KernelEntryTouch
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelDoorState
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelFeed
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelSelection
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.composer.ComposerConfirmationDialog
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que l'accueil lit du coffre : rien de plus que ce qu'il montre, pour qu'il se recompose peu. */
internal data class KernelHomeFacts(
    val library: KernelLibraryState,
    val readable: Set<KernelCategory>,
    val recentFolders: List<KernelCategory>,
    val decodeKey: String,
    val lockInfo: KernelLockInfo,
    val isWorking: Boolean,
    val statusReads: Int,
    /** Les dossiers dont des ajouts illisibles peuvent se retirer (#25158). */
    val discardable: Set<KernelCategory> = emptySet(),
    val door: KernelDoorState = KernelDoorState(),
)

/** Les gestes de l'accueil, rendus à l'écran racine qui tient le coffre. */
internal class KernelHomeActions(
    val decodeEverything: suspend () -> Unit,
    val read: suspend (KernelEntry, (Double) -> Unit) -> ByteArray?,
    val unlockCategory: suspend (String, KernelCategory) -> KernelUnlockOutcome?,
    val delete: (List<KernelEntry>) -> Unit,
    val categoryEntered: (KernelCategory) -> Unit,
    val categoryLeft: (KernelCategory) -> Unit,
    val openSettings: () -> Unit,
    val exit: () -> Unit,
    val discardUnreadable: (KernelCategory) -> Unit = {},
)

/**
 * K2 / N7, miroir de `KernelHomeView` d'iOS (#23820, #23821, #23824) : des puces qui FILTRENT un seul contenu —
 * « Récents », toutes les photos et vidéos des dossiers ouverts par le code du Kernel, servies sans fin, puis un type —,
 * « Réglages » épinglée au bout de la rangée (N12), et « Sortir ». Tout ce que le code ouvre se déchiffre d'un coup : passer d'une puce à l'autre ne relit rien. Un appui
 * long ouvre la sélection multiple, dans Récents comme dans chaque dossier ; une coche survit au changement de puce.
 */
@Composable
internal fun KernelHome(facts: KernelHomeFacts, thumbnails: KernelThumbnails, actions: KernelHomeActions) {
    val haptics = rememberMeeshyHaptics()
    var shown by rememberSaveable { mutableStateOf(KernelHomeChip.HOME) }
    var selection by remember { mutableStateOf(KernelSelection()) }
    var viewing by remember { mutableStateOf<KernelEntry?>(null) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var swept by remember { mutableStateOf<KernelEntry?>(null) }
    LaunchedEffect(facts.decodeKey) { actions.decodeEverything() }
    val back = KernelBack.resolve(selecting = selection.isActive, shown = shown)
    BackHandler(enabled = back != KernelBack.CLOSE) {
        if (back == KernelBack.END_SELECTION) selection = selection.end() else shown = KernelHomeChip.HOME
    }

    val listed = KernelCategory.entries.flatMap { facts.library.entries[it].orEmpty() }
    val touch: (KernelEntry) -> Unit = { entry ->
        when (KernelEntryTouch.resolve(picking = false, selecting = selection.isActive)) {
            KernelEntryTouch.TOGGLE -> selection = selection.toggle(entry.id)
            KernelEntryTouch.VIEW, KernelEntryTouch.PREVIEW_TO_SEND -> viewing = entry
        }
    }
    val hold: (KernelEntry) -> Unit = { entry ->
        haptics.medium()
        selection = selection.begin(entry.id)
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            HomeChips(shown, onShow = { shown = it }, onSettings = actions.openSettings)
            Box(modifier = Modifier.weight(1f)) {
                val folder = shown.folder
                if (folder == null) {
                    RecentsFeed(facts, selection, thumbnails, touch, hold)
                } else {
                    CategoryContent(folder, facts, selection, thumbnails, actions, touch, hold, onSweep = { swept = it }, onBack = { shown = KernelHomeChip.HOME })
                }
            }
            if (selection.isActive) {
                SelectionBar(
                    count = selection.ids.size,
                    onCancel = { selection = selection.end() },
                    onDelete = { confirmingDelete = true },
                )
            } else {
                MeeshyButton(
                    title = stringResource(R.string.kernel_home_exit),
                    onClick = actions.exit,
                    kind = MeeshyButtonKind.Text,
                    modifier = Modifier.align(Alignment.CenterHorizontally).navigationBarsPadding().padding(bottom = MeeshySpacing.sm),
                )
            }
        }
        viewing?.let { entry -> KernelViewer(entry, actions.read, onClose = { viewing = null }) }
    }

    if (confirmingDelete) {
        DeleteQuestion(
            count = selection.ids.size,
            onDelete = {
                val picked = selection.picked(listed)
                confirmingDelete = false
                selection = selection.end()
                actions.delete(picked)
            },
            onDismiss = { confirmingDelete = false },
        )
    }
    swept?.let { entry ->
        DeleteQuestion(
            count = 1,
            onDelete = {
                swept = null
                actions.delete(listOf(entry))
            },
            onDismiss = { swept = null },
        )
    }
}

@Composable
private fun DeleteQuestion(count: Int, onDelete: () -> Unit, onDismiss: () -> Unit) {
    ComposerConfirmationDialog(
        title = pluralStringResource(R.plurals.kernel_selection_deleteQuestion, count, count),
        destructiveLabel = stringResource(R.string.kernel_delete),
        onDestructive = onDelete,
        safeLabel = stringResource(R.string.kernel_selection_cancel),
        onSafe = onDismiss,
        onDismissRequest = onDismiss,
    )
}

/** Les puces qui filtrent défilent ; « Réglages », épinglée au bout, ouvre les réglages (miroir de `KernelHomeChipsBar`). */
@Composable
private fun HomeChips(shown: KernelHomeChip, onShow: (KernelHomeChip) -> Unit, onSettings: () -> Unit) {
    val chips = KernelHomeChip.scrolling.map { MeeshyChip(id = it, title = chipTitle(it)) }
    val pinned = KernelHomeChip.pinned.map { MeeshyChip(id = it, title = chipTitle(it)) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.lg),
    ) {
        MeeshyChipRow(
            chips = chips,
            selection = setOf(shown),
            label = stringResource(R.string.kernel_home_chips),
            onChange = { _, tapped -> if (tapped.filters) onShow(tapped) },
            surface = MeeshyChipRowSurface.Theme,
            inset = MeeshySpacing.lg,
            modifier = Modifier.weight(1f),
        )
        MeeshyChipRow(
            chips = pinned,
            selection = emptySet(),
            label = stringResource(R.string.kernel_home_settings),
            onChange = { _, _ -> },
            mode = MeeshyChipRowMode.Actions,
            layout = MeeshyChipRowLayout.Wrap,
            surface = MeeshyChipRowSurface.Theme,
            onAction = { onSettings() },
            modifier = Modifier.padding(end = MeeshySpacing.lg),
        )
    }
}

@Composable
private fun chipTitle(chip: KernelHomeChip): String = when (val folder = chip.folder) {
    null -> stringResource(if (chip == KernelHomeChip.SETTINGS) R.string.kernel_home_settings else R.string.kernel_home_recents)
    else -> categoryTitle(folder)
}

/** Récents (#23820) : tout ce qui est déchiffré, du plus récent au plus ancien, servi par pages au défilement. */
@Composable
private fun RecentsFeed(
    facts: KernelHomeFacts,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
) {
    var window by remember { mutableIntStateOf(KernelFeed.PAGE_SIZE) }
    val entries = KernelFeed.merged(facts.recentFolders.map { facts.library.entries[it].orEmpty() })
    val waiting = facts.recentFolders.any { facts.library.entries[it] == null || it in facts.library.listing }
    when {
        entries.isEmpty() && waiting -> KernelTilePlaceholders()
        entries.isEmpty() -> KernelEmptyFolder()
        else -> KernelEntryGrid(
            entries = entries.take(window),
            selection = selection,
            thumbnails = thumbnails,
            onTouch = onTouch,
            onHold = onHold,
            onReachEnd = { window = KernelFeed.extended(window, entries.size) },
        )
    }
}

/** N8 / N9 — un type : grille (images, vidéos) ou liste (documents, musique) ; un dossier à code propre demande son code. */
@Composable
private fun CategoryContent(
    category: KernelCategory,
    facts: KernelHomeFacts,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    actions: KernelHomeActions,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onSweep: (KernelEntry) -> Unit,
    onBack: () -> Unit,
) {
    DisposableEffect(category) {
        actions.categoryEntered(category)
        onDispose { actions.categoryLeft(category) }
    }
    if (category !in facts.readable) {
        return KernelUnlockGate(
            info = facts.lockInfo,
            statusReads = facts.statusReads,
            isWorking = facts.isWorking,
            createdWhileLeaving = false,
            creationUnconfirmed = false,
            onUnlock = { code -> actions.unlockCategory(code, category) },
            onCancel = onBack,
            door = facts.door,
            category = category,
        )
    }
    val unreadable = facts.library.unreadable[category].orEmpty().size
    Column(modifier = Modifier.fillMaxSize()) {
        if (unreadable > 0) {
            KernelUnreadableDeposits(
                count = unreadable,
                enabled = !facts.isWorking,
                onRemove = { actions.discardUnreadable(category) }.takeIf { category in facts.discardable },
            )
        }
        Box(modifier = Modifier.weight(1f)) {
            FolderEntries(category, facts, hasUnreadable = unreadable > 0, selection, thumbnails, onTouch, onHold, onSweep)
        }
    }
}

@Composable
private fun FolderEntries(
    category: KernelCategory,
    facts: KernelHomeFacts,
    hasUnreadable: Boolean,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onSweep: (KernelEntry) -> Unit,
) {
    val entries = facts.library.entries[category]
    when {
        !entries.isNullOrEmpty() && KernelHomeChip.entries.first { it.folder == category }.showsGrid ->
            KernelEntryGrid(entries, selection, thumbnails, onTouch, onHold)
        !entries.isNullOrEmpty() -> KernelEntryList(entries, selection, onTouch, onHold, onDelete = onSweep)
        entries == null || category in facts.library.listing -> KernelTilePlaceholders()
        !hasUnreadable -> KernelEmptyFolder()
    }
}

@Composable
private fun SelectionBar(count: Int, onCancel: () -> Unit, onDelete: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
    ) {
        MeeshyButton(title = stringResource(R.string.kernel_selection_cancel), onClick = onCancel, kind = MeeshyButtonKind.Text)
        Text(
            text = pluralStringResource(R.plurals.kernel_selection_count, count, count),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.weight(1f),
        )
        MeeshyButton(
            title = stringResource(R.string.kernel_delete),
            onClick = onDelete,
            kind = MeeshyButtonKind.Danger,
            enabled = count > 0,
        )
    }
}
