package me.meeshy.app.feed

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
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
import me.meeshy.ui.component.chrome.FRIENDS_PLAY_MARK_TAG
import me.meeshy.ui.component.chrome.FRIENDS_STREAK_MARK_TAG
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

    @Test
    fun `une invitation en duo s'ajoute au chiffre, un duo a jouer pose la flamme, et TalkBack dit les deux (#21604)`() {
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
        compose.onNodeWithTag(FRIENDS_PLAY_MARK_TAG, useUnmergedTree = true).assertExists()
        compose.onNodeWithContentDescription(
            context.getString(R.string.feed_header_friends_pending, 2) +
                context.getString(R.string.feed_header_friends_duo_invited) +
                context.getString(R.string.feed_header_friends_duo_play),
        ).assertExists()
    }

    @Test
    fun `une flamme d'amitie a tenir, sans rien a repondre, pose la flamme ambre sans chiffre et TalkBack la dit (D2)`() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = {},
                    onOpenNearby = {},
                    friendsAttention = FriendsAttention(requests = 0, duoInvitation = false, play = false, streakDue = true),
                )
            }
        }

        compose.onNodeWithTag(FRIENDS_STREAK_MARK_TAG, useUnmergedTree = true).assertExists()
        compose.onNodeWithContentDescription(
            context.getString(R.string.feed_header_friends) + context.getString(R.string.feed_header_friends_streak),
        ).assertExists()
    }

    @Test
    fun `une demande en attente l'emporte sur la flamme a tenir - le chiffre seul (D2)`() {
        compose.setContent {
            MeeshyTheme {
                FeedHeader(
                    listState = rememberLazyListState(),
                    onOpenReels = {},
                    onOpenNearby = {},
                    friendsAttention = FriendsAttention(requests = 1, duoInvitation = false, play = false, streakDue = true),
                )
            }
        }

        compose.onNodeWithText("1").assertExists()
        compose.onNodeWithTag(FRIENDS_STREAK_MARK_TAG, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sans duo a jouer, aucune flamme sur le bouton Amis`() {
        compose.setContent {
            MeeshyTheme { FeedHeader(listState = rememberLazyListState(), onOpenReels = {}, onOpenNearby = {}) }
        }

        compose.onNodeWithTag(FRIENDS_PLAY_MARK_TAG, useUnmergedTree = true).assertDoesNotExist()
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
