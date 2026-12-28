package me.meeshy.app.chat

import android.text.format.DateFormat
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.LocalDate
import java.time.Month
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlinx.coroutines.launch
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.ShareableFilesMark
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.ui.component.kit.MeeshyAddPanelMark
import me.meeshy.ui.component.kit.MeeshyAddPanelMarks
import me.meeshy.ui.component.kit.MeeshyAddPanelScroller
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'onglet Meeshy du panneau d'ajout (#23090, iOS `ComposerFilesPage`, écran P3) : les documents et les sons déjà passés par
 * Meeshy, selon la puce et la recherche, avec la poignée par mois. Un toucher joint le fichier, un second le retire, et le
 * panneau reste ouvert. Rien n'est lu avant que l'onglet soit montré ([current]). [rank] : la place d'un fichier déjà joint.
 * [onBrowse] : « Parcourir… » les fichiers du téléphone ; `null` dans l'espace Meeshy en plein écran (#24442), qui n'a que les siens.
 */
@Composable
internal fun ComposerFilesPage(
    current: Boolean,
    accent: Color,
    state: ComposerFilesState,
    rank: (ShareableFile) -> Int?,
    onToggle: (ShareableFile) -> Unit,
    onBrowse: (() -> Unit)?,
    onKeep: ((ShareableFile) -> Unit)? = null,
) {
    val scenes = state.scenes
    if (scenes != null && state.chosen.scenes.isNotEmpty()) return ComposerScenesPage(current, accent, state, scenes, rank, onToggle)
    LaunchedEffect(current, state) { if (current) state.load() }
    LaunchedEffect(current, state, state.ask, state.shared.turn) {
        if (current) state.ask?.let { state.shared.answer(it) }
    }
    if (state.chosen.isServed) return ComposerSharedMediaPage(state, accent, onBrowse) { FilesList(state, accent, rank, onToggle, onKeep) }
    when (state.outcome) {
        ComposerPanelSearchOutcome.ELSEWHERE -> ComposerPanelFoundElsewhere(state.chosen.label(), accent, state::searchEverywhere)
        ComposerPanelSearchOutcome.NOTHING -> ComposerPanelNothingFound(accent, state::clearSearch)
        ComposerPanelSearchOutcome.READING -> ComposerPanelReading()
        ComposerPanelSearchOutcome.LIST -> when {
            state.found.isNotEmpty() -> FilesList(state, accent, rank, onToggle, onKeep)
            state.isLoaded -> NoFile(state.chosen, accent, onBrowse)
            else -> ComposerPanelReading()
        }
    }
}

/** « Parcourir… » d'une page vide, quand son hôte sait ouvrir les fichiers du téléphone. */
@Composable
internal fun browseAction(onBrowse: (() -> Unit)?): MeeshyStateBlockAction? =
    onBrowse?.let { MeeshyStateBlockAction(title = stringResource(R.string.composer_files_browse), perform = it) }

@Composable
private fun NoFile(filter: ComposerFilesFilter, accent: Color, onBrowse: (() -> Unit)?) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Empty,
            title = stringResource(if (filter == ComposerFilesFilter.RECENTS) R.string.composer_files_empty else R.string.composer_files_empty_type),
            primary = browseAction(onBrowse),
            art = MeeshyStateArt.Glyph,
            glyph = MeeshyIcons.Document,
            tint = accent,
            announces = false,
        )
    }
}

@Composable
private fun FilesList(
    state: ComposerFilesState,
    accent: Color,
    rank: (ShareableFile) -> Int?,
    onToggle: (ShareableFile) -> Unit,
    onKeep: ((ShareableFile) -> Unit)?,
) {
    val files = state.found
    val locale = LocalConfiguration.current.locales[0]
    val zone = ZoneId.systemDefault()
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val marks = remember(files, zone) { ShareableFilesMark.of(files, zone) }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            state = list,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = MeeshySpacing.md, end = MeeshySpacing.xl, top = MeeshySpacing.sm, bottom = MeeshySpacing.sm),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            items(files, key = { it.attachmentId }) { file ->
                FileRow(
                    file, fileMeta(file, state.me, zone, locale), accent, rank(file), state.preparing == file.attachmentId,
                    onKeep = onKeep?.let { keep -> { keep(file) } },
                ) { onToggle(file) }
            }
        }
        MeeshyAddPanelScroller(
            marks = MeeshyAddPanelMarks(
                marks = marks.map { MeeshyAddPanelMark(id = it.id, label = monthName(it.month, locale), section = it.year.toString()) },
                current = null,
                label = stringResource(R.string.composer_files_marks),
                onMark = { mark ->
                    val row = marks.firstOrNull { it.id == mark.id }?.let { target -> files.indexOfFirst { it.attachmentId == target.fileId } }
                    if (row != null && row >= 0) scope.launch { list.scrollToItem(row) }
                },
            ),
            tint = accent,
            modifier = Modifier.align(Alignment.CenterEnd).fillMaxHeight().padding(vertical = MeeshySpacing.sm),
        )
    }
}

