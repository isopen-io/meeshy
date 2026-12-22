@file:OptIn(ExperimentalMaterial3Api::class)

package me.meeshy.app.auth

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.auth.R
import me.meeshy.sdk.model.auth.SignupField
import me.meeshy.sdk.model.auth.SignupPrimaryAction
import me.meeshy.sdk.model.auth.SignupSubmitError
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.auth.AuthContentType
import me.meeshy.ui.component.auth.AuthTextField
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.formColumnWidth
import me.meeshy.ui.component.input.PhoneNumberHintChip

internal const val SIGNUP_EMAIL_TAG: String = "signup.email"
internal const val SIGNUP_PRIMARY_TAG: String = "signup.primary"
internal const val SIGNUP_SIGN_IN_TAG: String = "signup.signIn"
internal const val SIGNUP_LEGAL_TAG: String = "signup.legal"
private const val LEGAL_TERMS_LINK = "signup.legal.terms"
private const val LEGAL_PRIVACY_LINK = "signup.legal.privacy"

private const val PHASE_RESPONSE = 0.42f
private const val PHASE_DAMPING = 0.8f
private const val PHASE_SCALE_FROM = 0.97f
private const val REDUCED_FADE_MS = 200
private const val INACTIVE_ALPHA = 0.6f
private val PRIMARY_MIN_HEIGHT = 52.dp
private val PHASE_GAP = MeeshySpacing.xxl

/**
 * L'inscription épurée (iOS `SignupView`, #23998) : téléphone, e-mail, « S'inscrire ». UN écran qui se déplie à
 * mesure que la saisie avance — le téléphone d'abord, l'adresse dès qu'un numéro plausible existe, puis deux puces
 * compactes qui disent ce qui a été DÉDUIT (`@pseudo`, langue de lecture) et se touchent pour le modifier. Aucune
 * note sous un champ au repos ; la seule ligne sous le bouton est la phrase légale. Une phase parue ne disparaît jamais.
 *
 * L'écran ne décide de rien : phases, refus, état du bouton viennent de [SignupUiState], au-dessus
 * des cœurs purs `SignupPhases` / `SignupForm`. Aucune attente ne précède la saisie ni ne la suit.
 */
@Composable
fun SignupScreen(
    onClose: () -> Unit,
    onRegistered: () -> Unit,
    onSignIn: () -> Unit = onClose,
    onOpenTerms: () -> Unit = {},
    onOpenPrivacy: () -> Unit = {},
    onOpenSignInLink: () -> Unit = {},
    onOpenForgotPassword: () -> Unit = {},
    viewModel: SignupViewModel = hiltViewModel(),
    codeEntry: @Composable () -> EmailVerificationViewModel = { hiltViewModel(key = SIGNUP_CODE_ENTRY_KEY) },
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val scroll = rememberScrollState()
    val actions = remember(viewModel) {
        SignupCardActions(
            onDisplayNameChange = viewModel::onDisplayNameChange,
            onUsernameChange = viewModel::onUsernameChange,
            onSuggestionPicked = viewModel::onUsernameSuggestionPicked,
            onPasswordChange = viewModel::onPasswordChange,
            onSubmit = viewModel::onPrimary,
            onSignIn = { viewModel.onSwitchToLogin(); onSignIn() },
        )
    }

    val takenActions = remember(viewModel) {
        SignupEmailTakenActions(
            onItsMe = viewModel::requestSignInLink,
            onNotMe = viewModel::claimEmail,
            onForgotPassword = viewModel::onForgotPassword,
        )
    }
    val latestOpenSignInLink by rememberUpdatedState(onOpenSignInLink)
    val latestOpenForgotPassword by rememberUpdatedState(onOpenForgotPassword)
    LaunchedEffect(viewModel) {
        viewModel.effect.collect { effect ->
            when (effect) {
                SignupEffect.OpenSignInLink -> latestOpenSignInLink()
                SignupEffect.OpenForgotPassword -> latestOpenForgotPassword()
            }
        }
    }
    LaunchedEffect(state.isRegistered) {
        if (state.isRegistered) onRegistered()
    }
    // Le clavier se ferme au défilement : le clavier qui suit le doigt n'est pas celui d'un champ.
    LaunchedEffect(scroll.isScrollInProgress) {
        if (scroll.isScrollInProgress) {
            focusManager.clearFocus()
            keyboard?.hide()
        }
    }

    MeeshyBackground {
        Column(modifier = Modifier.fillMaxSize()) {
            SignupCloseBar(onClose = onClose)
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    // Un toucher HORS des champs leur retire la main — et le numéro quitté dit son refus.
                    .pointerInput(Unit) { detectTapGestures { focusManager.clearFocus() } }
                    .imePadding()
                    .verticalScroll(scroll)
                    .formColumnWidth()
                    .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
            ) {
                SignupHeader()
                SignupPhoneSection(state = state, viewModel = viewModel)
                PhaseReveal(visible = state.progress.emailShown) {
                    EmailPhase(state = state, viewModel = viewModel, takenActions = takenActions, modifier = Modifier.padding(top = PHASE_GAP))
                }
                PhaseReveal(visible = state.progress.cardShown) {
                    Column(
                        modifier = Modifier.padding(top = PHASE_GAP),
                        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                    ) {
                        if (state.showsIdentityChips) {
                            SignupIdentityChips(
                                state = state,
                                onIdentity = viewModel::onIdentityChipTapped,
                                onLanguagePicked = viewModel::onSystemLanguageChange,
                            )
                        }
                        PhaseReveal(visible = state.showsIdentityCard) {
                            SignupIdentityCard(
                                state = state,
                                actions = actions,
                                codeStep = { step -> SignupCodeHost(step, viewModel, codeEntry()) },
                            )
                        }
                    }
                }
                if (state.globalError != null) {
                    Box(Modifier.padding(top = PHASE_GAP)) { GlobalErrorBanner(error = state.globalError) }
                }
                SignupPrimaryButton(state = state, onClick = viewModel::onPrimary, modifier = Modifier.padding(top = PHASE_GAP))
                LegalNotice(
                    onOpenTerms = onOpenTerms,
                    onOpenPrivacy = onOpenPrivacy,
                    modifier = Modifier.padding(top = MeeshySpacing.lg),
                )
                SignInPrompt(
                    enabled = !state.isSubmitting,
                    onSignIn = { viewModel.onSwitchToLogin(); onSignIn() },
                    modifier = Modifier.padding(top = MeeshySpacing.lg),
                )
            }
        }
    }
}

