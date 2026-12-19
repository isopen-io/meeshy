package me.meeshy.ui.component.input

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PhoneNumberHintChipTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theChipIsAbsentWhenTheSystemHasNoNumberToOffer() {
        compose.setContent { MeeshyTheme { PhoneNumberHintChipContent(isAvailable = false, onUse = {}) } }
        compose.onAllNodesWithTag(PHONE_NUMBER_HINT_CHIP_TAG).assertCountEquals(0)
    }

    @Test
    fun aTapOnTheChipAsksTheSystemForTheNumber() {
        var asked = 0
        compose.setContent { MeeshyTheme { PhoneNumberHintChipContent(isAvailable = true, onUse = { asked++ }) } }
        compose.onNodeWithTag(PHONE_NUMBER_HINT_CHIP_TAG, useUnmergedTree = true).performClick()
        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun anInternationalNumberFromTheSystemReachesTheFieldTrimmed() {
        assertThat(PhoneNumberHint.accepted(" +33 6 12 34 56 78 ")).isEqualTo("+33 6 12 34 56 78")
        assertThat(PhoneNumberHint.accepted("+447700900123")).isEqualTo("+447700900123")
    }

    @Test
    fun anEmptyOrNonNumericAnswerFillsNothing() {
        assertThat(PhoneNumberHint.accepted(null)).isNull()
        assertThat(PhoneNumberHint.accepted("  ")).isNull()
        assertThat(PhoneNumberHint.accepted("inconnu")).isNull()
        assertThat(PhoneNumberHint.accepted("+33")).isNull()
    }
}
