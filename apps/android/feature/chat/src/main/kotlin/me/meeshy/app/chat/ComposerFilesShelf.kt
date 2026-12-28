package me.meeshy.app.chat

import android.content.Context
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import me.meeshy.core.kernel.scenes.SceneFreshness
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.composer.LocalComposerFiles
import me.meeshy.ui.component.composer.LocalComposerScenes
import me.meeshy.ui.component.kit.MeeshyAddPanelFilters
import me.meeshy.ui.component.kit.MeeshyAddPanelSearch
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind

/**
 * Les pièces de la zone, telles que le panneau les reconnaît : un élément joint d'une page porte la place de sa pièce, et un
 * second toucher la retire. [keys] : la clé d'origine de chaque pièce, dans l'ordre de la zone, `null` pour une pièce d'ailleurs.
 */
internal class ComposerJoinedPieces(
    private val keys: List<String?>,
    val join: (file: File, name: String, mimeType: String?, sourceKey: String) -> Unit,
    val remove: (sourceKey: String) -> Unit,
) {
    fun rank(sourceKey: String): Int? = keys.indexOf(sourceKey).takeIf { it >= 0 }?.plus(1)
}

@Composable
internal fun rememberJoinedPieces(pending: List<PendingAttachment>, actions: ChatHostActions): ComposerJoinedPieces = remember(pending, actions) {
    ComposerJoinedPieces(
        keys = pending.map { it.sourceKey },
        join = actions.joinFile,
        remove = { key -> pending.firstOrNull { it.sourceKey == key }?.let { actions.removePendingAttachment(it.id) } },
    )
}

/**
 * Ce que l'onglet Meeshy sait et montre (#23090, iOS `ComposerRecentFilesModel`) : les fichiers déjà passés par Meeshy, la puce
 * choisie et la recherche qui s'y ajoute. Il vit avec la barre, au-dessus de la page : les puces du panneau en dépendent, et
 * une copie commencée finit panneau refermé. La liste servie reste à l'écran pendant qu'elle se relit. [offering] : les puces
 * que cet hôte montre, la première ouverte ; l'espace Meeshy en plein écran en montre moins (#24442).
 */