/** La croix vit dans SA barre : empilée au-dessus du défilement, jamais en surimpression du formulaire. */
@Composable
private fun SignupCloseBar(onClose: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) {
            Icon(
                imageVector = MeeshyIcons.Close,
                contentDescription = stringResource(R.string.signup_close),
                tint = MeeshyTheme.tokens.textMuted,
            )
        }
    }
}

@Composable
private fun SignupHeader() {
    Column(modifier = Modifier.padding(bottom = PHASE_GAP), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            text = stringResource(R.string.signup_title),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.semantics { heading() },
        )
    }
}

/**
 * Une phase qui PARAÎT : ressort 0,42 / 0,8 — opacité, déplacement et échelle 0,97 — ou fondu
 * seul sous « Réduire les animations ». Une phase n'en sort jamais ; seule l'édition de l'identité se
 * referme, d'un geste sur sa puce, et elle disparaît alors sans mouvement.
 */
@Composable
private fun PhaseReveal(visible: Boolean, content: @Composable () -> Unit) {
    val reduce = LocalReduceMotion.current
    val stiffness = MeeshyMotion.stiffnessForResponse(PHASE_RESPONSE)
    val enter: EnterTransition = if (reduce) {
        fadeIn(tween(REDUCED_FADE_MS))
    } else {
        fadeIn(spring(PHASE_DAMPING, stiffness)) +
            slideInVertically(spring(PHASE_DAMPING, stiffness, IntOffset.VisibilityThreshold)) { it / 4 } +
            scaleIn(spring(PHASE_DAMPING, stiffness), initialScale = PHASE_SCALE_FROM) +
            expandVertically(spring(PHASE_DAMPING, stiffness, IntSize.VisibilityThreshold))
    }
    AnimatedVisibility(visible = visible, enter = enter, exit = ExitTransition.None) {
        content()
    }
}

@Composable
private fun SignupPhoneSection(state: SignupUiState, viewModel: SignupViewModel) {
    var showCountryPicker by remember { mutableStateOf(false) }
    val countries = rememberCountryCatalog()
    val country = remember(state.form.dialCountryIso, countries) {
        selectedCountry(state.form.dialCountryIso, countries)
    }
    SignupPhoneRow(
        country = country,
        phoneDigits = state.form.phoneDigits,
        onPhoneChange = viewModel::onPhoneEntryChange,
        onCountryClick = { showCountryPicker = true },
        onFieldLeft = viewModel::onPhoneFieldLeft,
        errorText = phoneErrorText(state),
        enabled = !state.isLocked,
    )
    if (!state.isLocked && state.form.phoneDigits.isEmpty()) {
        PhoneNumberHintChip(onNumber = viewModel::onPhoneEntryChange)
    }
    if (showCountryPicker) {
        CountryPickerSheet(
            countries = countries,
            onSelect = { picked ->
                viewModel.onDialCountryChange(picked.iso)
                showCountryPicker = false
            },
            onDismiss = { showCountryPicker = false },
        )
    }
}

@Composable
private fun EmailPhase(
    state: SignupUiState,
    viewModel: SignupViewModel,
    takenActions: SignupEmailTakenActions,
    modifier: Modifier = Modifier,
) {
    val message = state.messageFor(SignupField.EMAIL)
    val errorText = fieldMessageText(SignupField.EMAIL, message)
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        AuthTextField(
            value = state.form.email,
            onValueChange = viewModel::onEmailChange,
            title = stringResource(R.string.signup_email_placeholder),
            icon = MeeshyIcons.Mail,
            contentType = AuthContentType.Email,
            imeAction = ImeAction.Next,
            enabled = !state.isLocked,
            errorText = errorText,
            modifier = Modifier.testTag(SIGNUP_EMAIL_TAG),
        )
        ErrorHaptic(errorText)
        // Une adresse déjà prise n'est pas une faute de frappe : « Est-ce vous ? », ses gestes valent pour CETTE adresse.
        SignupEmailTakenBlock(state = state, actions = takenActions)
    }
}

