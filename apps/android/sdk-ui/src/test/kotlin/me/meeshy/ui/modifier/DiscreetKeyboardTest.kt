package me.meeshy.ui.modifier

import android.view.inputmethod.EditorInfo
import com.google.common.truth.Truth.assertThat
import org.junit.Test

class DiscreetKeyboardTest {

    @Test
    fun `the keyboard is asked not to learn, and keeps every other option of the field`() {
        val options = EditorInfo.IME_ACTION_SEARCH or EditorInfo.IME_FLAG_NO_FULLSCREEN

        val asked = options.withoutLearning()

        assertThat(asked and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING).isNotEqualTo(0)
        assertThat(asked and EditorInfo.IME_MASK_ACTION).isEqualTo(EditorInfo.IME_ACTION_SEARCH)
        assertThat(asked and EditorInfo.IME_FLAG_NO_FULLSCREEN).isNotEqualTo(0)
        assertThat(asked.withoutLearning()).isEqualTo(asked)
    }
}
