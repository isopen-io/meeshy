@file:OptIn(ExperimentalComposeUiApi::class)

package me.meeshy.ui.modifier

import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.PlatformTextInputSession

/**
 * Le clavier n'apprend rien de ce qui se tape dans [content] (#26785) : ni suggestion, ni mot retenu. Compose ne porte pas
 * ce réglage dans `KeyboardOptions` ; il se pose sur la demande faite au clavier.
 */
@Composable
public fun DiscreetKeyboard(content: @Composable () -> Unit) {
    InterceptPlatformTextInput(interceptor = DiscreetInput, content = content)
}

private object DiscreetInput : PlatformTextInputInterceptor {
    override suspend fun interceptStartInputMethod(
        request: PlatformTextInputMethodRequest,
        nextHandler: PlatformTextInputSession,
    ): Nothing = nextHandler.startInputMethod(DiscreetRequest(request))
}

private class DiscreetRequest(private val request: PlatformTextInputMethodRequest) : PlatformTextInputMethodRequest {
    override fun createInputConnection(outAttributes: EditorInfo): InputConnection =
        request.createInputConnection(outAttributes).also {
            outAttributes.imeOptions = outAttributes.imeOptions.withoutLearning()
        }
}

internal fun Int.withoutLearning(): Int = this or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
