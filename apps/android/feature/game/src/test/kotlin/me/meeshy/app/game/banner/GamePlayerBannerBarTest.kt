package me.meeshy.app.game.banner

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.GameAttention
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBanner.Piece
import me.meeshy.sdk.model.game.GloryRank
import me.meeshy.sdk.model.game.LeagueKey
import me.meeshy.sdk.model.game.LevelTierKey
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le bandeau du joueur dessiné (#21581) — miroir de `PlayerBannerView` iOS : chaque pièce qui existe est SON bouton,
 * avec sa phrase TalkBack, et le toucher rend la pièce à l'hôte ; une pièce sans donnée ne se dessine pas.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class GamePlayerBannerBarTest {

    @get:Rule val compose = createComposeRule()

    private val banner = GamePlayerBanner(
        level = 12, tier = LevelTierKey.entries.first(), progress = 0.78, score = 900, nextLevel = 13, pointsToNext = 200,
        meeshes = 12,
        rank = GamePlayerBanner.Rank(rank = GloryRank.entries[1], division = 3, glory = 400, progress = 0.4),
        league = GamePlayerBanner.League(LeagueKey.entries.first(), place = 4),
        flame = GamePlayerBanner.Flame(FlameFormKey.entries.first(), days = 23),
        dailyMission = GamePlayerBanner.DailyMission(done = 1, total = 3),
        attention = GameAttention(chestReady = true, flameAtRisk = false),
    )

    private fun isButtonSaying(text: String) =
        SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button) and
            SemanticsMatcher("dit « $text »") { node ->
                node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it.contains(text) }
            }

    @Test
    fun `chaque piece qui existe est un bouton qui dit ce qu elle montre`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = {}) } }

        banner.pieces.forEach { piece ->
            compose.onNodeWithTag(playerBannerPieceTag(piece), useUnmergedTree = true).assertExists()
        }
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Flame), useUnmergedTree = true).assert(isButtonSaying("23"))
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Meesh), useUnmergedTree = true).assert(isButtonSaying("12"))
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Offering), useUnmergedTree = true).assert(isButtonSaying("Offrande"))
    }

    @Test
    fun `une piece sans donnee ne se dessine pas`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner.copy(trophies = null, treasury = null), onSelect = {}) } }

        compose.onNodeWithTag(playerBannerPieceTag(Piece.Treasury), useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Trophies), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `toucher une piece la rend a l hote`() {
        val touched = mutableListOf<Piece>()
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = { touched += it }) } }

        compose.onNodeWithTag(playerBannerPieceTag(Piece.Rank), useUnmergedTree = true).performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Offering), useUnmergedTree = true).performSemanticsAction(SemanticsActions.OnClick)

        assertThat(touched).containsExactly(Piece.Rank, Piece.Offering).inOrder()
    }

    @Test
    fun `l Offrande ouverte sur place pose son gain, dit en une phrase et annonce`() {
        val opened = banner.copy(attention = GameAttention(chestReady = false, flameAtRisk = false))
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(opened, onSelect = {}, offeringReward = 40) } }

        compose.onNodeWithTag(PLAYER_BANNER_OFFERING_REWARD_TAG, useUnmergedTree = true)
            .assert(SemanticsMatcher("dit « Offrande ouverte » et « 40 »") { node ->
                node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { "Offrande ouverte" in it && "40" in it }
            })
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite))
    }

    @Test
    fun `sans gain a dire, rien ne se pose a la place de l Offrande`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = {}) } }

        compose.onNodeWithTag(PLAYER_BANNER_OFFERING_REWARD_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `la banniere de profil du joueur passe sous le bandeau, muette pour TalkBack`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = {}, backdrop = "https://meeshy.me/u/banniere.jpg") } }

        compose.onNodeWithTag(PLAYER_BANNER_BACKDROP_TAG, useUnmergedTree = true)
            .assertExists()
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.ContentDescription))
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Flame), useUnmergedTree = true).assert(isButtonSaying("23"))
    }

    @Test
    fun `sans banniere de profil, l aplat reste seul`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = {}, backdrop = " ") } }

        compose.onNodeWithTag(PLAYER_BANNER_BACKDROP_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `le petit texte passe a l encre des qu une banniere de profil passe dessous`() {
        assertThat(playerBannerDetailColor(Color.Black, Color.Gray, overBackdrop = true)).isEqualTo(Color.Black)
        assertThat(playerBannerDetailColor(Color.Black, Color.Gray, overBackdrop = false)).isEqualTo(Color.Gray)
    }

    @Test
    fun `le reflet en cours laisse chaque piece a sa place et a sa phrase`() {
        compose.setContent { MeeshyTheme { GamePlayerBannerBar(banner, onSelect = {}, sheen = 0.5f) } }

        compose.onNodeWithTag(playerBannerPieceTag(Piece.Level), useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(playerBannerPieceTag(Piece.Meesh), useUnmergedTree = true).assert(isButtonSaying("12"))
    }
}
