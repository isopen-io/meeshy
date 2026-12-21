package me.meeshy.app.chat

import android.graphics.Rect
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** TEMPORAIRE (#25472) : relève les bornes de la ligne de saisie sous Robolectric, pour diagnostiquer la CI. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerLineDiagnosticTest {

    @get:Rule
    val compose = createComposeRule()

    private var view: View? = null
    private var screenWidthDp = 0

    @Composable
    private fun Probe() {
        view = LocalView.current
        screenWidthDp = LocalConfiguration.current.screenWidthDp
    }

    private fun dump(title: String): String {
        val v = view
        val visible = Rect().also { v?.getGlobalVisibleRect(it) }
        val metrics = v?.resources?.displayMetrics
        val header = "DIAG $title screenWidthDp=$screenWidthDp view=${v?.width}x${v?.height} root=${v?.rootView?.width} " +
            "visible=$visible density=${metrics?.density} widthPx=${metrics?.widthPixels}"
        val nodes = compose.onAllNodes(SemanticsMatcher("any") { true }, useUnmergedTree = true).fetchSemanticsNodes()
        return header + "\n" + nodes.joinToString("\n") { n ->
            val cd = n.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()
            val tag = n.config.getOrNull(SemanticsProperties.TestTag)
            val text = n.config.getOrNull(SemanticsProperties.Text)?.joinToString()
            "#${n.id} cd=$cd tag=$tag text=$text root=${n.boundsInRoot} win=${n.boundsInWindow} placed=${n.layoutInfo.isPlaced}"
        }
    }

    @Test
    fun `diag ligne seule au focus dans un hote de 600`() {
        compose.setContent {
            Probe()
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.width(600.dp)) {
                    ComposerInputRow(
                        fieldValue = TextFieldValue(""),
                        onFieldChange = {},
                        placement = ComposerOneLineLayout.placement(ComposerOneLineLayout.Context(fieldFocused = true)),
                        trailing = emptyList(),
                        showsPlus = true,
                        attachmentTrayOpen = false,
                        sendEnabled = false,
                        accentColor = Color.Blue,
                        atRest = false,
                        actions = ComposerLineActions(
                            onToggleTray = {}, onRequestVoice = {}, onWand = {}, onMention = {}, onEmojiRail = {},
                            onLargeEmojis = {}, onPickLanguage = {}, onSend = {}, onCamera = {}, onLibrary = {},
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        throw AssertionError(dump("ligne-focus-600"))
    }

    @Test
    fun `diag composeur avec un texte court`() {
        compose.setContent {
            Probe()
            MeeshyTheme(darkTheme = false) {
                ChatComposer(
                    draft = "Salut", draftRevision = 0, canSend = true, isEditing = false,
                    affordances = ComposerAffordances(
                        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
                        canSendAudios = true, canSendLocations = true, canSendLinks = true,
                    ),
                    slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                    clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                    onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                    onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                    foldable = false, startsMinimized = false, onMinimizedChange = {},
                    editingOriginalText = null,
                    effects = me.meeshy.sdk.model.MessageEffects(), onToggleEffect = {}, onSelectEphemeralChoice = {},
                    offersMentions = false,
                    onPanelOpenChange = {},
                )
            }
        }
        compose.waitForIdle()
        throw AssertionError(dump("composeur-salut"))
    }
}
