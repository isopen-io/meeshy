package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import java.text.DateFormat
import java.util.Date
import me.meeshy.core.kernel.screen.KernelJournalEvent
import me.meeshy.core.kernel.screen.KernelJournalLaw
import me.meeshy.core.kernel.screen.KernelJournalOutcome
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshySkeleton
import me.meeshy.ui.component.kit.MeeshySkeletonShape
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val SKELETON_ROWS = 4
private const val SKELETON_GLYPH_DP = 24f

/**
 * N13 : le journal — l'événement et son issue, la date, puis le lieu, l'IP partielle et l'appareil. Il tient
 * SA lecture : son chargement, son échec et « Réessayer » sont les siens, jamais la dernière erreur du coffre.
 */
@Composable
internal fun AttemptsJournal(attempts: suspend () -> KernelAttemptsRead) {
    var reads by remember { mutableIntStateOf(0) }
    val read by produceState<KernelAttemptsRead?>(null, reads) {
        value = null
        value = attempts()
    }
    when (val shown = read) {
        null -> JournalSkeleton(stringResource(R.string.kernel_journal_loading))
        is KernelAttemptsRead.Failed -> MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Error,
            title = problemLine(shown.problem),
            primary = MeeshyStateBlockAction(title = stringResource(R.string.kernel_retry), perform = { reads += 1 }),
            modifier = Modifier.fillMaxSize(),
        )
        is KernelAttemptsRead.Rows -> if (shown.rows.isEmpty()) {
            KernelMessage(stringResource(R.string.kernel_category_empty))
        } else {
            AttemptsList(shown.rows)
        }
    }
}

@Composable
private fun AttemptsList(rows: List<KernelAttemptRow>) {
    val format = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.lg),
        contentPadding = WindowInsets.navigationBars.asPaddingValues(),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        itemsIndexed(rows, key = { index, row -> "${row.at}#$index" }) { _, row -> AttemptLine(row, format) }
    }
}

/** Le chargement du journal, à la forme de ses lignes ; le lecteur d'écran entend ce qui se lit. */
@Composable
private fun JournalSkeleton(label: String) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm)
            .semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        repeat(SKELETON_ROWS) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                MeeshySkeleton(MeeshySkeletonShape.Circle(SKELETON_GLYPH_DP))
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                    MeeshySkeleton(MeeshySkeletonShape.Line(widthRatio = 0.5f))
                    MeeshySkeleton(MeeshySkeletonShape.Line(widthRatio = 0.8f))
                }
            }
        }
    }
}

@Composable
private fun AttemptLine(row: KernelAttemptRow, format: DateFormat) {
    val at = KernelPhases.epochMs(row.at)?.let { format.format(Date(it)) } ?: row.at
    val event = KernelJournalEvent.of(row.kind)
    val outcome = KernelJournalLaw.outcome(row)
    val title = event?.let { stringResource(journalTitle(it)) }
    val spoken = when (outcome) {
        KernelJournalOutcome.SUCCEEDED -> stringResource(R.string.kernel_attempt_succeeded)
        KernelJournalOutcome.FAILED -> stringResource(R.string.kernel_attempt_failed)
        null -> title.takeIf { event == KernelJournalEvent.OPEN_INTERRUPTED }
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = MeeshySpacing.sm)
            .semantics(mergeDescendants = true) { spoken?.let { stateDescription = it } },
    ) {
        Icon(
            imageVector = journalSymbol(event, outcome),
            contentDescription = null,
            tint = when (outcome) {
                KernelJournalOutcome.SUCCEEDED -> MeeshyPalette.Success
                KernelJournalOutcome.FAILED -> MeeshyPalette.Error
                null -> MeeshyTheme.tokens.textSecondary
            },
        )
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
            Text(text = title ?: at, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary)
            if (title != null) JournalDetail(at)
            KernelJournalLaw.place(row).takeIf { it.isNotEmpty() }?.let { JournalDetail(it) }
        }
    }
}

@Composable
private fun JournalDetail(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyTheme.tokens.textSecondary,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
}

private fun journalSymbol(event: KernelJournalEvent?, outcome: KernelJournalOutcome?): ImageVector = when (outcome) {
    KernelJournalOutcome.SUCCEEDED -> MeeshyIcons.CheckCircleFilled
    KernelJournalOutcome.FAILED -> MeeshyIcons.ErrorFilled
    null -> when (event) {
        KernelJournalEvent.PAUSED -> MeeshyIcons.Pause
        KernelJournalEvent.ERASED, KernelJournalEvent.ERASED_BY_OWNER -> MeeshyIcons.DeleteFilled
        KernelJournalEvent.OPEN_INTERRUPTED -> MeeshyIcons.Hourglass
        KernelJournalEvent.INTERRUPTED_NOTICE -> MeeshyIcons.MailFilled
        else -> MeeshyIcons.Record
    }
}

@StringRes
private fun journalTitle(event: KernelJournalEvent): Int = when (event) {
    KernelJournalEvent.OPENED -> R.string.kernel_journal_opened
    KernelJournalEvent.OPEN_FAILED -> R.string.kernel_journal_openFailed
    KernelJournalEvent.OPEN_INTERRUPTED -> R.string.kernel_attempt_interrupted
    KernelJournalEvent.INTERRUPTED_NOTICE -> R.string.kernel_journal_interruptedNotice
    KernelJournalEvent.PAUSED -> R.string.kernel_journal_paused
    KernelJournalEvent.CREATED -> R.string.kernel_journal_created
    KernelJournalEvent.CODE_CHANGED -> R.string.kernel_journal_codeChanged
    KernelJournalEvent.FOLDER_CODE_CHANGED -> R.string.kernel_journal_folderCodeChanged
    KernelJournalEvent.DEPOSIT_SETTING_CHANGED -> R.string.kernel_journal_depositSettingChanged
    KernelJournalEvent.ERASED -> R.string.kernel_journal_erased
    KernelJournalEvent.ERASED_BY_OWNER -> R.string.kernel_journal_erasedByOwner
    KernelJournalEvent.ERASURE_BLOCKED -> R.string.kernel_journal_erasureBlocked
    KernelJournalEvent.UNKNOWN -> R.string.kernel_journal_other
}
