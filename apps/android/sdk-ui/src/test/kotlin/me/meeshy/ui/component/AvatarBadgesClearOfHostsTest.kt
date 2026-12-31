package me.meeshy.ui.component

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import me.meeshy.sdk.model.presence.ConversationViewers
import me.meeshy.sdk.model.presence.ViewingChange
import me.meeshy.sdk.model.presence.ViewingEvent
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AvatarRingResolver
import me.meeshy.ui.appearance.LocalAvatarRingResolver
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFooterRow
import me.meeshy.ui.component.focal.FocalIdentityChip
import me.meeshy.ui.component.focal.FocalIdentityHeader
import me.meeshy.ui.component.focal.FocalRowInput
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowOutfit
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #20532 — sous un contour, les badges d'un avatar sortent de son empreinte : AUCUN hôte du SDK ne les rogne. Le témoin
 * compare ce que l'arbre montre du badge à ce qu'il est : un `clip`, une ombre ou une opacité posés autour de l'avatar
 * rendent un rectangle plus petit.
 *
 * À `xxxhdpi` : Robolectric donne 35 px à toute ligne de texte, donc 9 dp ici ; à `mdpi`, les rangées seraient plus hautes
 * que sur un téléphone et la découpe ne toucherait plus rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w480dp-h900dp-xxxhdpi")
class AvatarBadgesClearOfHostsTest {

    @get:Rule
    val compose = createComposeRule()

    private val served = ServedProfileDecorItem(pack = "contours", item = "anneau")
    private val ring = AvatarRingDesign(
        key = "anneau",
        stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
    )
    private val viewers = MutableStateFlow(ConversationViewers().applying(ViewingEvent.Arrived(ViewingChange("u1", "c1"))))

    private val message = BubbleContent(
        messageId = "m1",
        viewingConversationId = "c1",
        text = "Bonsoir",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = "Alice",
        showSenderName = true,
        senderProfile = ProfileSheetUser(userId = "u1", username = "alice"),
        isEdited = false,
        isDeleted = false,
        createdAtIso = "2026-10-01T07:48:00Z",
        isFirstInGroup = true,
        senderRing = served,
    )

    private fun show(host: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalReduceMotion provides true,
                    LocalConversationViewers provides viewers,
                    LocalAvatarRingResolver provides AvatarRingResolver { worn -> ring.takeIf { worn != null } },
                ) { Box(Modifier.padding(48.dp)) { host() } }
            }
        }
        compose.waitForIdle()
    }

    private fun assertDotIsWhole() {
        val dot = compose.onNodeWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true)
        val shown = dot.getBoundsInRoot()
        val whole = dot.getUnclippedBoundsInRoot()

        assertThat((whole.right - whole.left).value).isGreaterThan(0f)
        listOf(shown.left to whole.left, shown.top to whole.top, shown.right to whole.right, shown.bottom to whole.bottom)
            .forEach { (seen, real) -> assertWithMessage("$shown au lieu de $whole").that(seen.value).isWithin(0.01f).of(real.value) }
    }

    @Test
    fun `le pied d'identite d'une bulle ne rogne pas le point de l'auteur`() {
        show { BubbleFooterRow(message, onColor = Color.Black, onSenderTap = {}) }
        assertDotIsWhole()
    }

    @Test
    fun `l'en-tete d'identite focal laisse la place du point de l'auteur`() {
        show { FocalIdentityHeader(FocalRowInput.of(message), onSenderTap = {}) }
        assertDotIsWhole()
    }

    @Test
    fun `la puce d'identite du focus ne rogne pas le point de l'auteur`() {
        show { FocalIdentityChip(message, accent = Color.Blue, onSenderTap = {}) }
        assertDotIsWhole()
    }

    @Test
    fun `une ligne de personne estompee ne rogne pas le point`() {
        show {
            MeeshyPersonRow(
                title = "Alice",
                outfit = MeeshyPersonRowOutfit.Muted,
                avatar = { MeeshyAvatar(name = "Alice", size = 44.dp, presence = PresenceState.ONLINE, decorRing = served) },
            )
        }
        assertDotIsWhole()
    }

    @Test
    fun `le visage habille d'une epingle de carte n'est rogne ni par son disque ni par son ombre`() {
        show {
            MeeshyMapPin(
                label = "Alice",
                dress = { MeeshyAvatar(name = "Alice", size = 48.dp, presence = PresenceState.ONLINE, decorRing = served) },
            ) {}
        }
        assertDotIsWhole()
    }
}
