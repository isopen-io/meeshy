package me.meeshy.app.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlin.math.abs
import kotlin.math.sqrt
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.app.chat.share.ShareRecipientsZone
import me.meeshy.app.chat.share.ShareRecipientsZoneActions
import me.meeshy.app.chat.share.ShareRecipientsZoneSnapshot
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.presence.ConversationPeekSubject
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekMember
import me.meeshy.sdk.model.share.ShareRecipient
import me.meeshy.sdk.model.share.ShareRecipientsZoneContent
import me.meeshy.sdk.model.share.ShareRecipientsZoneState
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AvatarRingResolver
import me.meeshy.ui.appearance.LocalAvatarRingResolver
import me.meeshy.ui.component.LocalConversationPeekers
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.avatar.AvatarPeekBadgeTestTag
import me.meeshy.ui.component.presenceDotTag
import me.meeshy.ui.profile.PeerMood
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #26878 — l'en-tête du fil porte le contour de l'interlocuteur, badges hors de lui, sans que la bande dépliée les rogne ; et
 * les destinataires récents du partage gardent entiers leur point de présence et 👀, qui débordent l'avatar même sans contour.
 *
 * À `xxxhdpi` : à `mdpi`, Robolectric donne 35 dp à une ligne de texte et la découpe ne toucherait plus rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w480dp-h900dp-xxxhdpi")
class ChatAvatarBadgesClearOfHostsTest {

    @get:Rule
    val compose = createComposeRule()

    private val worn = ServedProfileDecorItem(pack = "contours", item = "anneau")
    private val ring = AvatarRingDesign(
        key = "anneau",
        stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
    )

    private fun show(direction: LayoutDirection = LayoutDirection.Ltr, host: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalReduceMotion provides true,
                    LocalLayoutDirection provides direction,
                    LocalPresenceStore provides presenceStore(live = mapOf("u1" to PresenceState.ONLINE)),
                    LocalConversationPeekers provides MutableStateFlow(ConversationPeekers(mapOf("c1" to setOf("u1")))),
                    LocalAvatarRingResolver provides AvatarRingResolver { worn -> ring.takeIf { worn != null } },
                ) { Box(Modifier.padding(48.dp)) { host() } }
            }
        }
        compose.waitForIdle()
    }

    private fun tagged(tag: String): SemanticsNodeInteraction = compose.onNodeWithTag(tag, useUnmergedTree = true)

    private fun SemanticsNodeInteraction.assertWhole() {
        val shown = getBoundsInRoot()
        val whole = getUnclippedBoundsInRoot()

        assertThat((whole.right - whole.left).value).isGreaterThan(0f)
        listOf(shown.left to whole.left, shown.top to whole.top, shown.right to whole.right, shown.bottom to whole.bottom)
            .forEach { (seen, real) -> assertWithMessage("$shown au lieu de $whole").that(seen.value).isWithin(0.5f).of(real.value) }
    }

    /** L'écart du badge à l'axe du visage, ramené à la diagonale où il se pose. */
    private fun SemanticsNodeInteraction.distanceFromFace(): Float {
        val badge = getUnclippedBoundsInRoot()
        val face = tagged(FACE).getUnclippedBoundsInRoot()
        return abs((badge.left + badge.right).value - (face.left + face.right).value) / 2f * sqrt(2f)
    }

    @Composable
    private fun HeaderAvatar(context: AvatarContext, decorRing: ServedProfileDecorItem?, presence: PresenceState?, mood: String?) =
        Box(Modifier.testTag(FACE)) {
            ChatHeaderAvatar(
                name = "Awa",
                door = ChatHeaderAvatarDoor.PROFILE,
                accentColor = MeeshyPalette.Indigo500,
                imageUrl = null,
                presence = presence,
                isUser = true,
                onOpenProfile = {}, onOpenDetails = {}, onToggle = {},
                context = context,
                mood = mood?.let { PeerMood(statusId = "s1", emoji = it) },
                peek = ChatHeaderPeek(ConversationPeekSubject("c1", "Awa", peerUserId = "u1", members = listOf(PeekMember("u1", "Awa")))) {},
                decorRing = decorRing,
            )
        }

    private fun header(context: AvatarContext, decorRing: ServedProfileDecorItem?, mood: String? = null, direction: LayoutDirection = LayoutDirection.Ltr) =
        show(direction) { HeaderAvatar(context, decorRing, PresenceState.ONLINE, mood) }

    private fun assertClearOfFace(context: AvatarContext) {
        val face = context.size / 2f
        val layout = AvatarBadgeLayout(context.size.toFloat())
        val dot = layout.presence()

        assertThat(tagged(presenceDotTag(PresenceState.ONLINE)).distanceFromFace()).isAtLeast(face + dot.width / 2f - 0.5f)
        assertThat(tagged(AvatarPeekBadgeTestTag).distanceFromFace()).isAtLeast(face + requireNotNull(layout.peek).width / 2f - 0.5f)
    }

    @Test
    fun `replie, le point et le regard se posent hors du contour de l'interlocuteur`() {
        header(AvatarContext.ConversationHeaderCollapsed, worn)
        assertClearOfFace(AvatarContext.ConversationHeaderCollapsed)
    }

    @Test
    fun `deplie, de droite a gauche aussi`() {
        header(AvatarContext.ConversationHeaderExpanded, worn, direction = LayoutDirection.Rtl)
        assertClearOfFace(AvatarContext.ConversationHeaderExpanded)
    }

    @Test
    fun `sans contour, rien ne bouge`() {
        header(AvatarContext.ConversationHeaderCollapsed, null)
        val footprint = AvatarContext.ConversationHeaderCollapsed.size.toFloat()
        val dot = AvatarBadgeLayout(footprint).presence()

        assertThat(tagged(presenceDotTag(PresenceState.ONLINE)).distanceFromFace())
            .isWithin(0.5f).of((dot.centerX - footprint / 2f) * sqrt(2f))
    }

    @Test
    fun `la bande depliee ne rogne pas l'humeur d'un avatar a contour`() {
        show {
            ChatConversationExpandedBand(
                title = "Awa",
                accentColor = Color.Blue,
                otherUnread = 0,
                encryption = null,
                onBack = {}, onToggle = {}, onTitleTap = {},
                subtitle = {},
                avatar = { HeaderAvatar(AvatarContext.ConversationHeaderExpanded, worn, presence = null, mood = "🔥") },
            )
        }

        compose.onNodeWithText("🔥", useUnmergedTree = true).assertWhole()
        tagged(AvatarPeekBadgeTestTag).assertWhole()
    }

    private val recent = ShareRecipient.conversation("c1", "Awa", ShareRecipient.Detail.Direct, null, null, peerUserId = "u1")

    @Test
    fun `un destinataire recent garde entiers son point et le regard`() {
        show {
            ShareRecipientsZone(
                state = ShareRecipientsZoneState(
                    content = ShareRecipientsZoneContent.Listing,
                    recents = listOf(recent),
                    conversations = emptyList(), people = emptyList(), communities = emptyList(),
                    offersGroupCreation = false,
                    groupCandidates = emptyList(),
                ),
                snapshot = ShareRecipientsZoneSnapshot(presenceOf = { PresenceState.ONLINE }),
                accentColor = MeeshyPalette.Indigo500,
                actions = ShareRecipientsZoneActions({}, {}, {}, {}),
            )
        }
        tagged(presenceDotTag(PresenceState.ONLINE)).assertWhole()
        tagged(AvatarPeekBadgeTestTag).assertWhole()
    }

    private companion object {
        const val FACE = "face"
    }
}
