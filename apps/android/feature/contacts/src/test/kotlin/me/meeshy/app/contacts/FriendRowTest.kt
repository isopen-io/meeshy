package me.meeshy.app.contacts

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.FriendRowSignals
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.avatar.AvatarListeningOrbitTestTag
import me.meeshy.ui.component.avatar.AvatarCircleBadgeTestTag
import me.meeshy.ui.component.chrome.FriendFlamePillTestTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import me.meeshy.ui.R as UiR

/** La ligne d'ami de la vue Amis v2 (#22466) : ce qu'elle montre n'est que ce qui est servi, et TalkBack le dit. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendRowTest {
    private companion object {
        /** Le caractère que tient un glyphe en ligne (`appendInlineContent`), puis l'espace fine qui le suit. */
        const val GLYPH = "\uFFFD"
        const val THIN_SPACE = "\u2009"
    }

    @get:Rule
    val compose = createComposeRule()

    private val nowMillis = 1_765_000_000_000L
    private fun iso(epochMillis: Long): String = java.time.Instant.ofEpochMilli(epochMillis).toString()
    private fun text(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    private val ines = FriendRequestUser(id = "ines", username = "ines.b", displayName = "Inès Benali")

    private fun show(friend: FriendRequestUser = ines, signals: FriendRowSignals = FriendRowSignals.None) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalFriendRowSignals provides signals) {
                    FriendRow(friend = friend, moodEmoji = null, onClick = {}, nowMillis = nowMillis)
                }
            }
        }
    }

    private fun streak(days: Int) = ConversationEngagementSnapshot(
        conversationId = "c1",
        totalPoints = 40,
        todayPoints = 0,
        streakDays = days,
        day = java.time.LocalDate.now().toString(),
    )

    /** Le texte de la ligne de détail, tel que servi à l'écran : chaque glyphe y occupe un caractère de remplacement. */
    private fun rawDetail(): String = compose.onNodeWithTag(FriendRowDetailTestTag, useUnmergedTree = true)
        .fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    /** Le texte de la ligne de détail, sans ses glyphes. */
    private fun detailWords(): String = rawDetail().replace(GLYPH, "").replace(THIN_SPACE, "")

    private fun speech(): String =
        compose.onNodeWithTag(FriendRowTestTag).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].first()

    @Test
    fun `un ami en ligne n'a plus de texte En ligne`() {
        show(ines.copy(isOnline = true, lastActiveAt = iso(nowMillis)))

        compose.onNodeWithText(text(UiR.string.presence_online), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `le nom, puis le pseudo, sans aucun signal servi ni detail`() {
        show()

        compose.onNodeWithText("Inès Benali", useUnmergedTree = true).assertExists()
        compose.onNodeWithText("@ines.b", useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(FriendRowDetailTestTag, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(FriendFlamePillTestTag, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(AvatarListeningOrbitTestTag, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `un Sang porte sa pastille de cercle, et son lien ne s'ecrit plus a cote (#24050)`() {
        show(signals = FriendRowSignals(levels = mapOf("ines" to RelationLevel.BLOOD)))

        compose.onNodeWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(FriendRowDetailTestTag, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText(text(UiR.string.circles_level_blood), useUnmergedTree = true).assertDoesNotExist()
        assertThat(speech()).contains(text(UiR.string.avatar_a11y_circle, text(UiR.string.circles_level_blood)))
    }

    @Test
    fun `une serie en cours pose la flamme ambre a cote du nom`() {
        show(signals = FriendRowSignals(streaks = mapOf("ines" to streak(12))))

        compose.onNodeWithTag(FriendFlamePillTestTag, useUnmergedTree = true).assertExists()
        assertThat(speech()).contains(text(UiR.string.friend_flame_days, "12"))
    }

    @Test
    fun `hors ligne depuis deux heures - l'horloge et l'age sur la ligne de detail, Vu il y a dans la phrase (#24050)`() {
        show(ines.copy(isOnline = false, lastActiveAt = iso(nowMillis - 2 * 3_600_000L)))

        assertThat(rawDetail()).startsWith(GLYPH)
        assertThat(detailWords()).isEqualTo(text(R.string.contacts_list_seen_hours, 2))
        assertThat(speech()).isEqualTo("Inès Benali, " + text(R.string.contacts_list_last_seen_hours, 2))
    }

    @Test
    fun `la phrase dit le nom, le cercle puis la flamme, dans cet ordre`() {
        show(
            signals = FriendRowSignals(
                levels = mapOf("ines" to RelationLevel.CLOSE),
                streaks = mapOf("ines" to streak(3)),
            ),
        )

        val circle = text(UiR.string.avatar_a11y_circle, text(UiR.string.circles_level_close))
        assertThat(speech()).isEqualTo("Inès Benali, $circle, " + text(UiR.string.friend_flame_days, "3"))
    }
}
