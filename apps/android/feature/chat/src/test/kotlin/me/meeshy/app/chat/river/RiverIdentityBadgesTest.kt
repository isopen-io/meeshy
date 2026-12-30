package me.meeshy.app.chat.river

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.time.ZoneOffset
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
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
import me.meeshy.ui.component.AvatarPresenceDotTestTag
import me.meeshy.ui.component.LocalConversationViewers
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #20532 — sous un contour, le point de présence sort de l'avatar : l'en-tête d'identité de la Rivière ne le rogne pas.
 *
 * À `xxxhdpi` : Robolectric donne 35 px à toute ligne de texte, donc 9 dp ici ; à `mdpi`, les rangées seraient plus hautes
 * que sur un téléphone et la découpe ne toucherait plus rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w480dp-h900dp-xxxhdpi")
class RiverIdentityBadgesTest {

    @get:Rule
    val compose = createComposeRule()

    private val ring = AvatarRingDesign(
        key = "anneau",
        stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
    )

    private fun content(): RiverBubbleContent {
        val bubble = riverBubble("m1", "u1", 0, text = "Bonsoir").copy(
            viewingConversationId = "c1",
            senderProfile = ProfileSheetUser(userId = "u1", username = "alice"),
            senderRing = ServedProfileDecorItem(pack = "contours", item = "anneau"),
        )
        return RiverRenderingBuilder.build(
            geometry = RiverThreadMapping.geometry(listOf(bubble)),
            bubbles = listOf(bubble),
            storyRing = { StoryRingState.None },
            zone = ZoneOffset.UTC,
            locale = Locale.FRANCE,
        ).contents.single()
    }

    @Test
    fun `l'en-tete d'identite de la riviere ne rogne pas le point de l'auteur`() {
        val viewers = MutableStateFlow(ConversationViewers().applying(ViewingEvent.Arrived(ViewingChange("u1", "c1"))))
        compose.setContent {
            CompositionLocalProvider(
                LocalReduceMotion provides true,
                LocalConversationViewers provides viewers,
                LocalAvatarRingResolver provides AvatarRingResolver { worn -> ring.takeIf { worn != null } },
            ) {
                MeeshyTheme {
                    Box(Modifier.padding(48.dp)) {
                        RiverBubble(content = content(), contentWidth = 240.dp, actions = RiverBubbleActions())
                    }
                }
            }
        }

        val dot = compose.onNodeWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true)
        val shown = dot.getBoundsInRoot()
        val whole = dot.getUnclippedBoundsInRoot()

        assertThat((whole.right - whole.left).value).isGreaterThan(0f)
        listOf(shown.left to whole.left, shown.top to whole.top, shown.right to whole.right, shown.bottom to whole.bottom)
            .forEach { (seen, real) -> assertWithMessage("$shown au lieu de $whole").that(seen.value).isWithin(0.01f).of(real.value) }
    }
}