@Stable
internal class ComposerFilesState(
    val searches: ComposerPanelSearches,
    private val source: ComposerFilesSource?,
    sceneSource: SceneSource? = null,
    private val offering: List<ComposerFilesFilter> = ComposerFilesFilter.entries,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private var picked by mutableStateOf(offering.first())

    /** La puce montrée : celle qu'on a touchée, ou la première quand le serveur ne la sert pas (iOS `MeeshySpaceFilter.shown`). */
    val chosen: ComposerFilesFilter get() = picked.takeIf { offers(it) } ?: filters.firstOrNull() ?: ComposerFilesFilter.RECENTS
    private var files by mutableStateOf<List<ShareableFile>>(emptyList())
    private var isRead by mutableStateOf(false)

    /** Les conversations verrouillées ; `null` tant qu'elles ne sont pas connues : rien ne se montre avant de savoir (#26286). */
    private var locks by mutableStateOf<Set<String>?>(null)

    /** La liste s'est ouverte : les verrous se suivent alors tant que la barre vit. */
    var opened by mutableStateOf(false)
        private set

    /** Le fichier dont la copie se prépare. */
    var preparing by mutableStateOf<String?>(null)
        private set
    private var gone = emptySet<String>()
    private var readAt: Long? = null

    /** Mes publications (#24446) ; `null` : un invité n'en a pas, et leurs puces n'existent pas pour lui. */
    val scenes: ComposerScenesState? = sceneSource?.let { ComposerScenesState(it) { searches.text(TAB) } }

    /** Ce que le serveur sert pour Conversations, Médias, Audios et Documents. */
    val shared = ComposerSharedMedia(source)

    val isLoaded: Boolean get() = isRead && locks != null
    val offered: Boolean get() = source != null
    val me: String? get() = source?.me

    /** Un invité ne cherche pas dans ses conversations : ces puces n'existent pas pour lui. */
    val filters: List<ComposerFilesFilter> get() = offering.filter { filter ->
        val isMember = source?.searchesConversations == true
        (!filter.isServed || isMember) && (filter.scenes.isEmpty() || (isMember && offers(filter)))
    }

    init {
        picked = chosen
    }

    private fun offers(filter: ComposerFilesFilter): Boolean = filter.scenes.isEmpty() || scenes?.isServed == true

    /** Ce que la puce choisie demande au serveur ; `null` pour une puce que l'appareil sert seul. */
    val ask: SharedMediaAsk? by derivedStateOf { SharedMediaAsk.of(chosen, searches.text(TAB)) }

    private val query by derivedStateOf { ComposerPanelQuery(searches.text(TAB)) }
    private val listed by derivedStateOf { locks?.let { ids -> files.filterNot { it.conversationId in ids } }.orEmpty() }
    private val matching by derivedStateOf { listed.filter { query.matches(it.folded) } }
    val found: List<ShareableFile> by derivedStateOf { if (chosen.isServed) servedNow else matching.filter(chosen::admits) }
    private val servedNow by derivedStateOf {
        val shown = shared.shown.takeIf { it.ask == ask }
        locks?.let { ids -> shown?.files?.filter { it.conversationId !in ids && chosen.admits(it) } }.orEmpty()
    }

    /** Où en est la puce servie : rien ne se conclut avant que les verrous soient lus et que le serveur ait répondu. */
    val phase: SharedMediaPhase by derivedStateOf {
        when {
            shared.shown.ask != ask -> SharedMediaPhase.LOOKING
            locks == null -> SharedMediaPhase.READING
            else -> shared.shown.phase
        }
    }
    val outcome: ComposerPanelSearchOutcome by derivedStateOf {
        ComposerPanelSearchOutcome.of(!query.isEmpty, found.size, !isLoaded) { if (ComposerFilesFilter.RECENTS in offering) matching.size else 0 }
    }
    private val servesFileSearch by derivedStateOf { chosen.isServed || listed.isNotEmpty() || !query.isEmpty }
    val servesSearch: Boolean by derivedStateOf {
        if (chosen.scenes.isNotEmpty()) scenes?.servesSearch == true else servesFileSearch
    }

    fun choose(filter: ComposerFilesFilter) {
        picked = filter
    }

    /** Récents les contient tous : chercher partout y mène, le texte gardé. */
    fun searchEverywhere() = choose(ComposerFilesFilter.RECENTS)

    fun clearSearch() = searches.clear(TAB)

    fun reset() = choose(offering.first())

    /** Verrouiller une conversation retire ses fichiers de la liste montrée ; la déverrouiller les relit. */
    suspend fun followLocks() {
        source?.lockedConversations?.collect { ids ->
            val changed = locks != null && locks != ids
            locks = ids
            if (changed) {
                shared.locksChanged()
                readAt = null
                refresh()
            }
        }
    }

    /** Relit jusqu'à savoir : des verrous illisibles au démarrage, ou une base occupée, ne disent pas « aucun fichier ». */
    suspend fun load() {
        opened = true
        refresh()
        while (!isRead && offered) {
            delay(RETRY_MILLIS)
            refresh()
        }
    }

    suspend fun refresh() {
        val served = source ?: return
        if (SceneFreshness.isFresh(readAt, now())) return
        try {
            val read = served.recent()
            files = read.orEmpty().filterNot { it.attachmentId in gone }
            isRead = read != null
            readAt = read?.let { now() }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // La base occupée : la liste servie reste, et la prochaine lecture la remplace.
        }
    }

    /** La copie locale de [file] ; `null` quand une autre se prépare déjà. Une pièce que le serveur ne sert plus quitte la liste. */
    suspend fun copy(file: ShareableFile): ComposerFileCopy? {
        val served = source ?: return null
        if (preparing != null) return null
        preparing = file.attachmentId
        val copy = try {
            served.copy(file)
        } finally {
            preparing = null
        }
        if (copy == ComposerFileCopy.Gone) {
            gone = gone + file.attachmentId
            drop { it.attachmentId == file.attachmentId }
        }
        if (copy == ComposerFileCopy.Sealed) {
            drop { it.conversationId == file.conversationId }
            readAt = null
        }
        return copy
    }

    private fun drop(leaves: (ShareableFile) -> Boolean) {
        files = files.filterNot(leaves)
        shared.drop(leaves)
    }

    private companion object {
        const val RETRY_MILLIS = 1_000L
        val TAB = ComposerDrawerTab.Meeshy
    }
}

