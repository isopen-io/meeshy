package me.meeshy.app.chat

import android.text.format.DateFormat
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.scenes.SceneKind
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.ScenePhase
import me.meeshy.core.kernel.scenes.SceneSection
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.media.DecodeBudget
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.kernel.PublicationKernelKeeper
import me.meeshy.ui.component.kernel.rememberPublicationKernelKeeper
import me.meeshy.ui.component.kit.MeeshyAddPanelMark
import me.meeshy.ui.component.kit.MeeshyAddPanelMarks
import me.meeshy.ui.component.kit.MeeshyAddPanelScroller
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.media.MeeshyAsyncImage
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Mes scènes dans l'onglet Meeshy (#24446, iOS `SceneSourceView`, écran P4) : une rangée de médias par publication, la plus
 * récente d'abord. Un toucher joint le média, un second le retire ; un appui long offre « Ajouter au Kernel », la
 * publication entière ou ce média. Le cache se montre tout de suite, la relecture passe à côté.
 */
@Composable
internal fun ComposerScenesPage(
    current: Boolean,
    accent: Color,
    state: ComposerFilesState,
    scenes: ComposerScenesState,
    rank: (ShareableFile) -> Int?,
    onToggle: (ShareableFile) -> Unit,
) {
    val scope = rememberCoroutineScope()
    LaunchedEffect(current, scenes) { if (current) scenes.follow() }
    LaunchedEffect(current, scenes, state.chosen, scenes.query) { if (current) scenes.show(state.chosen) }
    val retry = MeeshyStateBlockAction(title = stringResource(R.string.media_hub_retry), perform = { scope.launch { scenes.reload() } })
    when (val phase = scenes.phase) {
        ScenePhase.Loading -> ComposerPanelReading()
        is ScenePhase.Failed -> SharedMediaBlock(
            kind = if (phase.isOffline) MeeshyStateBlockKind.Offline else MeeshyStateBlockKind.Error,
            title = stringResource(if (phase.isOffline) R.string.composer_files_offline else R.string.composer_scenes_error),
            accent = accent,
            action = retry,
        )
        is ScenePhase.Loaded -> when {
            scenes.shown.isNotEmpty() -> SceneSectionsList(state, scenes, accent, rank, onToggle)
            !scenes.concluded -> ComposerPanelReading()
            scenes.query.isNotEmpty() -> SharedMediaBlock(MeeshyStateBlockKind.Empty, stringResource(R.string.composer_scenes_no_match, scenes.query), accent, null)
            else -> SharedMediaBlock(MeeshyStateBlockKind.Empty, stringResource(R.string.composer_scenes_empty), accent, null)
        }
    }
}

@Composable
private fun SceneSectionsList(
    state: ComposerFilesState,
    scenes: ComposerScenesState,
    accent: Color,
    rank: (ShareableFile) -> Int?,
    onToggle: (ShareableFile) -> Unit,
) {
    val sections = scenes.shown
    val locale = LocalConfiguration.current.locales[0]
    val zone = ZoneId.systemDefault()
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val keeper = rememberPublicationKernelKeeper()
    val marks = remember(sections, zone) { sections.distinctBy { it.month(zone) } }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            state = list,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = MeeshySpacing.md, end = MeeshySpacing.xl, top = MeeshySpacing.sm, bottom = MeeshySpacing.sm),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            items(sections, key = { it.postId }) { section ->
                SceneSectionRow(section, sceneTitle(section, zone), state.preparing, accent, keeper, rank, onToggle)
            }
            if (scenes.hasMore && (scenes.concluded || scenes.query.isEmpty())) {
                item(key = NEXT_PAGE) { LaunchedEffect(sections.size, scenes) { scope.launch { scenes.loadMore() } } }
            }
        }
        MeeshyAddPanelScroller(
            marks = MeeshyAddPanelMarks(
                marks = marks.map { section ->
                    val at = Instant.ofEpochMilli(section.createdAtMillis).atZone(zone)
                    MeeshyAddPanelMark(id = section.postId, label = monthName(at.monthValue, locale), section = at.year.toString())
                },
                current = null,
                label = stringResource(R.string.composer_files_marks),
                onMark = { mark ->
                    val row = sections.indexOfFirst { it.postId == mark.id }
                    if (row >= 0) scope.launch { list.scrollToItem(row) }
                },
            ),
            tint = accent,
            modifier = Modifier.align(Alignment.CenterEnd).fillMaxHeight().padding(vertical = MeeshySpacing.sm),
        )
    }
}

