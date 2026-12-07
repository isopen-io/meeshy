package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.GameCopyLaws
import me.meeshy.sdk.model.game.GameIntegrationParser
import me.meeshy.sdk.model.game.GloryRank
import me.meeshy.sdk.model.game.LevelTierKey
import org.junit.Test

class FriendPreviewGameTest {

    private fun served(standing: String) =
        GameIntegrationParser.userGame("""{"visible":true,"standing":$standing,"treasury":null}""")

    private val voix = """{"level":42,"tier":"eclat","prestige":2,"flame":"brasier","rank":"voix","division":2,"division5":3,"glory":1200}"""

    @Test
    fun `le bloc porte le niveau, le palier, le rang, la division, la Gloire et la Flamme servis`() {
        val game = FriendPreviewGame.of(served(voix), "u1", hidden = false)!!

        assertThat(game.level).isEqualTo(42)
        assertThat(game.tier).isEqualTo(LevelTierKey.Eclat)
        assertThat(game.prestige).isEqualTo(2)
        assertThat(game.rank).isEqualTo(GloryRank.Voix)
        assertThat(game.division5).isEqualTo(3)
        assertThat(game.glory).isEqualTo(1200)
        assertThat(game.flame).isEqualTo(FlameFormKey.Brasier)
    }

    @Test
    fun `la Gloire et la Flamme qui ne sont pas servies ne se fabriquent pas`() {
        val game = FriendPreviewGame.of(
            served("""{"level":3,"tier":"lueur","prestige":0,"flame":null,"rank":"echo","division":1}"""),
            "u1",
            hidden = false,
        )!!

        assertThat(game.glory).isNull()
        assertThat(game.flame).isNull()
    }

    @Test
    fun `sans poche servie la jauge reste pleine plutot que de mentir`() {
        val game = FriendPreviewGame.of(served(voix), "u1", hidden = false)!!

        assertThat(game.levelProgress).isEqualTo(1.0)
    }

    @Test
    fun `le Mythe dit sa place, les autres rangs leur division`() {
        val mythe = FriendPreviewGame.of(
            served("""{"level":900,"tier":"quasar","prestige":0,"flame":null,"rank":"mythe","division":null,"mythic":{"number":42,"edition":1}}"""),
            "u1",
            hidden = false,
        )!!

        assertThat(mythe.rankLabel).isEqualTo(GameCopyLaws.mythicSeat(42))
        assertThat(mythe.division5).isNull()
        assertThat(FriendPreviewGame.of(served(voix), "u1", hidden = false)!!.rankLabel).isNotEqualTo(GameCopyLaws.rankName(GloryRank.Voix))
    }

    @Test
    fun `rien sous Jeu masque`() {
        assertThat(FriendPreviewGame.of(served(voix), "u1", hidden = true)).isNull()
    }

    @Test
    fun `un refus, un compte inconnu ou rien de servi ne dessinent pas de bloc`() {
        val refused = GameIntegrationParser.userGame("""{"visible":false,"standing":null,"treasury":null}""")

        assertThat(FriendPreviewGame.of(refused, "u1", hidden = false)).isNull()
        assertThat(FriendPreviewGame.of(served("null"), "u1", hidden = false)).isNull()
        assertThat(FriendPreviewGame.of(null, "u1", hidden = false)).isNull()
    }
}