/**
 * La pastille du type, le nom, le sens et la date ; au bout, la préparation ou la place du fichier dans la zone. Un appui long
 * offre « Ajouter au Kernel » (#23874).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileRow(
    file: ShareableFile,
    meta: String,
    accent: Color,
    rank: Int?,
    preparing: Boolean,
    onKeep: (() -> Unit)?,
    onClick: () -> Unit,
) {
    val haptics = rememberMeeshyHaptics()
    var menuOpen by remember { mutableStateOf(false) }
    val keepLabel = stringResource(R.string.chat_action_keep_in_kernel)
    val state = when {
        preparing -> stringResource(R.string.composer_files_preparing)
        rank != null -> stringResource(R.string.composer_panel_joined_rank, rank)
        else -> null
    }
    val hint = stringResource(R.string.composer_panel_attach_a11y_hint).takeIf { rank == null }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(MeeshyTheme.tokens.surfaceFill)
            .combinedClickable(
                role = Role.Button,
                onClickLabel = hint,
                onLongClickLabel = keepLabel.takeIf { onKeep != null },
                onLongClick = onKeep?.let { { haptics.light(); menuOpen = true } },
                onClick = onClick,
            )
            .semantics {
                contentDescription = "${file.name}, $meta"
                state?.let { stateDescription = it }
            }
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        if (file.kind == ConversationMediaKind.VISUAL) SharedMediaThumb(file) else FileBadge(file)
        Column(Modifier.weight(1f).clearAndSetSemantics {}) {
            Text(file.name, color = MeeshyTheme.tokens.textPrimary, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(meta, color = MeeshyTheme.tokens.textSecondary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        when {
            preparing -> CircularProgressIndicator(Modifier.size(20.dp), color = accent, strokeWidth = 2.dp)
            rank != null -> Box(Modifier.size(24.dp).background(accent, CircleShape), contentAlignment = Alignment.Center) {
                Text(rank.toString(), Modifier.clearAndSetSemantics {}, color = Color.White, style = MaterialTheme.typography.labelMedium)
            }
        }
        if (onKeep != null) {
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                DropdownMenuItem(
                    text = { Text(keepLabel) },
                    leadingIcon = { Icon(MeeshyIcons.Lock, null) },
                    onClick = { menuOpen = false; onKeep() },
                )
            }
        }
    }
}

@Composable
private fun FileBadge(file: ShareableFile) {
    val sound = file.kind == ConversationMediaKind.AUDIO
    val tone = when {
        file.isPdf -> MeeshyPalette.Error
        file.isArchive -> MeeshyPalette.Warning
        sound -> MeeshyPalette.Indigo300
        else -> MeeshyPalette.Info
    }
    Text(
        text = file.badge ?: stringResource(if (sound) R.string.composer_files_badge_sound else R.string.composer_files_badge_document),
        color = MeeshyPalette.Indigo900,
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        textAlign = TextAlign.Center,
        maxLines = 1,
        modifier = Modifier
            .background(tone, RoundedCornerShape(MeeshyRadius.xxs))
            .widthIn(min = 42.dp)
            .padding(MeeshySpacing.xs),
    )
}

/** « Envoyé · hier », « Reçu de Léa · 3 déc. » : le sens, puis l'heure d'aujourd'hui, hier, ou le jour. */
@Composable
private fun fileMeta(file: ShareableFile, me: String?, zone: ZoneId, locale: Locale): String {
    val sender = file.senderName
    val direction = when {
        file.isSentBy(me) -> stringResource(R.string.composer_files_sent)
        sender != null -> stringResource(R.string.composer_files_received_from, sender)
        else -> stringResource(R.string.composer_files_received)
    } + file.conversationTitle?.let { " · $it" }.orEmpty()
    val at = Instant.ofEpochMilli(file.passedAtMillis).atZone(zone)
    val today = LocalDate.now(zone)
    val day = at.toLocalDate()
    val hours = if (DateFormat.is24HourFormat(LocalContext.current)) "Hm" else "hm"
    val whenPassed = when (day) {
        today -> at.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, hours), locale))
        today.minusDays(1) -> stringResource(R.string.composer_files_yesterday)
        else -> at.format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "dMMM"), locale))
    }
    return "$direction · $whenPassed"
}

internal fun monthName(month: Int, locale: Locale): String =
    Month.of(month).getDisplayName(TextStyle.FULL_STANDALONE, locale).replaceFirstChar { it.titlecase(locale) }
