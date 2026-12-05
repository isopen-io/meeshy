package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.poll.PollCard
import me.meeshy.sdk.model.poll.PollCardFace
import me.meeshy.sdk.model.poll.PollCardState
import me.meeshy.sdk.model.poll.PollOptionRow
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.presentation.MeeshySheetPresence
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** La feuille « Résultats du sondage », montée tant que le contrôleur désigne un message (#21277). */
@Composable
internal fun PollResultsSheetHost(polls: ChatPollController?, accent: Color) {
    if (polls == null) return
    val target by polls.resultsFor.collectAsStateWithLifecycle()
    MeeshySheetPresence(item = target) { messageId ->
        val poll by remember(polls, messageId) { polls.polls.map { it[messageId] }.distinctUntilChanged() }
            .collectAsStateWithLifecycle(initialValue = polls.polls.value[messageId])
        val missed by remember(polls, messageId) { polls.missed.map { messageId in it }.distinctUntilChanged() }
            .collectAsStateWithLifecycle(initialValue = messageId in polls.missed.value)
        PollResultsSheet(
            state = PollCard.stateOf(poll, missed, System.currentTimeMillis()),
            accent = accent,
            onDismiss = polls::closeResults,
        )
    }
}

/**
 * LES RÉSULTATS D'UN SONDAGE (#21277) — miroir de `poll-results-sheet.tsx` (`apps/web`) : « En direct » tant qu'il est
 * ouvert, sa question, chaque option avec sa part et son nombre de voix, le choix du lecteur, puis les votants. La
 * feuille lit le même cache que la carte : un vote ou un décompte poussé s'y voit sans la rouvrir.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PollResultsSheet(
    state: PollCardState,
    accent: Color,
    onDismiss: () -> Unit,
) {
    MeeshyModalSheet(onDismissRequest = onDismiss, containerColor = MeeshyTheme.tokens.backgroundPrimary) {
        val sheet = this
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            ) {
                Text(
                    text = stringResource(R.string.poll_results_title),
                    style = MaterialTheme.typography.titleMedium,
                    color = MeeshyTheme.tokens.textPrimary,
                    modifier = Modifier
                        .weight(1f)
                        .semantics { heading() },
                )
                if (state is PollCardState.Shown) {
                    Text(
                        text = stringResource(if (state.face.open) R.string.poll_results_live else R.string.poll_card_closed),
                        style = MaterialTheme.typography.labelMedium,
                        color = if (state.face.open) accent else MeeshyTheme.tokens.textSecondary,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
            }
            when (state) {
                PollCardState.Loading -> ResultsCaption(stringResource(R.string.poll_card_loading))
                PollCardState.Unavailable -> ResultsCaption(stringResource(R.string.poll_card_unavailable))
                is PollCardState.Shown -> PollResultsBody(state.face, accent)
            }
            TextButton(onClick = { sheet.dismiss() }, modifier = Modifier.align(Alignment.End)) {
                Text(stringResource(R.string.poll_results_close), color = accent)
            }
        }
    }
}

@Composable
private fun PollResultsBody(face: PollCardFace, accent: Color) {
    Text(
        text = face.question,
        style = MaterialTheme.typography.bodyLarge,
        fontWeight = FontWeight.SemiBold,
        color = MeeshyTheme.tokens.textPrimary,
    )
    face.rows.forEach { row -> PollResultRow(row, accent) }
    ResultsCaption(
        if (face.totalVoters == 0) {
            stringResource(R.string.poll_results_empty)
        } else {
            stringResource(R.string.poll_card_voters, face.totalVoters)
        },
    )
}

@Composable
private fun PollResultRow(row: PollOptionRow, accent: Color) {
    val summary = stringResource(R.string.poll_option_summary, row.text, row.percent, row.votes)
    val mine = stringResource(R.string.poll_option_mine)
    val label = if (row.mine) summary + RESULT_LABEL_SEPARATOR + mine else summary
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clearAndSetSemantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = row.text,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (row.mine) FontWeight.SemiBold else FontWeight.Normal,
                    color = MeeshyTheme.tokens.textPrimary,
                )
                if (row.mine) {
                    Text(text = mine, style = MaterialTheme.typography.labelSmall, color = accent)
                }
            }
            Text(
                text = stringResource(R.string.poll_card_percent, row.percent) + RESULT_COUNT_SEPARATOR + row.votes,
                style = MaterialTheme.typography.bodyMedium,
                color = MeeshyTheme.tokens.textSecondary,
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(RESULT_BAR_HEIGHT)
                .clip(RoundedCornerShape(RESULT_BAR_HEIGHT))
                .background(accent.copy(alpha = RESULT_TRACK_ALPHA)),
        ) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth((row.percent / RESULT_PERCENT_SCALE).coerceIn(0f, 1f))
                    .background(accent),
            )
        }
    }
}

@Composable
private fun ResultsCaption(text: String) {
    Text(text = text, style = MaterialTheme.typography.labelMedium, color = MeeshyTheme.tokens.textSecondary)
}

private val RESULT_BAR_HEIGHT = 6.dp
private const val RESULT_TRACK_ALPHA = 0.16f
private const val RESULT_PERCENT_SCALE = 100f
private const val RESULT_LABEL_SEPARATOR = ", "
private const val RESULT_COUNT_SEPARATOR = " · "
