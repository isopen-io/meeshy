package me.meeshy.app.kernel

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.kept.KernelChatsAnswer
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.screen.KernelHomeChip
import me.meeshy.core.kernel.vault.KernelKeptContents
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.component.kit.MeeshySkeleton
import me.meeshy.ui.component.kit.MeeshySkeletonShape
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val PLACEHOLDER_ROWS = 6
private const val AVATAR = 44f

/** Les gestes du dossier gardé, rendus à l'écran racine qui tient le coffre. */
internal class KernelKeptActions(
    val reload: suspend () -> Unit = {},
    val loadMore: suspend () -> Unit = {},
    val delete: (KernelKeptEntry) -> Unit = {},
    /** Un message entier ; `null` : le coffre s'est fermé. */
    val open: suspend (KernelKeptEntry) -> KernelKeptOpening? = { null },
    /** Les octets d'une pièce, en mémoire, ou pourquoi elle ne s'ouvre pas ici. */
    val bytes: suspend (KernelKeptContents, KernelKeptPiece, (Double) -> Unit) -> KernelKeptBytes = { _, _, _ -> KernelKeptBytes.Failed },
    /** Les langues du lecteur, dans l'ordre. */
    val languages: () -> List<String> = { emptyList() },
    /** La conversation d'un message gardé et ce message existent-ils encore ? */
    val chats: suspend (KernelKeptOrigin) -> KernelChatsAnswer = { KernelChatsAnswer.UNREACHABLE },
    /** Le Kernel se referme, puis la conversation s'ouvre sur ce message. */
    val openConversation: (KernelKeptOrigin) -> Unit = {},
    val apart: KernelApartActions = KernelApartActions(),
)

/** Les gestes d'un genre gardé à part, sous son propre code (#26896). */
internal class KernelApartActions(
    val unlock: suspend (KernelCodeTry, KernelSeparateFolder) -> KernelUnlockOutcome? = { _, _ -> null },
    /** La puce paraît : rien ne se relit si rien n'a bougé. */
    val arrive: suspend (KernelSeparateFolder) -> Unit = {},
    /** Depuis le début, ou la page suivante. */
    val read: suspend (KernelSeparateFolder, Boolean) -> Unit = { _, _ -> },
    val entered: (KernelSeparateFolder) -> Unit = {},
    val left: (KernelSeparateFolder) -> Unit = {},
)

/**
 * La liste d'une puce du dossier gardé (#26059, #26081, miroir de `KernelKeptShelfView` d'iOS). Elle se relit à l'arrivée sans vider ce
 * qui est montré, et ne se dit vide qu'une fois tout le dossier lu : la suite se demande seule tant que rien n'y paraît.
 * [apart] : ce genre a son propre dossier, ouvert (#26896) ; [state] est alors le sien, et tout ce qu'il tient se montre, illisible compris.
 */
@Composable
internal fun KernelKeptShelfView(
    chip: KernelHomeChip,
    state: KernelKeptState,
    actions: KernelKeptActions,
    emptyIcon: ImageVector,
    empty: String,
    failed: String,
    apart: KernelSeparateFolder? = null,
    rows: LazyListScope.(List<KernelKeptEntry>) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val entries = remember(state.entries, chip, apart) { if (apart != null) state.entries else state.entries.filter { KernelHomeChip.holding(it.summary) == chip } }
    val loadMore: suspend () -> Unit = { if (apart != null) actions.apart.read(apart, false) else actions.loadMore() }
    val waits = entries.isEmpty() && !state.isComplete && state.problem == null
    LaunchedEffect(chip, apart) { if (apart != null) actions.apart.arrive(apart) else actions.reload() }
    LaunchedEffect(waits, state.isLoading, state.entries.size) { if (waits && !state.isLoading && state.entries.isNotEmpty()) loadMore() }
    when {
        entries.isNotEmpty() -> KeptList(entries, state, loadMore, rows)
        state.problem != null -> MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Error,
            title = failed,
            primary = MeeshyStateBlockAction(stringResource(R.string.kernel_retry)) { scope.launch { if (apart != null) actions.apart.read(apart, true) else actions.reload() } },
            art = MeeshyStateArt.None,
            modifier = Modifier.fillMaxSize(),
        )
        waits -> KernelKeptPlaceholders()
        else -> KeptEmpty(emptyIcon, empty)
    }
}

@Composable
private fun KeptList(entries: List<KernelKeptEntry>, state: KernelKeptState, loadMore: suspend () -> Unit, rows: LazyListScope.(List<KernelKeptEntry>) -> Unit) {
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    val atEnd by remember { derivedStateOf { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let { it >= list.layoutInfo.totalItemsCount - 1 } ?: false } }
    LaunchedEffect(atEnd, state.isLoading, entries.size) {
        if (atEnd && !state.isLoading && !state.isComplete && state.problem == null) loadMore()
    }
    LazyColumn(state = list, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = MeeshySpacing.md)) {
        rows(entries)
        if (state.problem != null) {
            item(key = "retry") {
                MeeshyButton(
                    title = stringResource(R.string.kernel_retry),
                    onClick = { scope.launch { loadMore() } },
                    kind = MeeshyButtonKind.Text,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

/** Avant la première page : la forme des lignes, jamais un indicateur qui tourne. */
@Composable
internal fun KernelKeptPlaceholders() {
    Column(modifier = Modifier.fillMaxSize()) { repeat(PLACEHOLDER_ROWS) { KernelKeptRowSkeleton() } }
}

@Composable
internal fun KernelKeptRowSkeleton(modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = modifier.fillMaxWidth().padding(MeeshySpacing.lg),
    ) {
        MeeshySkeleton(MeeshySkeletonShape.Circle(AVATAR))
        MeeshySkeleton(MeeshySkeletonShape.Line(0.7f), modifier = Modifier.weight(1f))
    }
}

/** La phrase entière EST la marche à suivre : elle ne se coupe pas. */
@Composable
internal fun KeptEmpty(icon: ImageVector, text: String) {
    Column(
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.xxl),
    ) {
        MeeshyMedallion(icon = icon, size = MeeshyMedallionSize.S52)
        Text(text = text, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textSecondary, textAlign = TextAlign.Center)
    }
}

/** La suppression d'une ligne gardée, quand elle est permise : au balayage, et au lecteur d'écran. */
@Composable
internal fun KernelKeptRow(onDelete: (() -> Unit)?, content: @Composable () -> Unit) {
    if (onDelete == null) return content()
    val label = stringResource(R.string.kernel_takeOut)
    SweptToDelete(onDelete) {
        Column(
            modifier = Modifier.semantics(mergeDescendants = true) {
                customActions = listOf(CustomAccessibilityAction(label) { onDelete(); true })
            },
        ) { content() }
    }
}

/** Le jour où il a été gardé ; l'année ne se dit que si ce n'est pas la nôtre. */
internal fun keptDay(epochMs: Long, nowEpochMs: Long, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
    val day: LocalDate = Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate()
    val medium = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)
    if (day.year != Instant.ofEpochMilli(nowEpochMs).atZone(zone).year) return day.format(medium.withLocale(locale))
    val short = runCatching { DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "dMMM"), locale) }.getOrNull()
    return day.format(short ?: medium.withLocale(locale))
}
