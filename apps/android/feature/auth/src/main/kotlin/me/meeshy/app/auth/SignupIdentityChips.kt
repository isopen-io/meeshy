package me.meeshy.app.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.auth.R
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.auth.LanguageStepSelection
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal const val SIGNUP_CHIPS_TAG: String = "signup.chips"
internal const val SIGNUP_IDENTITY_CHIP_TAG: String = "signup.chips.identity"
internal const val SIGNUP_LANGUAGE_CHIP_TAG: String = "signup.chips.language"

private val CHIP_MIN_HEIGHT = 48.dp
private val CHIP_CHEVRON = 16.dp

/**
 * Ce que l'inscription a DÉDUIT, en deux puces compactes (#23998) : l'identité (`@pseudo`, tirée de l'adresse) et
 * la langue de lecture (tirée de l'appareil). Rien ne s'explique au repos ; chaque puce se touche pour modifier —
 * la première ouvre l'édition du nom affiché, du pseudo et du mot de passe facultatif, la seconde le choix de la langue.
 */
@Composable
internal fun SignupIdentityChips(
    state: SignupUiState,
    onIdentity: () -> Unit,
    onLanguagePicked: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var showLanguagePicker by remember { mutableStateOf(false) }
    val code = state.form.systemLanguage
    val languageName = remember(code) { LanguageStepSelection.selectedLanguageName(code) }
    val flag = remember(code) { LanguageData.info(code)?.flag.orEmpty() }
    val handle = "@${state.shownUsername}"

    Row(
        modifier = modifier.fillMaxWidth().testTag(SIGNUP_CHIPS_TAG),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SignupChip(
            label = handle,
            description = stringResource(R.string.signup_identity_chip_description, handle),
            enabled = !state.isSubmitting,
            onClick = onIdentity,
            modifier = Modifier.weight(1f, fill = false).testTag(SIGNUP_IDENTITY_CHIP_TAG),
        )
        SignupChip(
            label = listOf(flag, languageName).filter { it.isNotEmpty() }.joinToString(" "),
            description = stringResource(R.string.signup_language_chip_description, languageName),
            enabled = !state.isSubmitting,
            onClick = { showLanguagePicker = true },
            modifier = Modifier.testTag(SIGNUP_LANGUAGE_CHIP_TAG),
        )
    }

    if (showLanguagePicker) {
        LanguagePickerSheet(
            selectedCode = code,
            onSelect = { picked ->
                onLanguagePicked(picked)
                showLanguagePicker = false
            },
            onDismiss = { showLanguagePicker = false },
        )
    }
}

/** Une puce : une valeur déduite et le chevron qui dit qu'elle se modifie. Cible de 48 dp, annoncée comme un bouton. */
@Composable
private fun SignupChip(
    label: String,
    description: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = MeeshyTheme.tokens
    val shape = RoundedCornerShape(MeeshyRadius.md)
    Row(
        modifier = modifier
            .heightIn(min = CHIP_MIN_HEIGHT)
            .clip(shape)
            .background(tokens.inputBackground, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description }
            .padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            color = tokens.textPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false).clearAndSetSemantics { },
        )
        Icon(
            imageVector = MeeshyIcons.ChevronDown,
            contentDescription = null,
            tint = MeeshyPalette.Indigo500,
            modifier = Modifier.size(CHIP_CHEVRON),
        )
    }
}
