package me.meeshy.ui.component.bubble

import androidx.compose.runtime.Immutable
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.LanguageInfo

/**
 * One flag chip in a message's translation strip / language explorer.
 *
 * [code] is the normalized (trimmed, lowercase) language code. [info] is the
 * static [LanguageData] metadata (flag, native name, colour) or null when the
 * code matches no known language — the chip still renders with its raw code so
 * an exotic original language is never silently dropped. [isOriginal] marks the
 * message's source language; [isActive] marks the language currently displayed
 * as the bubble's primary text. [isTranslatable] marks a language the viewer has
 * configured but for which no translation exists yet — tapping it requests an
 * on-demand translation. A translatable chip is never [isActive] nor [isOriginal]
 * (it has no content to display).
 */
@Immutable
public data class LanguageChip(
    val code: String,
    val info: LanguageInfo?,
    val isOriginal: Boolean,
    val isActive: Boolean,
    val isTranslatable: Boolean = false,
)
