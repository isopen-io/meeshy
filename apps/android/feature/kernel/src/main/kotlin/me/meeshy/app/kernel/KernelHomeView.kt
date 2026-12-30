package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.kept.KernelKeptLink
import me.meeshy.core.kernel.screen.KernelBack
import me.meeshy.core.kernel.screen.KernelEntryTouch
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelApartState
import me.meeshy.core.kernel.vault.KernelDoorState
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelFeed
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelSelection
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.composer.ComposerConfirmationDialog
import me.meeshy.ui.component.composer.LocalComposerPanelPageSearch
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.presentation.MeeshyCoverDialog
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
    /** Les messages (#26055) et les liens (#26059) gardés ; `null` : la passerelle n'en garde pas, leurs puces n'existent pas. */
    val kept: KernelHomeKept? = null,
    /** La puce montrée tant que rien n'y est touché. */
    val opensOn: KernelHomeChip = KernelHomeChip.HOME,
)

/** Les lignes du dossier gardé, et ce que le serveur sert maintenant de ses liens. */
internal data class KernelHomeKept(
    val state: KernelKeptState,
    val live: KernelLiveBookmarks,
    /** Les genres à part ouverts, et ce qui n'a pas pu revenir au dossier commun (#26896). */
    val apart: KernelApartState = KernelApartState(),
    /** Les genres qui ont leur propre code. */
    val ownCodes: Set<KernelSeparateFolder> = emptySet(),
) {
    /** Le dossier à part de cette puce ; `null` : le dossier commun. */
    fun apart(chip: KernelHomeChip): KernelSeparateFolder? = chip.separate?.takeIf { it in ownCodes }

    /** Ce que cette puce lit ; `null` : son dossier attend son propre code. */
    fun shelf(chip: KernelHomeChip): KernelKeptState? = when (val folder = apart(chip)) {
        null -> apart.completing(state)
        else -> apart.open[folder]
    }
}

/** Les gestes de l'accueil, rendus à l'écran racine qui tient le coffre. */
internal class KernelHomeActions(
    val decodeEverything: suspend () -> Unit,
    val read: suspend (KernelEntry, (Double) -> Unit) -> ByteArray?,
    val unlockCategory: suspend (KernelCodeTry, KernelCategory) -> KernelUnlockOutcome?,
    val delete: (List<KernelEntry>) -> Unit,
    val categoryEntered: (KernelCategory) -> Unit,
    val categoryLeft: (KernelCategory) -> Unit,
    val openSettings: () -> Unit,
    val exit: () -> Unit,
    /** Faux : le dossier n'a pas pu se relire ou le retrait a échoué, et rien de plus n'est parti. */
    val discardUnreadable: suspend (KernelCategory) -> Boolean = { true },
    val codePadShown: suspend () -> Unit = {},
    val kept: KernelKeptActions = KernelKeptActions(),
    /** Ouvre la publication ou la communauté là où elle vit, le Kernel refermé d'abord. */
    val openLink: (KernelKeptLink.Target) -> Unit = {},
    /** Les chats rangés (#26785) ; `null` : la puce n'existe pas. */
    val chats: KernelChatsActions? = null,
)

/**
 * Le Kernel ouvert pour CHOISIR (#24444, iOS `KernelRootView.Mode.pick`) : toucher montre l'élément avant de l'envoyer, un
 * appui long en coche plusieurs, [cap] au plus, et [send] les remet à l'hôte. Rien ne s'y supprime d'une sélection.
 */
internal class KernelPick(val cap: Int, val send: (entries: List<KernelEntry>, decoded: Map<String, ByteArray>) -> Unit)

/** Ce qu'on demande à supprimer : la sélection, qui s'achève alors, ou la ligne balayée, qui n'y touche pas. */
private class DeleteAsk(val entries: List<KernelEntry>, val endsSelection: Boolean)

/**
 * K2 / N7, miroir de `KernelHomeView` d'iOS (#23820, #23821, #23824) : des puces qui FILTRENT un seul contenu —
 * « Récents », toutes les photos et vidéos des dossiers ouverts par le code du Kernel, servies sans fin, les messages et les liens gardés, puis un type —,
 * « Réglages » épinglée au bout de la rangée (N12), et « Sortir ». Tout ce que le code ouvre se déchiffre d'un coup : passer d'une puce à l'autre ne relit rien. Un appui
 * long ouvre la sélection multiple, dans Récents comme dans chaque dossier ; une coche survit au changement de puce.
 */
