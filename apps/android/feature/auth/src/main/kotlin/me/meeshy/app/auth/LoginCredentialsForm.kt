package me.meeshy.app.auth

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import me.meeshy.feature.auth.R
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.auth.AuthActionButton
import me.meeshy.ui.component.auth.AuthContentType
import me.meeshy.ui.component.auth.AuthTextField
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** The selected account's password prompt — iOS `LoginView.selectedAccountView`. */
@Composable
internal fun SelectedAccountForm(
    account: SavedAccount,
    state: AuthUiState,
    viewModel: AuthViewModel,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            IconButton(onClick = viewModel::deselectAccount) {
                Icon(MeeshyIcons.Back, contentDescription = stringResource(R.string.registration_back))
            }
            Spacer(modifier = Modifier.width(MeeshySpacing.sm))
            MeeshyAvatar(name = account.shortName, size = 40.dp, imageUrl = account.avatarUrl)
            Column(modifier = Modifier.padding(start = MeeshySpacing.md)) {
                Text(
                    text = account.shortName,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                )
                Text(
                    text = "@${account.username}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textMuted,
                )
            }
        }

        LoginPasswordField(
            value = state.password,
            onValueChange = viewModel::onPasswordChange,
            enabled = !state.isSubmitting,
            onGo = viewModel::login,
            modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.lg),
        )

        KeepSignedInToggle(state = state, onChange = viewModel::onKeepSignedInChange)

        AuthErrorMessage(
            text = state.errorText(),
            byToast = state.refusalGoesToToast,
            modifier = Modifier.padding(top = MeeshySpacing.md),
        )

        AuthActionButton(
            title = stringResource(R.string.login_button),
            onClick = viewModel::login,
            enabled = state.canSubmit,
            isLoading = state.isSubmitting,
            modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.xl),
        )
    }
}

internal const val LOGIN_IDENTIFIER_TAG: String = "login.identifier"
internal const val LOGIN_CONTINUE_TAG: String = "login.continue"
internal const val LOGIN_FORGOT_PASSWORD_TAG: String = "login.forgotPassword"
internal const val LOGIN_SIGNUP_TAG: String = "login.signup"

/**
 * La connexion en UN écran et UN bouton (#23997, miroir iOS et web) : l'identifiant — e-mail, téléphone ou
 * pseudo —, le mot de passe FACULTATIF, « Me connecter ». La porte se lit de la saisie ([AuthViewModel.continueLogin]) ;
 * « Mot de passe oublié ? » ne paraît qu'après un refus du mot de passe.
 */
@Composable
internal fun NormalLoginForm(
    state: AuthUiState,
    viewModel: AuthViewModel,
    showBackToPicker: Boolean,
    onForgotPassword: () -> Unit,
) {
    if (showBackToPicker) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            TextButton(onClick = viewModel::backToSavedAccounts) {
                Icon(MeeshyIcons.Back, contentDescription = null, tint = MeeshyTheme.tokens.textMuted)
                Text(
                    text = stringResource(R.string.login_saved_accounts),
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Medium,
                    color = MeeshyTheme.tokens.textMuted,
                    modifier = Modifier.padding(start = MeeshySpacing.xs),
                )
            }
        }
    }

    AuthTextField(
        value = state.username,
        onValueChange = viewModel::onUsernameChange,
        title = stringResource(R.string.login_identifier_label),
        icon = MeeshyIcons.Person,
        contentType = AuthContentType.LoginIdentifier,
        imeAction = ImeAction.Next,
        enabled = !state.isSubmitting,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = if (showBackToPicker) MeeshySpacing.md else MeeshySpacing.none)
            .testTag(LOGIN_IDENTIFIER_TAG),
    )

    LoginPasswordField(
        value = state.password,
        onValueChange = viewModel::onPasswordChange,
        enabled = !state.isSubmitting,
        onGo = viewModel::continueLogin,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = MeeshySpacing.lg),
    )

    KeepSignedInToggle(state = state, onChange = viewModel::onKeepSignedInChange)

    AuthErrorMessage(
        text = state.errorText(),
        byToast = state.refusalGoesToToast,
        modifier = Modifier.padding(top = MeeshySpacing.md),
    )

    AuthActionButton(
        title = stringResource(state.continueLabelRes),
        onClick = viewModel::continueLogin,
        enabled = state.canContinue,
        isLoading = state.isSubmitting,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = MeeshySpacing.xxl)
            .testTag(LOGIN_CONTINUE_TAG),
    )

    if (state.offersForgotPassword) {
        TextButton(
            onClick = onForgotPassword,
            enabled = !state.isSubmitting,
            modifier = Modifier.padding(top = MeeshySpacing.xs).testTag(LOGIN_FORGOT_PASSWORD_TAG),
        ) {
            Text(
                text = stringResource(R.string.login_forgot_password),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = MeeshyTheme.tokens.textMuted,
            )
        }
    }
}

/** « Je veux créer un compte ! » — UN lien, en dégradé de marque, sans question devant (#24060). */
@Composable
internal fun LoginSignupLink(enabled: Boolean, onSignUp: () -> Unit, modifier: Modifier = Modifier) {
    TextButton(onClick = onSignUp, enabled = enabled, modifier = modifier.testTag(LOGIN_SIGNUP_TAG)) {
        BasicText(
            text = stringResource(R.string.login_signup_link),
            style = MaterialTheme.typography.bodyMedium.merge(
                TextStyle(
                    brush = Brush.horizontalGradient(listOf(MeeshyPalette.Purple700, MeeshyPalette.Purple600)),
                    fontWeight = FontWeight.SemiBold,
                ),
            ),
        )
    }
}

/** La phrase d'erreur de l'écran : celle du catalogue, avec son argument s'il en a un (#25978), sinon la raison servie. */
@Composable
internal fun AuthUiState.errorText(): String? =
    errorRes?.let { res -> errorArg?.let { stringResource(res, it) } ?: stringResource(res) } ?: errorMessage

/** Un refus se dit dans la pastille (#26116) ; ce qui GUIDE la saisie reste sous les champs : compte verrouillé, compte sans mot de passe, champ manquant. */
internal val AuthUiState.refusalGoesToToast: Boolean
    get() = errorRes !in GUIDING_ERRORS

private val GUIDING_ERRORS = setOf(
    R.string.login_door_needs_password_or_email,
    R.string.login_error_required,
    R.string.login_error_password_not_set,
    R.string.login_error_locked,
    R.string.login_error_locked_until,
)
