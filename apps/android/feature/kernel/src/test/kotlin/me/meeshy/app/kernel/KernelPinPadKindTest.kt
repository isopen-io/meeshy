package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #22929 — le pavé du coffre s'ouvre dans la forme de son code, et l'autre clavier reste toujours à un geste. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelPinPadKindTest {

    @get:Rule val compose = createComposeRule()

    private var padsShown = 0
    private val submitted = mutableListOf<Pair<String, KernelCodeKind>>()
    private val served = mutableStateOf<KernelCodeKind?>(null)

    private fun pad(kind: KernelCodeKind?) {
        served.value = kind
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { code, typed -> submitted += code to typed }, kind = served.value) }
            }
        }
    }

    private fun gate(category: KernelCategory?) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) {
            MeeshyTheme {
                KernelUnlockGate(
                    info = KernelLockInfo(0, 3, nextConsequenceIsDestroy = false, nextPauseMs = 0, nextFailureDestroys = false), statusReads = 1, isWorking = false, createdWhileLeaving = false, creationUnconfirmed = false,
                    onUnlock = { null }, onCancel = {}, category = category, codeKind = KernelCodeKind.ALPHANUMERIC, onShown = { padsShown += 1 },
                )
            }
        }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun hasField() = compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty()
    private fun hasKeys() = compose.onAllNodes(hasContentDescription("5") and hasClickAction()).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `a digit code opens on the keys, and letters stay within reach`() {
        pad(KernelCodeKind.DIGITS)
        assertThat(hasKeys()).isTrue()
        compose.onNodeWithText(TO_LETTERS).performScrollTo().performClick()
        assertThat(hasField()).isTrue()
    }

    @Test
    fun `a letter code opens on its field, ready to type, and the keys stay within reach`() {
        pad(KernelCodeKind.ALPHANUMERIC)
        assertThat(hasField()).isTrue()
        compose.onNode(isFocused()).assertExists()
        compose.onNodeWithText(TO_DIGITS).performScrollTo().performClick()
        assertThat(hasKeys()).isTrue()
    }

    /** #26100 — la feuille d'ajout se fait d'abord entendre : son champ attend qu'on vienne à lui. */
    @Test
    fun `a letter code read after something else does not take the focus, until its keyboard is asked for`() {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalKernelReadsFirst provides true) {
                MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { _, _ -> }, kind = KernelCodeKind.ALPHANUMERIC) }
            }
        }

        assertThat(hasField()).isTrue()
        compose.onNode(isFocused()).assertDoesNotExist()
        compose.onNodeWithText(TO_DIGITS).performScrollTo().performClick()
        compose.onNodeWithText(TO_LETTERS).performScrollTo().performClick()
        compose.onNode(isFocused()).assertExists()
    }

    @Test
    fun `an unknown kind keeps the switch`() {
        pad(null)
        assertThat(hasKeys()).isTrue()
        compose.onNodeWithText(TO_LETTERS).performScrollTo().performClick()
        assertThat(hasField()).isTrue()
        assertThat(shows(TO_DIGITS)).isTrue()
    }

    @Test
    fun `a kind that arrives while a letter code is being typed does not lose it`() {
        pad(null)
        compose.onNodeWithText(TO_LETTERS).performScrollTo().performClick()
        compose.onNode(hasSetTextAction()).performTextInput("k7m2")

        compose.runOnIdle { served.value = KernelCodeKind.DIGITS }
        compose.waitForIdle()

        assertThat(hasField()).isTrue()
        assertThat(shows(TO_DIGITS)).isTrue()
    }

    @Test
    fun `the pad says which form the code was typed in`() {
        pad(KernelCodeKind.DIGITS)
        "849273".forEach { digit -> compose.onNode(hasContentDescription(digit.toString()) and hasClickAction()).performScrollTo().performClick() }
        compose.waitUntil(5_000) { submitted.isNotEmpty() }
        assertThat(submitted).containsExactly("849273" to KernelCodeKind.DIGITS)
    }

    @Test
    fun `the vault gate opens in the form of its code`() {
        gate(category = null)
        assertThat(hasField()).isTrue()
        assertThat(shows(TO_DIGITS)).isTrue()
    }

    @Test
    fun `a gate that appears says so, once, so the alert position is read ahead of the trial (22777)`() {
        gate(category = KernelCategory.VIDEO)
        compose.waitForIdle()
        assertThat(padsShown).isEqualTo(1)
    }

    @Test
    fun `a folder with its own code never takes the form of the vault`() {
        gate(category = KernelCategory.VIDEO)
        assertThat(hasKeys()).isTrue()
        assertThat(shows(TO_LETTERS)).isTrue()
    }

    private companion object {
        const val TO_LETTERS = "Alphanumeric code"
        const val TO_DIGITS = "Digit code"
    }
}