@Composable
internal fun KernelHome(facts: KernelHomeFacts, thumbnails: KernelThumbnails, actions: KernelHomeActions, pick: KernelPick? = null) {
    val haptics = rememberMeeshyHaptics()
    var shown by rememberSaveable { mutableStateOf(facts.opensOn) }
    var selection by remember { mutableStateOf(KernelSelection()) }
    var viewing by remember { mutableStateOf<KernelEntry?>(null) }
    var reading by remember { mutableStateOf<KernelKeptEntry?>(null) }
    var asked by remember { mutableStateOf<DeleteAsk?>(null) }
    val panelSearch = LocalComposerPanelPageSearch.current
    val search = rememberKernelSearch(facts.library, facts.readable, chipTitle(shown))
    LaunchedEffect(facts.decodeKey) { actions.decodeEverything() }
    val back = KernelBack.resolve(selecting = selection.isActive, shown = shown)
    BackHandler(enabled = back != KernelBack.CLOSE) {
        if (back == KernelBack.END_SELECTION) selection = selection.end() else shown = KernelHomeChip.HOME
    }

    val picked = { selection.picked(KernelCategory.entries.flatMap { facts.library.entries[it].orEmpty() }) }
    val touch: (KernelEntry) -> Unit = { entry ->
        when (KernelEntryTouch.resolve(picking = pick != null, selecting = selection.isActive)) {
            KernelEntryTouch.TOGGLE -> {
                val next = selection.toggle(entry.id)
                if (next == selection) haptics.warning() else selection = next
            }
            KernelEntryTouch.VIEW, KernelEntryTouch.PREVIEW_TO_SEND -> viewing = entry
        }
    }
    val hold: (KernelEntry) -> Unit = { entry ->
        haptics.medium()
        selection = if (selection.isActive && entry.id !in selection) selection.toggle(entry.id) else selection.begin(entry.id, pick?.cap)
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.fillMaxSize().hiddenBehind(reading != null), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            HomeChips(
                shown.takeUnless { search?.isEverywhere == true },
                chips = KernelHomeChip.scrolling(servesKept = facts.kept != null, showsChats = actions.chats != null),
                onShow = {
                    panelSearch?.onEverywhere?.invoke(false)
                    shown = it
                },
                onSettings = actions.openSettings,
            )
            Box(modifier = Modifier.weight(1f)) {
                val onBack = { shown = KernelHomeChip.HOME }
                HomeContent(shown, facts, selection, thumbnails, actions, search, touch, hold, onSweep = { asked = DeleteAsk(listOf(it), endsSelection = false) }, onBack = onBack, onRead = { reading = it }, picks = pick != null)
            }
            HomeFoot(
                selection = selection,
                onCancel = { selection = selection.end() },
                onDelete = { asked = DeleteAsk(picked(), endsSelection = true) },
                onSend = pick?.let { choosing ->
                    {
                        val entries = picked()
                        selection = selection.end()
                        choosing.send(entries, emptyMap())
                    }
                },
                onExit = actions.exit,
            )
        }
        viewing?.let { entry -> HomeViewer(entry, actions, pick) { viewing = null } }
        reading?.let { entry -> HomeReader(entry, actions.kept, deletes = pick == null) { reading = null } }
    }

    asked?.let { ask ->
        DeleteQuestion(ask.entries.size, onDismiss = { asked = null }, onDelete = {
            asked = null
            if (ask.endsSelection) selection = selection.end()
            actions.delete(ask.entries)
        })
    }
}

/** Ce que la puce choisie montre ; « Chercher partout » liste tous les dossiers ouverts, quelle que soit la puce. */
@Composable
private fun HomeContent(
    shown: KernelHomeChip,
    facts: KernelHomeFacts,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    actions: KernelHomeActions,
    search: KernelSearch?,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onSweep: (KernelEntry) -> Unit,
    onBack: () -> Unit,
    onRead: (KernelKeptEntry) -> Unit,
    picks: Boolean,
) {
    val folder = shown.folder
    val kept = facts.kept
    when {
        search?.isEverywhere == true -> {
            val found = search.found()
            if (found.isEmpty()) search.Nothing() else KernelEntryList(found, selection, onTouch, onHold, onDelete = onSweep)
        }
        shown == KernelHomeChip.CHATS && actions.chats != null -> KernelChatList(actions.chats)
        shown.showsKept && kept != null -> KeptContent(shown, kept, facts, actions, picks, onBack, onRead)
        folder == null -> RecentsFeed(facts, selection, thumbnails, search, onTouch, onHold)
        else -> CategoryContent(folder, facts, selection, thumbnails, actions, search, onTouch, onHold, onSweep, onBack)
    }
}

