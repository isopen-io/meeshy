package me.meeshy.app.game

import android.content.Context
import android.content.res.Configuration
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.util.Locale
import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.GameAttention
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBannerCopy
import me.meeshy.sdk.model.game.LeagueKey
import me.meeshy.sdk.model.game.LevelTierKey
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Le bandeau du joueur se dit dans la langue de l'interface, avec les mots d'iOS (#21001). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GamePlayerBannerCopyResolutionTest {

    private fun resourcesIn(tag: String) = Locale.forLanguageTag(tag).let { locale ->
        val base = RuntimeEnvironment.getApplication() as Context
        val configuration = Configuration(base.resources.configuration).apply { setLocale(locale) }
        base.createConfigurationContext(configuration).resources
    }

    private val banner = GamePlayerBanner(
        level = 12, tier = LevelTierKey.Eclat, progress = 0.78, score = 900, nextLevel = 13, pointsToNext = 200,
        meeshes = 12, league = GamePlayerBanner.League(LeagueKey.Jade, place = 4),
        flame = GamePlayerBanner.Flame(FlameFormKey.entries.first(), days = 23),
        attention = GameAttention(chestReady = true, flameAtRisk = false),
    )

    @Test
    fun `la phrase entiere se dit en francais, jointe par la virgule de la langue`() {
        val said = GameCopy.resolve(resourcesIn("fr"), GamePlayerBannerCopy.accessibilityLabel(banner))

        assertThat(said).startsWith("Ta lumière au niveau 12, Éclat, ")
        assertThat(said).contains("vers le 13")
        assertThat(said).contains("4e")
        assertThat(said).contains("Flamme 23")
        assertThat(said).endsWith("Offrande prête")
        assertThat(said).doesNotContain("game2")
    }

    @Test
    fun `en arabe la phrase se joint par la virgule arabe`() {
        val said = GameCopy.resolve(resourcesIn("ar"), GamePlayerBannerCopy.accessibilityLabel(banner))

        assertThat(said).contains("، ")
        assertThat(said).doesNotContain(", ")
    }

    @Test
    fun `la place suit l ordinal de la langue`() {
        val english = (1..4).map { GameCopy.resolve(resourcesIn("en"), GamePlayerBannerCopy.place(it)) }
        assertThat(english).containsExactly("1st", "2nd", "3rd", "4th").inOrder()
        assertThat(GameCopy.resolve(resourcesIn("en"), GamePlayerBannerCopy.place(12))).isEqualTo("12th")
        assertThat(GameCopy.resolve(resourcesIn("fr"), GamePlayerBannerCopy.place(1))).isEqualTo("1re")
        assertThat(GameCopy.resolve(resourcesIn("fr"), GamePlayerBannerCopy.place(2))).isEqualTo("2e")
    }

    @Test
    fun `chaque piece-bouton a une phrase non vide`() {
        val res = resourcesIn("fr")
        GamePlayerBannerCopy.texts(banner).pieceLabels.forEach { (piece, label) ->
            assertWithMessage(piece.name).that(GameCopy.resolve(res, label)).isNotEmpty()
        }
    }
}