/**
 * « Créer mon compte » : dégradé de marque pleine largeur, ACTIF dès les puces parues et un formulaire prêt,
 * à 0,6 d'opacité sinon — inactif à l'œil, jamais sourd au doigt : le toucher fait dire au
 * numéro son refus ([SignupViewModel.register]).
 */
@Composable
private fun SignupPrimaryButton(state: SignupUiState, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val action = state.primaryAction
    val title = stringResource(
        if (action is SignupPrimaryAction.Talk) R.string.signup_talk else R.string.signup_phased_submit,
    )
    val inProgress = stringResource(R.string.signup_submit_in_progress)
    val active = action is SignupPrimaryAction.Talk || (action as? SignupPrimaryAction.SignUp)?.enabled == true
    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = PRIMARY_MIN_HEIGHT)
            .testTag(SIGNUP_PRIMARY_TAG)
            .alpha(if (active || state.isSubmitting) 1f else INACTIVE_ALPHA)
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(Brush.linearGradient(MeeshyPalette.BrandGradient))
            .clickable(enabled = !state.isSubmitting, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = title
                if (state.isSubmitting) stateDescription = inProgress
            },
        contentAlignment = Alignment.Center,
    ) {
        if (state.isSubmitting) {
            CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MeeshyPalette.White)
        } else {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = MeeshyPalette.White,
            )
        }
    }
}

private const val SIGNUP_CODE_ENTRY_KEY = "signup-code"

/** La saisie du code dans la carte, après « Ce n'est pas moi » seulement : son ViewModel est celui de l'écran du code, une instance par écran d'inscription. */
@Composable
private fun SignupCodeHost(step: SignupCodeStep, viewModel: SignupViewModel, entry: EmailVerificationViewModel) {
    SignupCodeStepContent(
        step = step,
        entry = entry,
        onVerified = viewModel::onCodeVerified,
        onProvenElsewhere = viewModel::onLinkOpenedElsewhere,
    )
}

@Composable
private fun GlobalErrorBanner(error: SignupSubmitError?) {
    val text = when (error) {
        null, is SignupSubmitError.Field -> null
        SignupSubmitError.Network -> stringResource(R.string.signup_error_network)
        is SignupSubmitError.Global -> stringResource(SignupRefusalCopy.globalRefusal(error))
    }
    AuthErrorMessage(text = text, boxed = true)
}


/**
 * UNE phrase légale, dont « conditions d'utilisation » et « politique de confidentialité » sont les
 * liens (#24060, comme le site et iOS) — la loi 4 : un texte qui nomme un document permet de l'ouvrir.
 * Ils mènent aux écrans `settings/legal/{terms,privacy}` déjà livrés.
 */
@Composable
private fun LegalNotice(onOpenTerms: () -> Unit, onOpenPrivacy: () -> Unit, modifier: Modifier = Modifier) {
    val segments = SignupLegalNotice.segments(
        format = stringResource(R.string.signup_legal_consent),
        terms = stringResource(R.string.signup_legal_terms),
        privacy = stringResource(R.string.signup_legal_privacy),
    )
    val linkStyles = TextLinkStyles(style = SpanStyle(color = MeeshyPalette.Indigo500, fontWeight = FontWeight.Bold, textDecoration = TextDecoration.Underline))
    val sentence = buildAnnotatedString {
        segments.forEach { segment ->
            when (segment.link) {
                SignupLegalLink.Terms -> withLink(
                    LinkAnnotation.Clickable(tag = LEGAL_TERMS_LINK, styles = linkStyles, linkInteractionListener = { onOpenTerms() }),
                ) { append(segment.text) }
                SignupLegalLink.Privacy -> withLink(
                    LinkAnnotation.Clickable(tag = LEGAL_PRIVACY_LINK, styles = linkStyles, linkInteractionListener = { onOpenPrivacy() }),
                ) { append(segment.text) }
                null -> append(segment.text)
            }
        }
    }
    Text(
        text = sentence,
        style = MaterialTheme.typography.bodyMedium,
        color = MeeshyTheme.tokens.textSecondary,
        textAlign = TextAlign.Center,
        modifier = modifier.fillMaxWidth().testTag(SIGNUP_LEGAL_TAG),
    )
}


@Composable
private fun SignInPrompt(enabled: Boolean, onSignIn: () -> Unit, modifier: Modifier = Modifier) {
    Box(modifier = modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        TextButton(onClick = onSignIn, enabled = enabled, modifier = Modifier.testTag(SIGNUP_SIGN_IN_TAG)) {
            Text(
                text = stringResource(R.string.signup_have_account),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}