/** Une puce du dossier gardé ; un genre à part demande son propre code avant de montrer quoi que ce soit (#26896). */
@Composable
private fun KeptContent(
    chip: KernelHomeChip,
    kept: KernelHomeKept,
    facts: KernelHomeFacts,
    actions: KernelHomeActions,
    picks: Boolean,
    onBack: () -> Unit,
    onRead: (KernelKeptEntry) -> Unit,
) {
    val apart = kept.apart(chip)
    DisposableEffect(apart) {
        apart?.let(actions.kept.apart.entered)
        onDispose { apart?.let(actions.kept.apart.left) }
    }
    val shelf = kept.shelf(chip)
    when {
        shelf == null && apart != null -> KernelUnlockGate(
            info = facts.lockInfo,
            statusReads = facts.statusReads,
            isWorking = facts.isWorking,
            createdWhileLeaving = false,
            creationUnconfirmed = false,
            onUnlock = { attempt -> actions.kept.apart.unlock(attempt, apart) },
            onCancel = onBack,
            door = facts.door,
            onShown = actions.codePadShown,
            kept = apart,
        )
        shelf == null -> Unit
        chip == KernelHomeChip.CONVERSATIONS -> KernelKeptConversations(shelf, actions.kept, kept.live.now, deletes = !picks, apart = apart, onOpen = onRead)
        else -> KernelBookmarkList(chip, shelf, kept.live, actions.kept, apart = apart, onRead = onRead, onOpen = actions.openLink.takeUnless { picks })
    }
}

/** La barre de la sélection, ou « Sortir ». */
@Composable
private fun ColumnScope.HomeFoot(
    selection: KernelSelection,
    onCancel: () -> Unit,
    onDelete: () -> Unit,
    onSend: (() -> Unit)?,
    onExit: () -> Unit,
) {
    if (selection.isActive) return SelectionBar(selection.ids.size, onCancel, onDelete, onSend)
    MeeshyButton(
        title = stringResource(R.string.kernel_home_exit),
        onClick = onExit,
        kind = MeeshyButtonKind.Text,
        modifier = Modifier.align(Alignment.CenterHorizontally).navigationBarsPadding().padding(bottom = MeeshySpacing.sm),
    )
}

/** La visionneuse de l'accueil. Pour choisir, elle couvre l'écran — le panneau n'en est qu'un bout —, protégée des captures. */
@Composable
private fun HomeViewer(entry: KernelEntry, actions: KernelHomeActions, pick: KernelPick?, onClose: () -> Unit) {
    if (pick == null) return KernelViewer(entry, actions.read, onClose)
    MeeshyCoverDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, securePolicy = SecureFlagPolicy.SecureOn),
    ) {
        KernelViewer(entry, actions.read, { dismiss() }, onSend = { plain ->
            onClose()
            pick.send(listOf(entry), plain?.let { mapOf(entry.id to it) }.orEmpty())
        })
    }
}

/** La lecture d'un message gardé ; pour choisir, elle couvre aussi l'écran, et rien ne s'y supprime. */
@Composable
private fun HomeReader(entry: KernelKeptEntry, kept: KernelKeptActions, deletes: Boolean, onClose: () -> Unit) {
    if (deletes) {
        return KernelKeptReader(entry, kept, onClose, onDelete = {
            onClose()
            kept.delete(entry)
        })
    }
    MeeshyCoverDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, securePolicy = SecureFlagPolicy.SecureOn),
    ) {
        Box(modifier = Modifier.statusBarsPadding()) { KernelKeptReader(entry, kept, onClose = { dismiss() }, onDelete = null) }
    }
}

