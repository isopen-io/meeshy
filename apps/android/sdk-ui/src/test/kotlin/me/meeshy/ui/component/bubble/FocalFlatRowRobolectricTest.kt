package me.meeshy.ui.component.bubble

import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalRowDensity
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationSuite
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FocalFlatRowRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private fun content(
        text: String = "Bonsoir à tous",
        isOutgoing: Boolean = false,
        isFirstInGroup: Boolean = true,
        isDeleted: Boolean = false,
        headsGroupIdentity: Boolean = isFirstInGroup,
        isLastInGroup: Boolean = true,
        bearsGroupTranslation: Boolean = isLastInGroup,
        translation: TranslationAction = TranslationAction.None,
    ) = BubbleContent(
        messageId = "m1",
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = false,
        originalText = null,
        senderName = "Mégane",
        showSenderName = false,
        isEdited = false,
        isDeleted = isDeleted,
        createdAtIso = "2026-10-01T07:48:00Z",
        isFirstInGroup = isFirstInGroup,
        isLastInGroup = isLastInGroup,
        headsGroupIdentity = headsGroupIdentity,
        bearsGroupTranslation = bearsGroupTranslation,
        translation = translation,
    )

    private val inFrench = TranslationAction.Translate("fr", TranslationAction.State.READY)
    private val verb = "See in French"

    private fun show(content: BubbleContent, callbacks: BubbleCallbacks = BubbleCallbacks.None) {
        compose.setContent {
            MeeshyTheme {
                FocalFlatRow(content = content, accentColor = Color.Blue, callbacks = callbacks)
            }
        }
    }

    @Test
    fun `the head of a group carries its author, the text sits under it`() {
        show(content())
        compose.onNodeWithText("Mégane", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("Bonsoir à tous", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `my own group head reads You, a continuation has no header`() {
        show(content(isOutgoing = true))
        compose.onNodeWithText("You", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `a continuation of the group repeats no identity`() {
        show(content(isFirstInGroup = false))
        assertThat(
            compose.onAllNodes(androidx.compose.ui.test.hasText("Mégane"), useUnmergedTree = true)
                .fetchSemanticsNodes(),
        ).isEmpty()
    }

    @Test
    fun `a long press on the text opens the message menu`() {
        var pressed = 0
        show(content(), BubbleCallbacks(onLongPress = { pressed++ }))
        compose.onNodeWithText("Bonsoir à tous", useUnmergedTree = true).performTouchInput { longClick() }
        assertThat(pressed).isEqualTo(1)
    }

    @Test
    fun `#16465 a long message opens on an excerpt that unfolds in place for good, with no collapse control`() {
        val long = (1..140).joinToString(" ") { "mot$it" }
        show(content(text = long))
        compose.onNodeWithText("Read more", useUnmergedTree = true).performClick()
        compose.onNodeWithText(long, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("Show less", useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("Read more", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `a deleted message is a muted line`() {
        show(content(isDeleted = true))
        compose.onNodeWithText("Message deleted", substring = true, useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `#21928 a row without flag nor reaction reserves no bottom line under its text`() {
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.testTag("row")) {
                    FocalFlatRow(content = content(isFirstInGroup = false), accentColor = Color.Blue)
                }
            }
        }
        val row = compose.onNodeWithTag("row").getUnclippedBoundsInRoot()
        val text = compose.onNodeWithText("Bonsoir à tous", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val gapUnderText = row.bottom - text.bottom
        assertThat(gapUnderText.value).isWithin(0.5f).of(FlatRowRhythm.of(FocalRowDensity.SCRIPT).paddingVertical.value)
    }

    @Test
    fun `#24664 a continuation that heads its group after a deleted head carries the author`() {
        show(content(isFirstInGroup = false, headsGroupIdentity = true))
        compose.onNodeWithText("Mégane", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `#24664 a deleted head hands its header on and shows no author itself`() {
        show(content(isDeleted = true, headsGroupIdentity = false))
        assertThat(
            compose.onAllNodes(androidx.compose.ui.test.hasText("Mégane"), useUnmergedTree = true)
                .fetchSemanticsNodes(),
        ).isEmpty()
    }

    @Test
    fun `#24663 the message that speaks for its group offers the translation even when it does not close the group`() {
        show(content(isLastInGroup = false, bearsGroupTranslation = true, translation = inFrench), BubbleCallbacks(onShowGroupLanguage = {}))
        compose.onNodeWithContentDescription(verb, useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `#26779 the thread shows the flag of the language, never the phrase, which is only spoken`() {
        show(content(bearsGroupTranslation = true, translation = inFrench), BubbleCallbacks(onShowGroupLanguage = {}))
        compose.onNodeWithContentDescription(verb, useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText(verb, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `#26779 the way back shows the flag of the message's own language, a message without one keeps the phrase`() {
        val translated = content(bearsGroupTranslation = true, translation = TranslationAction.ShowOriginal)
        var shown by mutableStateOf(translated.copy(originalLanguage = "es"))
        compose.setContent {
            MeeshyTheme { FocalFlatRow(content = shown, accentColor = Color.Blue, callbacks = BubbleCallbacks(onShowGroupLanguage = {})) }
        }
        compose.onNodeWithContentDescription("Show original", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("Show original", useUnmergedTree = true).assertDoesNotExist()
        shown = translated.copy(originalLanguage = null)
        compose.onNodeWithText("Show original", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    fun `#6122 a quoted voice without a transcription is named an audio, not an attachment`() {
        show(
            content().copy(
                replyToId = "q",
                replyToText = "",
                replyToSenderName = "Zoé",
                replyToMediaKind = ReplyMediaKind.File,
                replyToAudio = BubbleAudio(attachmentId = "v1", url = "https://cdn.example/v1.m4a"),
            ),
        )
        compose.onNodeWithText("Audio", substring = true, useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Attachment", substring = true, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `#24663 the last row of a group that does not speak for it offers nothing`() {
        show(content(isLastInGroup = true, bearsGroupTranslation = false, translation = inFrench))
        compose.onNodeWithContentDescription(verb, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `#24663 the gesture of the bottom line speaks for the whole group`() {
        val group = mutableListOf<String?>()
        val single = mutableListOf<String?>()
        show(
            content(bearsGroupTranslation = true, translation = inFrench),
            BubbleCallbacks(onShowLanguage = { single += it }, onShowGroupLanguage = { group += it }),
        )
        compose.onNodeWithContentDescription(verb, useUnmergedTree = true).performClick()
        assertThat(group).containsExactly("fr")
        assertThat(single).isEmpty()
    }

    @Test
    fun `#26433 the mark of a group tells the failed request of another member, and explores that member`() {
        val failed = TranslationSuite.Mark(bearer = "m1", about = "m0", action = TranslationAction.Translate("fr", TranslationAction.State.FAILED))
        val group = mutableListOf<String?>()
        var explored = 0
        show(
            content(bearsGroupTranslation = true, translation = inFrench).copy(suiteMark = failed),
            BubbleCallbacks(onShowGroupLanguage = { group += it }, onTranslate = {}, onTranslateGroup = { explored++ }),
        )
        compose.onNodeWithContentDescription(verb, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithContentDescription("Try again", useUnmergedTree = true).performClick()
        assertThat(group).containsExactly("fr")
        compose.onNodeWithContentDescription("Try again", useUnmergedTree = true).performTouchInput { longClick() }
        assertThat(explored).isEqualTo(1)
    }
}