@Composable
private fun SceneSectionRow(
    section: SceneSection,
    title: String,
    preparing: String?,
    accent: Color,
    keeper: PublicationKernelKeeper,
    rank: (ShareableFile) -> Int?,
    onToggle: (ShareableFile) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        Text(
            text = title,
            color = MeeshyTheme.tokens.textSecondary,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            modifier = Modifier.semantics { heading() },
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            items(section.items, key = { it.id }) { media ->
                val file = remember(media) { media.asShareableFile() }
                SceneTile(section, media, title, preparing == media.id, accent, keeper, rank(file)) { onToggle(file) }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SceneTile(
    section: SceneSection,
    media: SceneMedia,
    title: String,
    preparing: Boolean,
    accent: Color,
    keeper: PublicationKernelKeeper,
    rank: Int?,
    onClick: () -> Unit,
) {
    val base = LocalMediaBaseUrl.current
    val haptics = rememberMeeshyHaptics()
    val keep = remember(section, media, base) { section.keep(media) { resolveMediaUrl(it, base) } }?.takeIf(keeper::offers)
    var menuOpen by remember { mutableStateOf(false) }
    val keepLabel = stringResource(me.meeshy.ui.R.string.viewer_keep_in_kernel)
    val label = if (section.items.size > 1) "$title, ${stringResource(R.string.composer_scenes_position, section.items.indexOf(media) + 1, section.items.size)}" else title
    val spoken = when {
        preparing -> stringResource(R.string.composer_files_preparing)
        rank != null -> stringResource(R.string.composer_panel_joined_rank, rank)
        else -> null
    }
    val hint = stringResource(R.string.composer_panel_attach_a11y_hint).takeIf { rank == null }
    Box(
        modifier = Modifier
            .height(TILE_HEIGHT)
            .aspectRatio(if (section.kind == SceneKind.POST) 1f else PORTRAIT)
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .background(MeeshyTheme.tokens.backgroundTertiary)
            .combinedClickable(
                role = Role.Button,
                onClickLabel = hint,
                onLongClickLabel = keepLabel.takeIf { keep != null },
                onLongClick = keep?.let { { haptics.light(); menuOpen = true } },
                onClick = onClick,
            )
            .semantics {
                contentDescription = label
                spoken?.let { stateDescription = it }
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(if (media.mimeType.startsWith("video/")) MeeshyIcons.Video else MeeshyIcons.Photo, null, Modifier.size(20.dp), tint = MeeshyTheme.tokens.textMuted)
        (media.thumbnailUrl ?: media.fileUrl.takeIf { media.mimeType.startsWith("image/") })?.let { thumb ->
            MeeshyAsyncImage(
                url = resolveMediaUrl(thumb, base),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                surface = DecodeBudget.Surface.Fitting(TILE_HEIGHT.value, TILE_HEIGHT.value),
                showsStatusOverlays = false,
            )
        }
        when {
            preparing -> CircularProgressIndicator(Modifier.size(24.dp), color = accent, strokeWidth = 2.dp)
            rank != null -> Box(Modifier.align(Alignment.TopEnd).padding(MeeshySpacing.xs).size(24.dp).background(accent, CircleShape), contentAlignment = Alignment.Center) {
                Text(rank.toString(), Modifier.clearAndSetSemantics {}, color = Color.White, style = MaterialTheme.typography.labelMedium)
            }
        }
        DropdownMenu(expanded = menuOpen && keep != null, onDismissRequest = { menuOpen = false }) {
            DropdownMenuItem(
                text = { Text(keepLabel) },
                leadingIcon = { Icon(MeeshyIcons.Lock, null) },
                onClick = {
                    menuOpen = false
                    keep?.let(keeper::tap)
                },
            )
        }
    }
}

/** « Balade au parc · Story · 2 déc. » : le texte s'il est servi, le genre, le jour. */
@Composable
private fun sceneTitle(section: SceneSection, zone: ZoneId): String {
    val locale = LocalConfiguration.current.locales[0]
    val kind = stringResource(
        when (section.kind) {
            SceneKind.STORY -> R.string.composer_scenes_kind_story
            SceneKind.REEL -> R.string.composer_scenes_kind_reel
            SceneKind.POST -> R.string.composer_scenes_kind_post
        },
    )
    val day = Instant.ofEpochMilli(section.createdAtMillis).atZone(zone)
        .format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "dMMM"), locale))
    return listOfNotNull(section.excerpt, kind, day).joinToString(" · ")
}

private fun SceneSection.month(zone: ZoneId): Pair<Int, Int> =
    Instant.ofEpochMilli(createdAtMillis).atZone(zone).let { it.year to it.monthValue }

private val TILE_HEIGHT = 112.dp
private const val PORTRAIT = 9f / 16f
private const val NEXT_PAGE = "next"