@Composable
internal fun rememberComposerFiles(
    searches: ComposerPanelSearches,
    offering: List<ComposerFilesFilter> = ComposerFilesFilter.entries,
): ComposerFilesState {
    val source = LocalComposerFiles.current
    val scenes = LocalComposerScenes.current
    val state = remember(searches, source, scenes, offering) { ComposerFilesState(searches, source, scenes?.invoke(), offering) }
    LaunchedEffect(state, state.opened) { if (state.opened) state.followLocks() }
    return state
}

/** Un toucher : la pièce jointe se retire ; sinon sa copie se prépare et rejoint la zone. Un échec se dit. */
internal suspend fun ComposerFilesState.toggle(
    file: ShareableFile,
    joined: ComposerJoinedPieces?,
    onPickFile: (File, String, String?) -> Unit,
    context: Context,
) {
    if (joined?.rank(file.sourceKey) != null) return joined.remove(file.sourceKey)
    when (val copy = copy(file) ?: return) {
        is ComposerFileCopy.Ready ->
            if (joined == null) onPickFile(copy.file, file.name, file.mimeType) else joined.join(copy.file, file.name, file.mimeType, file.sourceKey)
        ComposerFileCopy.Gone, ComposerFileCopy.Sealed, ComposerFileCopy.Unreachable ->
            Toast.makeText(context, context.getString(R.string.chat_tray_import_failed, file.name), Toast.LENGTH_LONG).show()
    }
}

@Composable
internal fun ComposerFilesFilter.label(): String = stringResource(
    when (this) {
        ComposerFilesFilter.RECENTS -> R.string.composer_files_filter_recents
        ComposerFilesFilter.SCENES -> R.string.composer_files_filter_scenes
        ComposerFilesFilter.STORIES -> R.string.composer_files_filter_stories
        ComposerFilesFilter.REELS -> R.string.composer_files_filter_reels
        ComposerFilesFilter.POSTS -> R.string.composer_files_filter_posts
        ComposerFilesFilter.CONVERSATIONS -> R.string.composer_files_filter_conversations
        ComposerFilesFilter.MEDIA -> R.string.composer_files_filter_media
        ComposerFilesFilter.AUDIOS -> R.string.composer_files_filter_audios
        ComposerFilesFilter.DOCUMENTS -> R.string.composer_files_filter_documents
        ComposerFilesFilter.PDF -> R.string.composer_files_filter_pdf
        ComposerFilesFilter.ARCHIVES -> R.string.composer_files_filter_archives
    },
)

@Composable
internal fun ComposerFilesState.search(): MeeshyAddPanelSearch? =
    if (servesSearch) searches.field(ComposerDrawerTab.Meeshy, stringResource(searchLabel)) else null

private val ComposerFilesState.searchLabel: Int
    get() = if (chosen.scenes.isEmpty()) R.string.composer_files_search else R.string.composer_scenes_search

/** Les puces de l'onglet, puis « Parcourir… » ([onBrowse]), qui ouvre les fichiers du téléphone sans changer de puce. */
@Composable
internal fun ComposerFilesState.filters(onBrowse: () -> Unit): MeeshyAddPanelFilters? {
    if (!offered) return null
    val browse = MeeshyChip(id = BROWSE_CHIP, title = stringResource(R.string.composer_files_browse), kind = MeeshyChipKind.Action)
    return MeeshyAddPanelFilters(
        chips = filters.map { MeeshyChip(id = it.name, title = it.label()) } + browse,
        selection = setOf(chosen.name),
        label = stringResource(R.string.composer_files_filter_row),
        onChange = { _, tapped -> ComposerFilesFilter.entries.firstOrNull { it.name == tapped }?.let(::choose) },
        onAction = { onBrowse() },
    )
}

private const val BROWSE_CHIP = "browse"
