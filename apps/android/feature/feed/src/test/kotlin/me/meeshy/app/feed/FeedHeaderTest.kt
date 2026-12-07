package me.meeshy.app.feed

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.feed.R
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.model.relation.CircleAttention
import me.meeshy.sdk.model.relation.CircleSignal
import me.meeshy.sdk.model.relation.CircleSignalCause
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.friendsCircleMarkTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** L'en-tête « Feed » : boutons Réels, carte et Amis (#21316), bande de stories en accessoire du titre. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FeedHeaderTest {
    @get:Rule
    val compose = createComposeRule()

    private fun string(id: Int) = ApplicationProvider.getApplicationContext<android.content.Context>().getString(id)

    @Test
    fun `les boutons Reels, carte et Amis ouvrent leur ecran`() {
        var reels = 0
        var map = 0
        var friends = 0
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = { reels++ },
                    onOpenNearby = { map++ },
                    onOpenFriends = { friends++ },
                )
            }
        }

        compose.onNodeWithContentDescription(string(R.string.feed_header_reels)).performClick()
        compose.onNodeWithContentDescription(string(R.string.feed_header_map)).performClick()
        compose.onNodeWithContentDescription(string(R.string.feed_header_friends)).performClick()

        assertThat(reels).isEqualTo(1)
        assertThat(map).isEqualTo(1)
        assertThat(friends).isEqualTo(1)
        compose.onNodeWithText(string(R.string.feed_title)).assertIsDisplayed()
    }

    @Test
    fun `le bouton Amis porte la pastille des demandes recues et la dit a TalkBack`() {
        compose.setContent {
            MeeshyTheme {
                FeedHeader(listState = rememberLazyListState(), onOpenReels = {}, onOpenNearby = {}, friendsAttention = FriendsAttention(requests = 3, duoInvitation = false, play = false))
            }
        }

        compose.onNodeWithText("3").assertExists()
        compose.onNodeWithContentDescription(
            ApplicationProvider.getApplicationContext<android.content.Context>().getString(R.string.feed_header_friends_pending, 3),
        ).assertExists()
    }

    private val circleLevels = listOf(RelationLevel.BLOOD, RelationLevel.CLOSE, RelationLevel.FRIEND, RelationLevel.ACQUAINTANCE)

    private fun assertOnlyMark(level: RelationLevel?) {
        circleLevels.forEach { candidate ->
            val node = compose.onNodeWithTag(friendsCircleMarkTag(candidate), useUnmergedTree = true)
            if (candidate == level) node.assertExists() else node.assertDoesNotExist()
        }
    }

    @Test
    fun `une invitation en duo s'ajoute au chiffre, un duo a jouer ne pose plus rien et ne se dit plus (#22737)`() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = {},
                    onOpenNearby = {},
                    friendsAttention = FriendsAttention(requests = 2, duoInvitation = true, play = true),
                )
            }
        }

        compose.onNodeWithText("3").assertExists()
        assertOnlyMark(null)
        compose.onNodeWithContentDescription(
            context.getString(R.string.feed_header_friends_pending, 2) + context.getString(R.string.feed_header_friends_duo_invited),
        ).assertExists()
    }

    @Test
    fun `un cercle qui m'attend pose son icone dans le coin, le chiffre ne change pas, et TalkBack dit la raison (#22737)`() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = {},
                    onOpenNearby = {},
                    friendsAttention = FriendsAttention(
                        requests = 1,
                        duoInvitation = false,
                        play = false,
                        circles = listOf(CircleSignal(RelationLevel.CLOSE, CircleSignalCause.REQUEST)),
                    ),
                )
            }
        }

        compose.onNodeWithText("1").assertExists()
        assertOnlyMark(RelationLevel.CLOSE)
        compose.onNodeWithContentDescription(
            context.getString(R.string.feed_header_friends_pending, 1) +
                context.getString(
                    me.meeshy.ui.R.string.friends_attention_level_request,
                    context.getString(me.meeshy.ui.R.string.circles_level_close),
                ),
        ).assertExists()
    }

    @Test
    fun `plusieurs cercles m'attendent - l'icone change toutes les trois secondes et revient au premier (#22737)`() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    FeedHeader(
                        listState = rememberLazyListState(),
                        onOpenReels = {},
                        onOpenNearby = {},
                        friendsAttention = FriendsAttention(
                            requests = 0,
                            duoInvitation = false,
                            play = false,
                            circles = listOf(
                                CircleSignal(RelationLevel.BLOOD, CircleSignalCause.ELIGIBLE),
                                CircleSignal(RelationLevel.ACQUAINTANCE, CircleSignalCause.PROMOTION),
                            ),
                        ),
                    )
                }
            }
        }
        compose.mainClock.advanceTimeBy(100)
        assertOnlyMark(RelationLevel.BLOOD)

        compose.mainClock.advanceTimeBy(CircleAttention.ROTATION_MILLIS)
        assertOnlyMark(RelationLevel.ACQUAINTANCE)

        compose.mainClock.advanceTimeBy(CircleAttention.ROTATION_MILLIS)
        assertOnlyMark(RelationLevel.BLOOD)
    }

    @Test
    fun `sans cercle qui m'attend, aucune pastille de coin sur le bouton Amis`() {
        compose.setContent {
            MeeshyTheme { FeedHeader(listState = rememberLazyListState(), onOpenReels = {}, onOpenNearby = {}) }
        }

        assertOnlyMark(null)
    }

    @Test
    fun `au repos le titre tient la place et la bande de stories epinglee n'est pas montee`() {
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = {},
                    onOpenNearby = {},
                    pinnedBand = { Text("bande-stories") },
                )
            }
        }

        compose.onNodeWithText("bande-stories").assertDoesNotExist()
        compose.onNodeWithText(string(R.string.feed_title)).assertIsDisplayed()
    }
}
