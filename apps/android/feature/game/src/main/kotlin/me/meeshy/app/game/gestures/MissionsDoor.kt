package me.meeshy.app.game.gestures

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import me.meeshy.app.game.GameFactChipItem
import me.meeshy.app.game.GameSpendRows
import me.meeshy.app.game.RequirementLabels
import me.meeshy.app.game.gameString
import me.meeshy.app.game.pages.GameChip
import me.meeshy.app.game.pages.GameNote
import me.meeshy.app.game.pages.currentLocale
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.GameCopyLaws
import me.meeshy.sdk.model.game.GameMissionLaws
import me.meeshy.sdk.model.game.GameNumberFormat
import me.meeshy.sdk.model.game.GameSpend
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La porte fermée du Rêve, à l'iso d'iOS `GameMissionsView` (#18179) : ce qu'il y a derrière, le seuil seul, puis la
 * rangée du seuil — ton niveau · requis · ce qu'il manque. Le niveau du joueur ne se lit qu'une fois, dans la rangée.
 */
@Composable
internal fun MissionsDoor(level: Int) {
    GameNote(gameString(GameCopyLaws.missionsLockedWhat()))
    GameNote(gameString(GameCopyLaws.missionsLocked()))
    GameRequirementChips(current = level, required = GameMissionLaws.MISSIONS_MIN_LEVEL, testTag = MISSIONS_REQUIREMENT_TAG)
}

/**
 * La rangée d'un seuil de niveau (iOS `GameSpendRows.requirement` rendue par `GameFactChipRow`). `record` dit « Au plus
 * haut » au lieu du niveau : une porte qui s'ouvre au plus haut niveau atteint (la joute) le nomme ainsi, comme iOS.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GameRequirementChips(
    current: Int,
    required: Int,
    testTag: String,
    modifier: Modifier = Modifier,
    record: Boolean = false,
) {
    val requirement = GameSpend.requirement(current.toLong(), required.toLong())
    val missingLevels = gameString(GameCopyLaws.levels(requirement.missing.toInt()))
    val resources = LocalContext.current.resources
    val locale = currentLocale()
    val items = GameSpendRows.requirement(
        requirement = requirement,
        labels = RequirementLabels(
            current = stringResource(if (record) R.string.game_concept_fact_record else R.string.game_concept_level_name),
            required = stringResource(R.string.game_concept_fact_required),
        ),
        format = { GameNumberFormat.formatCount(it.toInt(), locale) },
        missing = { amount -> resources.getString(R.string.game_spend_missing_unlock, amount) },
        record = record,
        formatMissing = { missingLevels },
    )
    FlowRow(
        modifier.testTag(testTag),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        items.forEach { GameChip(chipText(it)) }
    }
}

/** Une pastille dit « libellé valeur » ; celle du manque dit sa phrase entière. */
internal fun chipText(item: GameFactChipItem): String = if (item.short) item.sentence ?: item.label else "${item.label} ${item.value}"

internal const val MISSIONS_REQUIREMENT_TAG = "game.missions.requirement"
