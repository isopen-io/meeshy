package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.longClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.friend.FriendPreviewRelation
import me.meeshy.sdk.model.friend.FriendRowSignals
import me.meeshy.sdk.model.friend.FriendsOrderChoice
import me.meeshy.sdk.model.friend.FriendsOrderKey
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.ui.component.people.RequestAnswerPillsTags
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La vue Amis (#21605, #22022) : le rail de sections, la section « Amis » active à l'ouverture, « En attente » dans
 * « Amis », les boutons « écrire » et « caméra » de chaque ami, les boutons Cercles et Carnet de l'en-tête, la recherche.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendsTabTest {

    @get:Rule
    val compose = createComposeRule()

    // Une puce du kit se lit par son nom accessible (`MeeshyChip.name`) : son texte visible est retiré de
    // l'arbre sémantique (MeeshyChipCell), et une puce comptée dit « libellé, nombre ».
    private companion object {
        const val TO_ANSWER_CHIP = "To answer, 1"
        const val ALL_CHIP = "All"
        const val TO_ANSWER = "To answer"
        const val PENDING_SUBTITLE = "Pending"

        /** La puce « Classer » se lit « Classer : <tri courant> » (v3 L5). */
        const val SORT_ALPHABET = "Sort: Alphabet"
    }

    private fun received(id: String, from: String) = FriendRequest(
        id = id,
        senderId = from,
        receiverId = "me",
        status = "pending",
        sender = FriendRequestUser(id = from, username = from),
    )

    private fun sent(id: String, to: String) = FriendRequest(
        id = id,
        senderId = "me",
        receiverId = to,
        status = "pending",
        receiver = FriendRequestUser(id = to, username = to),
    )

    private fun friend(id: String) = FriendRequestUser(id = id, username = id)

    /** Un ami dont la dernière activité est servie : le tri « Activité récente » a sa donnée. */
    private fun active(id: String) = FriendRequestUser(id = id, username = id, lastActiveAt = "2026-01-01T10:00:00.000Z")

    private fun requests(received: List<FriendRequest> = emptyList(), sent: List<FriendRequest> = emptyList()) =
        RequestsUiState(
            received = RequestsListState(rows = received, synced = true),
            sent = RequestsListState(rows = sent, synced = true),
        )

    private fun suggesting(vararg ids: String) = DiscoverUiState(
        rows = ids.map { DiscoverRow(user = UserSearchResult(id = it, username = it), connect = ConnectAction.Connect) },
        isShowingSuggestions = true,
    )

    private var friends by mutableStateOf(emptyList<FriendRequestUser>())

    private fun show(
        requests: RequestsUiState,
        discover: DiscoverUiState,
        friends: List<FriendRequestUser> = emptyList(),
        actions: FriendsTabActions = FriendsTabActions(),
        signals: FriendRowSignals = FriendRowSignals.None,
        order: FriendsOrderChoice? = null,
    ) {
        this.friends = friends
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalFriendRowSignals provides signals) {
                    FriendsContent(
                        requests = requests,
                        discover = discover,
                        inviteOpen = false,
                        actions = actions,
                        friends = this.friends,
                        order = order,
                    )
                }
            }
        }
    }

    private val withPending get() = requests(received = listOf(received("r1", "alice")), sent = listOf(sent("r2", "bob")))

    @Test
    fun `a suggestion holds on one line like iOS - write, add and dismiss beside the name (#21930)`() {
        show(requests(), suggesting("zoe"))

        val name = compose.onNodeWithText("zoe", useUnmergedTree = true).getBoundsInRoot()
        val write = compose.onNodeWithContentDescription("Message zoe").getBoundsInRoot()
        val dismiss = compose.onNodeWithContentDescription("Dismiss zoe").getBoundsInRoot()

        assertThat(write.top).isLessThan(name.bottom)
        assertThat(write.bottom).isGreaterThan(name.top)
        assertThat(dismiss.top).isLessThan(name.bottom)
        assertThat(write.left).isGreaterThan(name.right)
    }

    @Test
    fun `the view opens on the friends chip, its sent requests under Pending`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        compose.onNodeWithText(PENDING_SUBTITLE).assertExists()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
        compose.onNodeWithText("Suggestions").assertDoesNotExist()
    }

    @Test
    fun `each section title carries its count, like the kit header of iOS (#22117)`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl"), friend("dina")))

        val friendsTitle = hasContentDescription("Friends, 2") and isHeading()
        val pendingTitle = hasContentDescription("$PENDING_SUBTITLE, 1") and isHeading()
        compose.onNode(friendsTitle).assertExists()
        // Deux amis posent deux lettres de l'index (C1) : « En attente » passe sous le pli de l'écran Robolectric
        // (320 × 470 dp), et une LazyColumn ne compose pas ce qui est hors de l'écran. La liste (la seule à défiler
        // verticalement, le rail défile en largeur) y descend d'abord.
        val list = hasScrollToIndexAction() and SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange)
        compose.onNode(list).performScrollToNode(pendingTitle)
        compose.onNode(pendingTitle).assertExists()
    }

    @Test
    fun `the friends chip is posed once the friends have loaded, not hidden by the loading`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))
        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertExists()

        friends = listOf(friend("carl"))
        compose.waitForIdle()

        compose.onNodeWithTag(SectionRailTags.RAIL).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
    }

    @Test
    fun `a chip the user chose is kept when the friends change again`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithContentDescription(TO_ANSWER_CHIP).performSemanticsAction(SemanticsActions.OnClick)
        friends = listOf(friend("carl"), friend("dina"))
        compose.waitForIdle()

        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText(PENDING_SUBTITLE).assertDoesNotExist()
    }

    @Test
    fun `All brings every section back`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        compose.onNodeWithContentDescription(ALL_CHIP).performSemanticsAction(SemanticsActions.OnClick)

        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText("Friends").assertExists()
        // Le titre se fond dans l'arbre fusionné (#22094) : useUnmergedTree, comme ailleurs dans le module.
        compose.onNodeWithText("Suggestions", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `fewer than three filled sections pose no rail and show everything`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertExists()
        compose.onNodeWithText("Suggestions").assertExists()
    }

    @Test
    fun `a search replaces the sections and the rail`() {
        show(withPending, DiscoverUiState(query = "zo", rows = emptyList(), isShowingSuggestions = false), friends = listOf(friend("carl")))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithText(TO_ANSWER).assertDoesNotExist()
        compose.onNodeWithText("Friends").assertDoesNotExist()
    }

    @Test
    fun `a friend row writes, and its photo glyph opens the attachment sheet, never the camera (v3 Q1)`() {
        val written = mutableListOf<Pair<String, ComposerLaunch?>>()
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl")),
            actions = FriendsTabActions(onWriteFriend = { id, launch -> written += id to launch }),
        )

        compose.onNodeWithContentDescription("Message carl").performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithContentDescription("Send a photo or a file to carl").performSemanticsAction(SemanticsActions.OnClick)

        assertThat(written).containsExactly(
            "carl" to null,
            "carl" to ComposerLaunch.Attachments,
        ).inOrder()
    }

    @Test
    fun `the photo glyph has no hidden long press of its own (v3 Q1)`() {
        show(requests(), suggesting(), friends = listOf(friend("carl")))

        val node = compose.onNodeWithContentDescription("Send a photo or a file to carl").fetchSemanticsNode()

        assertThat(node.config.contains(SemanticsActions.CustomActions)).isFalse()
        assertThat(node.config.contains(SemanticsActions.OnLongClick)).isFalse()
    }

    @Test
    fun `Classer leads the rail and reads its current sort (v3 L1, L5)`() {
        show(withPending, suggesting("zoe"), friends = listOf(friend("carl")))

        val sort = compose.onNodeWithContentDescription(SORT_ALPHABET).getBoundsInRoot()
        val all = compose.onNodeWithContentDescription(ALL_CHIP).getBoundsInRoot()

        assertThat(sort.left).isLessThan(all.left)
        compose.onNodeWithTag(FriendsOrderTags.ROW).assertDoesNotExist()
    }

    @Test
    fun `without a rail, Classer holds a row of its own (v3 L1)`() {
        show(requests(), suggesting(), friends = listOf(friend("carl")))

        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ROW).assertExists()
        compose.onNodeWithContentDescription(SORT_ALPHABET).assertExists()
    }

    @Test
    fun `without a friend there is nothing to sort, Classer is not posed (v3 L1)`() {
        show(requests(received = listOf(received("r1", "alice"))), suggesting("zoe"))

        compose.onNodeWithTag(FriendsOrderTags.ROW).assertDoesNotExist()
        compose.onNodeWithContentDescription(SORT_ALPHABET).assertDoesNotExist()
    }

    @Test
    fun `the menu offers only the sorts whose data is served, the current one announced (v3 L3, L5)`() {
        show(requests(), suggesting(), friends = listOf(friend("carl"), active("dina")))

        compose.onNodeWithContentDescription(SORT_ALPHABET).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "alphabet").assertIsSelected()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "activity").assertIsNotSelected()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "streak").assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "level").assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "rank").assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "seniority").assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "circle").assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.REVERSE).assertIsOff()
    }

    @Test
    fun `choosing a sort, then reversing it, reports each choice to the host (v3 L1)`() {
        val chosen = mutableListOf<FriendsOrderChoice>()
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl"), active("dina")),
            actions = FriendsTabActions(onOrderChange = { chosen += it }),
        )

        compose.onNodeWithContentDescription(SORT_ALPHABET).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithTag(FriendsOrderTags.ENTRY + "activity").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithContentDescription(SORT_ALPHABET).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithTag(FriendsOrderTags.REVERSE).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        assertThat(chosen).containsExactly(
            FriendsOrderChoice(FriendsOrderKey.ACTIVITY),
            FriendsOrderChoice(FriendsOrderKey.ALPHABET, reversed = true),
        ).inOrder()
    }

    @Test
    fun `the sort kept on the device is the one the chip reads (v3 L3, L5)`() {
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl"), active("dina")),
            order = FriendsOrderChoice(FriendsOrderKey.ACTIVITY),
        )

        compose.onNodeWithContentDescription("Sort: Recent activity").assertExists()
        compose.onNodeWithContentDescription(SORT_ALPHABET).assertDoesNotExist()
    }

    @Test
    fun `a kept sort whose data is no longer served falls back to the alphabet (v3 L3)`() {
        show(requests(), suggesting(), friends = listOf(friend("carl")), order = FriendsOrderChoice(FriendsOrderKey.ACTIVITY))

        compose.onNodeWithContentDescription(SORT_ALPHABET).assertExists()
    }

    @Test
    fun `under the circle sort each circle heads its friends (v3 L4)`() {
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl"), friend("dina")),
            signals = FriendRowSignals(levels = mapOf("carl" to RelationLevel.BLOOD, "dina" to RelationLevel.CLOSE)),
            order = FriendsOrderChoice(FriendsOrderKey.CIRCLE),
        )

        compose.onNode(hasContentDescription("Blood, 1") and isHeading()).assertExists()
        compose.onNode(hasContentDescription("Close, 1") and isHeading()).assertExists()
    }

    @Test
    fun `friends alone on screen are filtered by circle, each chip with its count (v3 M1)`() {
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl"), friend("dina"), friend("eve")),
            signals = FriendRowSignals(levels = mapOf("carl" to RelationLevel.BLOOD, "dina" to RelationLevel.CLOSE)),
        )

        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertExists()
        compose.onNode(hasContentDescription("Blood, 1") and !isHeading()).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Message carl").assertExists()
        compose.onNodeWithContentDescription("Message dina").assertDoesNotExist()
        compose.onNodeWithContentDescription("Message eve").assertDoesNotExist()
    }

    @Test
    fun `the filters are not posed while other sections share the screen, nor without a circle or presence to filter on (v3 M1)`() {
        show(
            withPending,
            suggesting("zoe"),
            friends = listOf(friend("carl")),
            signals = FriendRowSignals(levels = mapOf("carl" to RelationLevel.BLOOD)),
        )
        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertExists()

        // Deux puces se lisent « All » : celle du rail, la première, et celle des filtres.
        compose.onAllNodesWithContentDescription(ALL_CHIP).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        compose.onNodeWithTag(FriendsOrderTags.FILTERS).assertDoesNotExist()
    }

    @Test
    fun `a search answers in my own lists first, on the name I gave too (v3 M2)`() {
        show(
            withPending,
            DiscoverUiState(query = "ton", rows = emptyList(), isShowingSuggestions = false),
            friends = listOf(FriendRequestUser(id = "carl", username = "carl", contactName = "Tonton"), friend("dina")),
        )

        compose.onNodeWithContentDescription("Message Tonton").assertExists()
        compose.onNodeWithContentDescription("Message dina").assertDoesNotExist()
        compose.onNodeWithTag(SectionRailTags.RAIL).assertDoesNotExist()
        compose.onNodeWithTag(FriendsOrderTags.ROW).assertDoesNotExist()
    }

    @Test
    fun `a search does not repeat in the directory a person my lists already answered with (v3 M2)`() {
        show(
            requests(),
            DiscoverUiState(
                query = "ca",
                rows = listOf(DiscoverRow(user = UserSearchResult(id = "carl", username = "carl"), connect = ConnectAction.Contact)),
                isShowingSuggestions = false,
            ),
            friends = listOf(friend("carl")),
        )

        compose.onNodeWithContentDescription("Message carl").assertExists()
        compose.onNodeWithText("No user found").assertDoesNotExist()
    }

    @Test
    fun `a long press on a received request opens its preview, as a request to answer (v3 K1)`() {
        val previewed = mutableListOf<PreviewSubject>()
        show(
            requests(received = listOf(received("r1", "alice"))),
            suggesting("zoe"),
            actions = FriendsTabActions(onPreview = { previewed += it }),
        )

        compose.onNodeWithTag(REQUEST_ROW_TAG + "r1").performSemanticsAction(SemanticsActions.OnLongClick)
        compose.waitForIdle()

        assertThat(previewed.map { it.person.id to it.relation }).containsExactly("alice" to FriendPreviewRelation.RECEIVED)
    }

    @Test
    fun `a long press held on Accept opens the preview and does not answer the request (v3 K1)`() {
        val previewed = mutableListOf<PreviewSubject>()
        val accepted = mutableListOf<String>()
        show(
            requests(received = listOf(received("r1", "alice"))),
            suggesting("zoe"),
            actions = FriendsTabActions(onPreview = { previewed += it }, onAcceptRequest = { accepted += it }),
        )

        compose.onNodeWithTag(RequestAnswerPillsTags.ACCEPT).performTouchInput { longClick() }
        compose.waitForIdle()

        assertThat(previewed.map { it.person.id to it.relation }).containsExactly("alice" to FriendPreviewRelation.RECEIVED)
        assertThat(accepted).isEmpty()
    }

    @Test
    fun `a short tap on Accept still answers the request (v3 O2)`() {
        val previewed = mutableListOf<PreviewSubject>()
        val accepted = mutableListOf<String>()
        show(
            requests(received = listOf(received("r1", "alice"))),
            suggesting("zoe"),
            actions = FriendsTabActions(onPreview = { previewed += it }, onAcceptRequest = { accepted += it }),
        )

        compose.onNodeWithTag(RequestAnswerPillsTags.ACCEPT).performClick()
        compose.waitForIdle()

        assertThat(accepted).containsExactly("r1")
        assertThat(previewed).isEmpty()
    }

    @Test
    fun `a long press held on a friend's write button opens the preview, not the conversation (v3 K1)`() {
        val previewed = mutableListOf<PreviewSubject>()
        val written = mutableListOf<String>()
        show(
            requests(),
            suggesting(),
            friends = listOf(friend("carl")),
            actions = FriendsTabActions(onPreview = { previewed += it }, onWriteFriend = { id, _ -> written += id }),
        )

        compose.onNodeWithContentDescription("Message carl").performTouchInput { longClick() }
        compose.waitForIdle()

        assertThat(previewed.map { it.person.id to it.relation }).containsExactly("carl" to FriendPreviewRelation.FRIEND)
        assertThat(written).isEmpty()
    }

    @Test
    fun `a long press on a sent request and on a suggestion opens their preview, each with its own gestures (v3 K1)`() {
        val previewed = mutableListOf<PreviewSubject>()
        show(
            requests(sent = listOf(sent("r2", "bob"))),
            suggesting("zoe"),
            actions = FriendsTabActions(onPreview = { previewed += it }),
        )

        compose.onNodeWithTag(REQUEST_ROW_TAG + "r2").performSemanticsAction(SemanticsActions.OnLongClick)
        compose.onNodeWithContentDescription("Dismiss zoe").performTouchInput { longClick() }
        compose.waitForIdle()

        assertThat(previewed.map { it.person.id to it.relation }).containsExactly(
            "bob" to FriendPreviewRelation.SENT,
            "zoe" to FriendPreviewRelation.STRANGER,
        ).inOrder()
    }

    @Test
    fun `the header opens the circles and the phonebook`() {
        val opened = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme {
                Row { FriendsHeaderButtons(onOpenCircles = { opened += "circles" }, onOpenPhonebook = { opened += "phonebook" }) }
            }
        }

        compose.onNodeWithContentDescription("Circles").assertExists()
        compose.onNodeWithContentDescription("Address book").assertExists()
        compose.onNodeWithTag(PeopleScreenTags.CIRCLES).performSemanticsAction(SemanticsActions.OnClick)
        compose.onNodeWithTag(PeopleScreenTags.PHONEBOOK).performSemanticsAction(SemanticsActions.OnClick)

        assertThat(opened).containsExactly("circles", "phonebook").inOrder()
    }
}
