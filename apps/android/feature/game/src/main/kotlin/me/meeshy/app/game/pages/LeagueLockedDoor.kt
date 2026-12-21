package me.meeshy.app.game.pages

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.app.game.gestures.GameRequirementChips
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.GameLeague

/**
 * La porte fermée de la joute, à l'iso d'iOS `GameLeagueMineView` (#22789) : ce qu'il y a derrière, puis la rangée du
 * seuil — au plus haut · requis · ce qu'il manque. Le niveau du joueur ne se lit qu'une fois, dans la rangée.
 */
@Composable
internal fun LeagueLockedDoor(record: Int) {
    GameNote(stringResource(R.string.game2_league_locked_what))
    GameRequirementChips(current = record, required = GameLeague.MIN_LEVEL, testTag = LEAGUE_REQUIREMENT_TAG, record = true)
}

internal const val LEAGUE_REQUIREMENT_TAG = "game.league.requirement"
