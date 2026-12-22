package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La bulle est dense, et sa réaction se pose à cheval sur son coin (#21927, iOS `BubbleReactionsOverlay`) :
 * - la bande de réactions descend de 18 dp sous le bord bas de la bulle — son centre à 7 dp sous ce bord — que le
 *   smiley d'ajout du dernier message reçu soit là ou non, et ne couvre jamais l'heure du pied ;
 * - une carte posée sous un texte vide (la carte de contenu remplace son lien, #21338) n'a pas de ligne vide au-dessus
 *   d'elle : seul le rembourrage haut du corps (10 dp, iOS `BubbleStandardLayout+TextBubble`) la sépare du bord.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleDensityAndReactionAnchorTest {

    @get:Rule
    val compose = createComposeRule()

    private fun bubble(
        text: String = "Trois images pour le plein écran",
        isLastReceived: Boolean = false,
        reactions: List<ReactionEntry> = listOf(ReactionEntry(emoji = "❤️", count = 1)),
        isOutgoing: Boolean = false,
    ) = BubbleContent(
        messageId = "m-1",
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = "2026-12-05T10:36:00Z",
        deliveryStatus = DeliveryStatus.Sent,
        isPending = false,
        reactions = reactions,
        isLastReceivedMessage = isLastReceived,
    )

    private val callbacks = BubbleCallbacks(onReactionClick = {}, onAddReaction = {})

    private fun subtree(tag: String): List<SemanticsNode> =
        compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().let { root ->
            generateSequence(listOf(root)) { level -> level.flatMap { it.children }.takeIf { it.isNotEmpty() } }.flatten().toList()
        }

    private fun clock(nodes: List<SemanticsNode>) = nodes.first { node ->
        node.config.getOrNull(SemanticsProperties.Text).orEmpty().any { CLOCK.matches(it.text) }
    }

    private fun heart(nodes: List<SemanticsNode>) = nodes.first { node ->
        node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { "❤️" in it }
    }

    private fun Float.dp() = with(compose.density) { toDp().value }

    private fun assertStraddlesTheCornerBelowTheClock(content: BubbleContent) {
        compose.setContent {
            MeeshyTheme { MessageBubble(content = content, callbacks = callbacks, modifier = Modifier.testTag(ROW)) }
        }
        compose.waitForIdle()
        val nodes = subtree(ROW)
        val clockBottom = clock(nodes).boundsInRoot.bottom
        val pill = heart(nodes).boundsInRoot
        assertWithMessage("la pastille couvre l'heure (haut de la pastille au-dessus du bas de l'heure, en dp)")
            .that((pill.top - clockBottom).dp()).isAtLeast(0f)
        // Le bord bas de la bulle est à 8 dp sous l'heure (iOS `footerBottomInset`) : la pastille le chevauche.
        val bubbleBottom = clockBottom + with(compose.density) { MeeshySpacing.sm.toPx() }
        assertWithMessage("la pastille ne chevauche pas le bord bas de la bulle")
            .that(pill.top < bubbleBottom && pill.bottom > bubbleBottom).isTrue()
        assertWithMessage("le centre de la pastille est à 7 dp sous le bord de la bulle (iOS restingOffset − stripHeight / 2)")
            .that((pill.center.y - bubbleBottom).dp()).isWithin(1.5f).of(7f)
    }

    @Test
    fun `la reaction du dernier message recu, smiley d'ajout compris, chevauche le coin sans couvrir l'heure`() =
        assertStraddlesTheCornerBelowTheClock(bubble(isLastReceived = true))

    @Test
    fun `le smiley d'ajout est tout a gauche, avant les reactions`() {
        compose.setContent {
            MeeshyTheme { MessageBubble(content = bubble(isLastReceived = true), callbacks = callbacks, modifier = Modifier.testTag(ROW)) }
        }
        compose.waitForIdle()
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val label = context.getString(me.meeshy.ui.R.string.bubble_add_reaction)
        val nodes = subtree(ROW)
        val add = nodes.first { label in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }.boundsInRoot
        assertWithMessage("le smiley d'ajout suit la réaction").that(add.right).isAtMost(heart(nodes).boundsInRoot.left)
        assertWithMessage("le smiley d'ajout est du côté droit").that(add.left).isLessThan(clock(nodes).boundsInRoot.left)
    }

    @Test
    fun `la reaction d'un message recu ordinaire chevauche le coin sans couvrir l'heure`() =
        assertStraddlesTheCornerBelowTheClock(bubble(isLastReceived = false))

    @Test
    fun `la reaction d'un message envoye chevauche le coin sans couvrir l'heure`() =
        assertStraddlesTheCornerBelowTheClock(bubble(isOutgoing = true))

    @Test
    fun `une carte sous un texte vide n'a aucune ligne vide au-dessus d'elle`() {
        compose.setContent {
            MeeshyTheme {
                MessageBubble(
                    content = bubble(text = "", reactions = emptyList(), isOutgoing = true),
                    modifier = Modifier.testTag(ROW),
                    bodyAccessory = { Box(Modifier.fillMaxWidth().height(120.dp).testTag(CARD)) },
                )
            }
        }
        compose.waitForIdle()
        val rowTop = compose.onNodeWithTag(ROW, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top
        val cardTop = compose.onNodeWithTag(CARD, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top
        assertWithMessage("vide au-dessus de la carte, en dp")
            .that((cardTop - rowTop).dp()).isWithin(0.5f).of(MeeshySpacing.smPlus.value)
    }

    private companion object {
        val CLOCK = Regex("""\d{1,2}[:h.]\d{2}""")
        const val ROW = "bulle"
        const val CARD = "carte"
    }
}
