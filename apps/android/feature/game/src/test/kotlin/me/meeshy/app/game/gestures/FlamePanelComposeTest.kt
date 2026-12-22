package me.meeshy.app.game.gestures

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.FlameStatus
import me.meeshy.sdk.model.game.GameBlock
import me.meeshy.sdk.model.game.GameBlockParser
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le panneau de la Flamme, à l'iso d'iOS `GameFlamePanelView` (#25750) : le prix se lit dans la rangée de dépense et
 * jamais sur le bouton, le nombre de Veilleuses dans la tuile de la fiche ; réserve pleine, la carte le dit en une ligne.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class FlamePanelComposeTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private val served: GameBlock = checkNotNull(GameBlockParser.parse(BLOCK))

    private fun show(game: GameBlock) {
        compose.setContent {
            MeeshyTheme { Column { FlamePanel(game, GameGesturesUiState(), onBuyFreeze = {}, onRelight = {}) } }
        }
    }

    @Test
    fun `une reserve pleine se dit en une ligne et n offre aucun achat`() {
        show(served.copy(flame = served.flame.copy(freezes = 2, maxFreezes = 2)))

        compose.onNodeWithText(context.getString(R.string.game_flame_panel_freeze_full)).assertExists()
        compose.onAllNodesWithText(context.getString(R.string.game_flame_panel_freeze_take)).assertCountEquals(0)
    }

    @Test
    fun `le bouton de Veilleuse dit le geste, le prix reste dans la rangee`() {
        show(served.copy(flame = served.flame.copy(freezes = 1, maxFreezes = 2, freezePrice = 7)))

        val take = context.getString(R.string.game_flame_panel_freeze_take)
        compose.onNodeWithText(take).assertExists()
        assertThat(take).doesNotContain("7")
        compose.onAllNodesWithText(context.getString(R.string.game_flame_panel_freeze_full)).assertCountEquals(0)
    }

    @Test
    fun `une Flamme eteinte se rallume d un bouton sans prix`() {
        show(served.copy(flame = served.flame.copy(status = FlameStatus.Out, canRelight = true, relightPrice = 3)))

        val go = context.getString(R.string.game_flame_panel_relight_go)
        compose.onNodeWithText(go).assertExists()
        assertThat(go).doesNotContain("3")
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteractionCollection.assertCountEquals(expected: Int) {
        assertThat(fetchSemanticsNodes()).hasSize(expected)
    }

    private companion object {
        const val BLOCK = """
        {
          "level": {"level":100,"tier":"galaxie","score":80000,"floorScore":70000,"nextThreshold":null,"pointsToNext":0,
            "progress":1.0,"record":100,"prestige":1,"canPrestige":true,
            "ladder": {"level":142,"tier":"nebuleuse","floorScore":90000,"nextThreshold":91000,"pointsToNext":1000,
              "progress":0.25,"record":150,"cap":499,"isMax":false,"held":true,"levelMaxLifetime":160,
              "pastCycleRecords":[100],
              "step":{"level":150,"kind":"rank","target":6000,"current":5000,"met":false,"rank":"voix"},
              "steps":{"minted":3,"missionsDone":12,"flameRecord":9}},
            "sparks":5000,"sparksCycle":6000,"sparksLifetime":7000,"levelMaxLifetime":160,"sparksDebt":0},
          "glory": {"glory":70000,"rank":"polyglotte","division":2,"division5":3,
            "next":{"rank":"ambassadeur","division":3,"division5":5,"minGlory":130000},
            "gloryMissing":60000,"progress":0.1,"mythic":null},
          "treasury": {"held":12,"tier":"escarcelle","next":{"key":"coffret","minHeld":50,"missing":38},"access":[]},
          "mint": {"number":13,"price":1588,"edition":"silver","canMint":false,"missingPoints":300,"levelBefore":100,
            "levelAfter":100,"levelsLost":0,"gloryGained":0,"basePrice":1587,"costFactor":1.0,"costLevel":100},
          "missions": {"dayKey":"2026-10-20","prismDay":false,"unlocked":true,"items":[],"rerollAvailable":true},
          "chest": {"status":"ready",
            "odds":{"minPoints":500,"maxPoints":10000,"fragment":0.1666,"freeze":0.05,"minGlory":50,"maxGlory":1000,
              "bonusWhole":0.05,"bonusFifth":0.1666},
            "reward":null,"today":{"points":1721,"glory":172,"bonusWhole":1221,"bonusFifth":244}},
          "flame": {"days":8,"form":"flamme","bonusPercent":5,"freezes":1,"maxFreezes":2,"freezePrice":1,"relightPrice":3,
            "status":"lit","canRelight":false},
          "boosts": {"tailwind":1.25,"prismHour":{"startMinute":600,"endMinute":660,"multiplier":2.0}},
          "guideSeen": ["welcome"]
        }
        """
    }
}
