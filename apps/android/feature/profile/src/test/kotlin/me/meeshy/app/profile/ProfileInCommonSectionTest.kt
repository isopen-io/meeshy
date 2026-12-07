package me.meeshy.app.profile

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.profile.InCommonAccess
import me.meeshy.sdk.model.profile.InCommonCommunity
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonFriend
import me.meeshy.sdk.model.profile.InCommonList
import me.meeshy.sdk.model.profile.InCommonMedia
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.InCommonMediaPart
import me.meeshy.sdk.model.profile.UserInCommon
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProfileInCommonSectionTest {

    @get:Rule
    val compose = createComposeRule()

    private val context = RuntimeEnvironment.getApplication()

    private val served = UserInCommon(
        id = "u2",
        communities = InCommonList(InCommonAccess.Open, 1, listOf(InCommonCommunity(id = "c1", name = "Mehndi", memberCount = 42))),
        friends = InCommonList(
            InCommonAccess.Open,
            3,
            listOf(
                InCommonFriend(id = "f1", username = "mina", displayName = "Mina Okafor", circle = RelationLevel.CLOSE),
                InCommonFriend(id = "f2", username = "kwame"),
            ),
        ),
        media = InCommonMediaPart(
            InCommonAccess.Open,
            mapOf(InCommonMediaKind.IMAGE to 1, InCommonMediaKind.FILE to 1),
            listOf(
                InCommonMedia(id = "m1", kind = InCommonMediaKind.IMAGE, fileUrl = "https://cdn.test/a.jpg", conversationId = "g1"),
                InCommonMedia(id = "m2", kind = InCommonMediaKind.FILE, originalName = "plan.pdf", conversationId = "g2"),
            ),
        ),
    )

    private fun show(
        inCommon: UserInCommon,
        conversations: Int = 2,
        filter: InCommonMediaKind? = null,
        shownMedia: List<InCommonMedia>? = null,
        onOpenImage: (String) -> Unit = {},
        onOpenConversation: (String) -> Unit = {},
    ) = compose.setContent {
        val digest = checkNotNull(InCommonDigest.resolve(conversations, inCommon))
        MeeshyTheme(darkTheme = false) {
            androidx.compose.foundation.layout.Column(Modifier.verticalScroll(rememberScrollState())) {
                ProfileInCommonHeader(digest)
                ProfileInCommonParts(
                    digest = digest,
                    shownFilter = filter ?: digest.defaultFilter,
                    shownMedia = shownMedia ?: (filter ?: digest.defaultFilter)?.let { digest.media(it) }.orEmpty(),
                    accentHex = "6366F1",
                    onSelectFilter = {},
                    onOpenImage = onOpenImage,
                    onOpenConversation = onOpenConversation,
                )
            }
        }
    }

    @Test
    fun `le resume dit conversations communautes et amis`() {
        show(served)

        compose.onNodeWithText("2 conversations · 1 community · 3 friends").assertIsDisplayed()
    }

    @Test
    fun `les communautes les amis et les medias en commun se montrent`() {
        show(served)

        compose.onNodeWithTag(PROFILE_IN_COMMON_COMMUNITIES_TAG).assertIsDisplayed()
        compose.onNodeWithText("Mehndi").assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_IN_COMMON_FRIENDS_TAG).assertIsDisplayed()
        compose.onNodeWithText("Mina Okafor").assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TAG).performScrollTo().assertIsDisplayed()
    }

    @Test
    fun `une partie absente ou verrouillee ne laisse aucune trace`() {
        val locked = UserInCommon(
            id = "u2",
            communities = InCommonList(InCommonAccess.Locked(RelationLevel.COMMUNITY), null, null),
            friends = null,
            media = InCommonMediaPart(InCommonAccess.Locked(RelationLevel.ACQUAINTANCE), emptyMap(), emptyList()),
        )
        show(locked, conversations = 1)

        compose.onNodeWithTag(PROFILE_IN_COMMON_COMMUNITIES_TAG).assertDoesNotExist()
        compose.onNodeWithTag(PROFILE_IN_COMMON_FRIENDS_TAG).assertDoesNotExist()
        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TAG).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.profile_incommon_title)).assertIsDisplayed()
    }

    @Test
    fun `toucher une image l'ouvre en plein ecran`() {
        val opened = mutableListOf<String>()
        show(served, onOpenImage = { opened += it })

        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX + "m1").performScrollTo().performClick()

        assertThat(opened).hasSize(1)
    }

    @Test
    fun `toucher un fichier ouvre sa conversation`() {
        val opened = mutableListOf<String>()
        show(served, filter = InCommonMediaKind.FILE, onOpenConversation = { opened += it })

        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX + "m2").performScrollTo().performClick()

        assertThat(opened).containsExactly("g2")
    }

    @Test
    fun `la grille montre la page servie pour le type choisi`() {
        val page = listOf(InCommonMedia(id = "m9", kind = InCommonMediaKind.FILE, originalName = "devis.pdf", conversationId = "g3"))
        show(served, filter = InCommonMediaKind.FILE, shownMedia = page)

        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX + "m9").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag(PROFILE_IN_COMMON_MEDIA_TILE_TAG_PREFIX + "m2").assertDoesNotExist()
    }
}