@Composable
private fun DeleteQuestion(count: Int, onDismiss: () -> Unit, onDelete: () -> Unit) {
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
private fun HomeChips(shown: KernelHomeChip?, chips: List<KernelHomeChip>, onShow: (KernelHomeChip) -> Unit, onSettings: () -> Unit) {
    val scrolling = chips.map { MeeshyChip(id = it, title = chipTitle(it)) }
    val pinned = KernelHomeChip.pinned.map { MeeshyChip(id = it, title = chipTitle(it)) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.lg),
    ) {
        MeeshyChipRow(
            chips = scrolling,
            selection = setOfNotNull(shown),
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
    null -> stringResource(
        when (chip) {
            KernelHomeChip.SETTINGS -> R.string.kernel_home_settings
            KernelHomeChip.CHATS -> R.string.kernel_chats_folder
            KernelHomeChip.CONVERSATIONS -> R.string.kernel_kept_folder
            KernelHomeChip.PUBLICATIONS -> R.string.kernel_bookmark_folder
            KernelHomeChip.COMMUNITIES -> R.string.route_title_communities
            else -> R.string.kernel_home_recents
        },
    )
    else -> categoryTitle(folder)
}

/** Récents (#23820) : tout ce qui est déchiffré, du plus récent au plus ancien, servi par pages au défilement. */
@Composable
private fun RecentsFeed(
    facts: KernelHomeFacts,
    selection: KernelSelection,
    thumbnails: KernelThumbnails,
    search: KernelSearch?,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
) {
    var window by remember { mutableIntStateOf(KernelFeed.PAGE_SIZE) }
    val entries = KernelFeed.merged(facts.recentFolders.map { facts.library.entries[it].orEmpty() })
    val waiting = facts.recentFolders.any { facts.library.entries[it] == null || it in facts.library.listing }
    when {
        entries.isEmpty() && waiting -> KernelTilePlaceholders()
        entries.isEmpty() -> KernelEmptyFolder()
        search != null -> {
            val found = search.found(entries)
            if (found.isEmpty()) search.Nothing() else KernelEntryGrid(found, selection, thumbnails, onTouch, onHold)
        }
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
    search: KernelSearch?,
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
            onUnlock = { attempt -> actions.unlockCategory(attempt, category) },
            onCancel = onBack,
            door = facts.door,
            category = category,
            onShown = actions.codePadShown,
        )
    }
    val unreadable = facts.library.unreadable[category].orEmpty().size
    val scope = rememberCoroutineScope()
    var discardFailed by remember(category) { mutableStateOf(false) }
    Column(modifier = Modifier.fillMaxSize()) {
        if (unreadable > 0) {
            KernelUnreadableDeposits(
                count = unreadable,
                enabled = !facts.isWorking,
                failed = discardFailed,
                onRemove = { discardFailed = false; scope.launch { discardFailed = !actions.discardUnreadable(category) }; Unit }
                    .takeIf { category in facts.discardable },
            )
        }
        Box(modifier = Modifier.weight(1f)) {
            FolderEntries(category, facts, hasUnreadable = unreadable > 0, selection, thumbnails, search, onTouch, onHold, onSweep)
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
    search: KernelSearch?,
    onTouch: (KernelEntry) -> Unit,
    onHold: (KernelEntry) -> Unit,
    onSweep: (KernelEntry) -> Unit,
) {
    val all = facts.library.entries[category]
    val entries = all?.let { search?.found(it) ?: it }
    when {
        !entries.isNullOrEmpty() && KernelHomeChip.entries.first { it.folder == category }.showsGrid ->
            KernelEntryGrid(entries, selection, thumbnails, onTouch, onHold)
        !entries.isNullOrEmpty() -> KernelEntryList(entries, selection, onTouch, onHold, onDelete = onSweep)
        !all.isNullOrEmpty() -> search?.Nothing()
        all == null || category in facts.library.listing -> KernelTilePlaceholders()
        !hasUnreadable -> KernelEmptyFolder()
    }
}

/** Gérer compte et supprime ; choisir ([onSend]) envoie (iOS `KernelSelectionBar`). */
@Composable
private fun SelectionBar(count: Int, onCancel: () -> Unit, onDelete: () -> Unit, onSend: (() -> Unit)?) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
    ) {
        MeeshyButton(title = stringResource(R.string.kernel_selection_cancel), onClick = onCancel, kind = MeeshyButtonKind.Text)
        if (onSend == null) {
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
        } else {
            Spacer(modifier = Modifier.weight(1f))
            MeeshyButton(
                title = stringResource(R.string.kernel_selection_send, count),
                onClick = onSend,
                tint = LocalKernelHostTint.current,
                enabled = count > 0,
                disabledReason = stringResource(R.string.kernel_selection_empty).takeIf { count == 0 },
            )
        }
    }
}
