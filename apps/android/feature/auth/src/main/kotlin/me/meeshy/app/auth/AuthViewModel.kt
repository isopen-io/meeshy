package me.meeshy.app.auth

import androidx.annotation.StringRes
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.feature.auth.R
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.CredentialRefusal
import me.meeshy.sdk.model.auth.EmailVerificationRequest
import me.meeshy.sdk.model.auth.KeepSignedInPolicy
import me.meeshy.sdk.model.auth.LoginAccountIntent
import me.meeshy.sdk.model.auth.LoginDoor
import me.meeshy.sdk.model.auth.LoginRefusal
import me.meeshy.sdk.model.auth.LoginEmailCandidate
import me.meeshy.sdk.model.auth.LoginFlow
import me.meeshy.sdk.model.auth.LoginFlowEvent
import me.meeshy.sdk.model.auth.TwoFactorCodeField
import me.meeshy.sdk.model.auth.TwoFactorRefusal
import me.meeshy.sdk.model.auth.LoginOutcome
import me.meeshy.sdk.model.auth.PendingEmailVerification
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.SavedAccounts
import me.meeshy.sdk.model.auth.SentEmailCode
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.model.auth.ServerEnvironmentResolver
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.ServerEnvironmentStore
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import javax.inject.Inject

data class AuthUiState(
    val username: String = "",
    val password: String = "",
    val isSubmitting: Boolean = false,
    val errorMessage: String? = null,
    @get:StringRes val errorRes: Int? = null,
    /** L'argument de [errorRes] quand sa phrase en a un : l'instant de reprise d'un compte verrouillé (#25978). */
    val errorArg: String? = null,
    val isAuthenticated: Boolean = false,
    /** Un compte (JWT) est connecté, pas seulement une session d'invité de lien : un lien de visiteur en attente ne se rejoue qu'alors. */
    val hasAccount: Boolean = false,
    val savedAccounts: List<SavedAccount> = emptyList(),
    /** #21245 — les comptes dont la session est gardée : leur rangée dit « Connecté », les toucher n'ouvre aucune saisie. */
    val keptAccountIds: Set<String> = emptySet(),
    val selectedAccount: SavedAccount? = null,
    val showNormalLogin: Boolean = false,
    val selectedEnvironment: ServerEnvironment = ServerEnvironment.PRODUCTION,
    val customHostInput: String = "",
    val showEnvironmentSelector: Boolean = false,
    /**
     * Le serveur choisi n'est pas celui du client réseau en cours, construit une fois par
     * processus : l'écran redémarre l'app pour l'appliquer — sinon la connexion partirait vers
     * l'ancien serveur sous l'étiquette du nouveau.
     */
    val restartToApplyEnvironment: Boolean = false,
    /** iOS `AuthManager.twoFactorToken` : le défi d'un compte protégé, l'écran passe à l'étape du code. */
    val twoFactorToken: String? = null,
    val twoFactorCode: String = "",
    /** La passerelle demande de prouver l'adresse (`verification-required`) : l'écran passe à l'étape du code reçu. */
    val pendingVerification: PendingEmailVerification? = null,
    val verificationCode: String = "",
    val verificationResend: VerificationResend = VerificationResend.IDLE,
    /** iOS `SettingsView` : le voile « Déconnexion en cours… » tient l'écran le temps de l'appel serveur. */
    val isLoggingOut: Boolean = false,
    /** iOS `LoginView.keepSignedIn` : la case « Rester connecté sur cet appareil », cochée par défaut. */
    val keepSignedIn: Boolean = true,
    /** iOS `AuthManager.offersKeepSignedIn` : un AUTRE compte garde déjà sa session — sinon la case ne se montre pas. */
    val offersKeepSignedIn: Boolean = false,
    /**
     * Réinstaller l'app garde la connexion (#14058) : le démarrage sans session relit la session sauvegardée hors
     * de l'app et la renouvelle. Le rideau de démarrage tient pendant ce temps — l'écran de connexion ne clignote pas.
     */
    val isRestoringSession: Boolean = false,
    /** La passerelle a refusé le mot de passe de CET identifiant : « Mot de passe oublié ? » paraît alors, pas avant (#23997). */
    val offersForgotPassword: Boolean = false,
) {
    /** Ce que la session qui s'ouvre garde : le premier compte de l'appareil l'est sans question (iOS `keepsNewSession`). */
    val keepsNewSession: Boolean get() = KeepSignedInPolicy.keepsNewSession(offersKeepSignedIn, keepSignedIn)

    /** iOS `LoginView.prefillableEmail` : l'identifiant tapé quand c'est une adresse valide — le lien par e-mail et le mot de passe oublié la reçoivent. */
    val prefillableEmail: String get() = LoginEmailCandidate.from(username)

    /** « Se connecter » d'un compte enregistré : son mot de passe est la seule saisie, il est donc requis. */
    val canSubmit: Boolean get() = username.isNotBlank() && password.isNotBlank() && !isSubmitting

    /** Le bouton du formulaire : actif quand la saisie ouvre une porte ([LoginDoor]). */
    val canContinue: Boolean get() = LoginDoor.canContinue(username, password, isSubmitting)

    /** Le bouton dit la porte qu'il ouvre (#25911). */
    @get:StringRes
    val continueLabelRes: Int
        get() = when (LoginDoor.resolve(username, password)) {
            is LoginDoor.EmailCode -> R.string.login_send_email_link
            LoginDoor.Password, LoginDoor.NeedsPasswordOrEmail -> R.string.login_continue
        }

    /** « Se connecter » de l'étape 2FA : un code TOTP ou un code de secours complet (iOS `LoginView`, contrat `POST /auth/login/2fa`). */
    val canSubmitTwoFactor: Boolean get() = TwoFactorCodeField.isComplete(twoFactorCode) && !isSubmitting

    /** L'étape de la connexion, lue de l'état : le jeton de second facteur la porte, jamais l'état sauvegardé. */
    val loginFlow: LoginFlow
        get() = when {
            isAuthenticated -> LoginFlow.Authenticated
            twoFactorToken != null -> LoginFlow.TwoFactor(twoFactorToken)
            else -> LoginFlow.Form
        }

    val canSubmitVerification: Boolean get() = verificationCode.trim().length >= CODE_LENGTH && !isSubmitting

    private companion object {
        const val CODE_LENGTH = 6
    }

    /** iOS `LoginView.showPicker` — the remembered-account list instead of the credential form. */
    val showPicker: Boolean get() = SavedAccounts.showPicker(savedAccounts, showNormalLogin)

    /** iOS `LoginView`'s `showCustomInput || selectedEnv == .custom` — reveals the host field. */
    val showCustomHostInput: Boolean get() = selectedEnvironment == ServerEnvironment.CUSTOM

    /** iOS `LoginView`'s apply-button `.disabled(customHost.trimmingCharacters(...).isEmpty)`. */
    val canApplyCustomHost: Boolean get() = ServerEnvironmentResolver.canApplyCustomHost(customHostInput)

    /** iOS `LoginView`'s "Connecté à : %@" label — `MeeshyConfig.shared.serverOrigin`. */
    val serverOriginLabel: String
        get() = ServerEnvironmentResolver.serverOrigin(
            ServerEnvironmentResolver.apiBaseUrl(selectedEnvironment, customHostInput),
        )
}

/** Ce que l'écran de connexion demande à son hôte une seule fois. */
sealed interface LoginEffect {
    /** Le code et le lien sont partis à l'adresse tapée : la connexion par e-mail s'ouvre sur son attente. */
    data object OpenEmailCode : LoginEffect
}

/** Le renvoi du code de vérification : iOS `EmailVerificationView` (« Renvoyer le code », « Code renvoyé ! »). */
enum class VerificationResend { IDLE, SENDING, SENT }

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val authRepository: AuthRepository,
    private val realtimeCoordinator: RealtimeSessionCoordinator,
    private val savedAccountsStore: SavedAccountsStore,
    private val cacheClock: CacheClock,
    private val config: MeeshyConfig,
    private val serverEnvironmentStore: ServerEnvironmentStore,
    private val loginHandoffs: LoginHandoffs = LoginHandoffs(),
    /** #21245 — les sessions des comptes, chacune dans son environnement ; absentes, la connexion garde son comportement d'avant. */
    private val accountSessions: AccountSessions? = null,
) : ViewModel() {

    private val _state = MutableStateFlow(
        AuthUiState(
            isAuthenticated = authRepository.isAuthenticated,
            hasAccount = authRepository.hasAccountSession,
            savedAccounts = savedAccountsStore.accounts.value,
            selectedEnvironment = serverEnvironmentStore.selectedEnvironment,
            customHostInput = serverEnvironmentStore.customHost,
            // Reuses `config.enableLogging` (itself `BuildConfig.DEBUG`) as the
            // developer/QA-build signal — the Android equivalent of iOS
            // `LoginView`'s `Self.isSimulator` gate. A second, independently-sourced
            // "is this a debug build" flag would only ever agree with the existing
            // one, so this reuses rather than duplicates it.
            showEnvironmentSelector = config.enableLogging,
            isRestoringSession = !authRepository.isAuthenticated,
        ),
    )
    val state: StateFlow<AuthUiState> = _state.asStateFlow()

    private val effects = Channel<LoginEffect>(Channel.BUFFERED)
    val effect = effects.receiveAsFlow()

    /** La restauration en vol : une connexion faite à la main la remplace, jamais l'inverse. */
    private var restoration: Job? = null

    init {
        realtimeCoordinator.onAuthenticatedChanged(authRepository.isAuthenticated)
        if (authRepository.isAuthenticated) {
            viewModelScope.launch { authRepository.restoreSession() }
        } else {
            restoration = viewModelScope.launch { restoreBackedUpSession() }
        }
        adoptPendingHandoffs()
        viewModelScope.launch {
            savedAccountsStore.accounts.collect { accounts ->
                _state.update {
                    it.copy(
                        savedAccounts = accounts,
                        keptAccountIds = keptAccountIds(accounts),
                        offersKeepSignedIn = offersKeepSignedIn(accounts),
                    )
                }
            }
        }
    }

    /**
     * iOS `LoginView.onAppear` : ce que l'inscription ou « Changer / Ajouter un compte » a remis à la
     * connexion avant qu'elle n'existe (#8216, #8286). À usage unique : l'écran le rappelle à chaque
     * apparition, un second appel ne trouve rien.
     */
    fun adoptPendingHandoffs() {
        loginHandoffs.signupEmail.take()?.takeIf { it.isNotEmpty() }?.let { email ->
            _state.update { it.copy(username = email, showNormalLogin = true, errorMessage = null, errorRes = null) }
        }
        when (val intent = loginHandoffs.account.take()) {
            LoginAccountIntent.AddAccount -> _state.update { it.copy(showNormalLogin = true, selectedAccount = null) }
            is LoginAccountIntent.Account ->
                _state.value.savedAccounts.firstOrNull { it.id == intent.id }?.let(::selectAccount)
            null -> Unit
        }
    }

    /** Avant d'ouvrir le lien par e-mail ou le mot de passe oublié : l'adresse tapée les y attend. */
    fun holdRecoveryEmail() {
        loginHandoffs.recoveryEmail.hold(_state.value.prefillableEmail.takeIf { it.isNotEmpty() })
    }

    private fun abandonRestoration() {
        restoration?.cancel()
        restoration = null
        _state.update { it.copy(isRestoringSession = false) }
    }

    private suspend fun restoreBackedUpSession() {
        withTimeoutOrNull(RESTORE_TIMEOUT_MILLIS) { authRepository.restoreBackedUpSession() }?.let { sessionOpened(it, restored = true) }
        _state.update { it.copy(isRestoringSession = false) }
    }

    private fun keptAccountIds(accounts: List<SavedAccount>): Set<String> =
        authRepository.accountsKeepingASession(accounts.filter { it.keepsSession && it.serverOrigin != null }.map { it.id })

    private fun offersKeepSignedIn(accounts: List<SavedAccount>): Boolean =
        KeepSignedInPolicy.offers(accounts, activeId = null, accountsWithTokens = authRepository.accountsKeepingASession(accounts.map { it.id }))

    /** La case « Rester connecté sur cet appareil » : le choix part avec la connexion (`rememberDevice`). */
    fun onKeepSignedInChange(value: Boolean) {
        _state.update { it.copy(keepSignedIn = value) }
    }

    fun onUsernameChange(value: String) {
        _state.update { it.copy(username = value, errorMessage = null, errorRes = null, offersForgotPassword = false) }
    }

    fun onPasswordChange(value: String) {
        _state.update { it.copy(password = value, errorMessage = null, errorRes = null) }
    }

    /**
     * Un compte enregistré a été touché (iOS `LoginView.select` + `switchAccount`, #21245). Son environnement s'applique
     * d'abord : une session gardée reprend sans mot de passe (l'app se relance sur son serveur) ; sinon la saisie du mot
     * de passe s'ouvre, face au serveur de SON environnement — l'app se relance d'abord quand ce n'est pas celui en cours.
     */
    fun selectAccount(account: SavedAccount) {
        val sessions = accountSessions
        if (sessions != null) {
            if (!sessions.plan(account).asksPassword) return resumeKept(sessions, account)
            if (sessions.adoptEnvironment(account)) return restartOnEnvironmentOf()
        }
        prefill(account)
    }

    private fun resumeKept(sessions: AccountSessions, account: SavedAccount) {
        if (_state.value.isSubmitting) return
        _state.update { it.copy(isSubmitting = true, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            val relaunches = sessions.resume(account).relaunches
            _state.update {
                it.copy(
                    isSubmitting = false,
                    restartToApplyEnvironment = relaunches,
                    errorRes = R.string.common_error_generic.takeUnless { relaunches },
                )
            }
        }
    }

    private fun restartOnEnvironmentOf() {
        _state.update {
            it.copy(
                selectedEnvironment = serverEnvironmentStore.selectedEnvironment,
                customHostInput = serverEnvironmentStore.customHost,
                restartToApplyEnvironment = true,
            )
        }
    }

    private fun prefill(account: SavedAccount) {
        _state.update {
            it.copy(
                selectedAccount = account,
                username = account.username,
                password = "",
                errorMessage = null,
                errorRes = null,
            )
        }
    }

    /** Back arrow on the selected-account view — returns to the picker list. */
    fun deselectAccount() {
        _state.update {
            it.copy(selectedAccount = null, password = "", errorMessage = null, errorRes = null)
        }
    }

    /** "Other account" — switches the picker to the normal username/password form. */
    fun useAnotherAccount() {
        _state.update { it.copy(showNormalLogin = true, selectedAccount = null) }
    }

    /** Back-to-picker link on the normal form — only reachable when accounts exist. */
    fun backToSavedAccounts() {
        _state.update { it.copy(showNormalLogin = false) }
    }

    /** Long-press/trailing "remove" affordance on a picker row: like iOS, the session the device kept for it goes too. */
    fun removeAccount(userId: String) {
        savedAccountsStore.remove(userId)
        authRepository.closeKeptSession(userId, reachesItsServer = false)
    }

    /**
     * A pill tap on the developer/QA environment selector — iOS `LoginView`'s
     * `selectedEnv = env; if env != .custom { MeeshyConfig.shared.applyEnvironment(env) }`.
     * Selecting [ServerEnvironment.CUSTOM] only reveals the host field locally; it is
     * NOT persisted until [applyCustomHost] confirms a host, mirroring iOS leaving
     * `MeeshyConfig.shared.selectedEnvironment` untouched until the checkmark tap.
     */
    fun selectEnvironment(env: ServerEnvironment) {
        _state.update { it.copy(selectedEnvironment = env) }
        if (env != ServerEnvironment.CUSTOM) {
            serverEnvironmentStore.select(env)
        }
        _state.update { it.copy(restartToApplyEnvironment = selectionDiffersFromRunningServer()) }
    }

    private fun selectionDiffersFromRunningServer(): Boolean =
        ServerEnvironmentResolver.apiBaseUrl(serverEnvironmentStore.selectedEnvironment, serverEnvironmentStore.customHost)
            .trimEnd('/') != config.apiBaseUrl.trimEnd('/')

    /** Custom-host text field binding — iOS `LoginView`'s `$customHost`. */
    fun onCustomHostChange(value: String) {
        _state.update { it.copy(customHostInput = value) }
    }

    /**
     * The custom-host checkmark tap — iOS `LoginView.applyCustomHost()`. A blank/
     * whitespace-only host is inert, mirroring the disabled apply button.
     */
    fun applyCustomHost() {
        val host = _state.value.customHostInput
        if (!ServerEnvironmentResolver.canApplyCustomHost(host)) return
        serverEnvironmentStore.applyCustomHost(host.trim())
        _state.update {
            it.copy(selectedEnvironment = ServerEnvironment.CUSTOM, restartToApplyEnvironment = selectionDiffersFromRunningServer())
        }
    }

    /**
     * « Continuer » (#23997) : UN bouton, la porte se lit de la saisie ([LoginDoor]). Un mot de passe ⇒ la connexion
     * par mot de passe, inchangée ; sinon une adresse ⇒ le code et le lien partent, liés à cet appareil, et la saisie
     * du code s'ouvre ; sinon rien ne part et le champ dit ce qui manque.
     */
    fun continueLogin() {
        val current = _state.value
        if (current.isSubmitting || current.username.isBlank()) return
        when (val door = LoginDoor.resolve(current.username, current.password)) {
            LoginDoor.Password -> login()
            is LoginDoor.EmailCode -> requestEmailCode(door.email)
            LoginDoor.NeedsPasswordOrEmail ->
                _state.update { it.copy(errorMessage = null, errorRes = R.string.login_door_needs_password_or_email) }
        }
    }

    private fun requestEmailCode(email: String) {
        abandonRestoration()
        _state.update { it.copy(isSubmitting = true, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            when (val result = authRepository.requestEmailCode(email)) {
                is NetworkResult.Failure -> showRefusal(result.error.code, result.error.httpStatus, result.error.message)
                is NetworkResult.Success -> {
                    loginHandoffs.sentEmailCode.hold(SentEmailCode(email, result.data))
                    _state.update { it.copy(isSubmitting = false) }
                    effects.trySend(LoginEffect.OpenEmailCode)
                }
            }
        }
    }

    fun login() {
        val current = _state.value
        if (current.isSubmitting) return
        if (current.username.isBlank() || current.password.isBlank()) {
            _state.update { it.copy(errorRes = R.string.login_error_required) }
            return
        }
        abandonRestoration()
        _state.update { it.copy(isSubmitting = true, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            when (val result = authRepository.loginOutcome(current.username.trim(), current.password, rememberDevice = current.keepsNewSession)) {
                is NetworkResult.Failure -> {
                    val error = result.error
                    val helping = LoginRefusal.classify(error.code, error.httpStatus, error.lockedUntilEpochMillis)
                    if (helping != null) {
                        showLoginRefusal(helping)
                    } else {
                        showRefusal(error.code, error.httpStatus, error.message)
                        notePasswordRefusal(CredentialRefusal.classify(error.code, error.httpStatus))
                    }
                }
                is NetworkResult.Success -> followOutcome(result.data)
            }
        }
    }

    /**
     * Le refus qui aide (#25978, #25979, miroir iOS `LoginView.presentRefusalIfNeeded`) : la phrase du catalogue, jamais
     * celle de la passerelle. Un compte verrouillé dit à partir de quand réessayer ; un compte sans mot de passe ne fait
     * pas paraître « Mot de passe oublié ? » — le champ se vide, et le bouton devient « Envoyer un lien de connexion par
     * e-mail » dès que l'identifiant est une adresse : un geste.
     */
    private fun showLoginRefusal(refusal: LoginRefusal) {
        _state.update {
            when (refusal) {
                LoginRefusal.PasswordNotSet ->
                    it.copy(isSubmitting = false, errorMessage = null, errorRes = R.string.login_error_password_not_set, errorArg = null, password = "")
                is LoginRefusal.Locked -> {
                    val instant = LoginRefusal.retryInstant(refusal.untilEpochMillis, cacheClock.nowMillis())
                    val res = if (instant == null) R.string.login_error_locked else R.string.login_error_locked_until
                    it.copy(isSubmitting = false, errorMessage = null, errorRes = res, errorArg = instant)
                }
            }
        }
    }

    private fun notePasswordRefusal(refusal: CredentialRefusal) {
        if (LoginDoor.offersForgotPassword(refusal)) _state.update { it.copy(offersForgotPassword = true) }
    }

    fun onTwoFactorCodeChange(value: String) {
        _state.update { it.copy(twoFactorCode = TwoFactorCodeField.sanitize(value), errorMessage = null, errorRes = null) }
    }

    /** iOS `LoginView.attempt2FALogin` → `AuthManager.completeLoginWith2FA`. */
    fun submitTwoFactor() {
        val current = _state.value
        val challenge = current.twoFactorToken ?: return
        if (!current.canSubmitTwoFactor) return
        abandonRestoration()
        _state.update { it.copy(isSubmitting = true, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            when (val result = authRepository.completeLoginWith2FA(challenge, current.twoFactorCode)) {
                is NetworkResult.Failure -> showTwoFactorRefusal(result.error.code, result.error.httpStatus, result.error.message)
                is NetworkResult.Success -> sessionOpened(result.data.user)
            }
        }
    }

    /** « Annuler » de l'étape 2FA : retour au formulaire, l'identifiant reste, le mot de passe et le défi sont oubliés. */
    fun cancelTwoFactor() {
        _state.update { it.leavingTwoFactor(LoginFlowEvent.Cancelled) }
    }

    private fun showTwoFactorRefusal(code: String?, httpStatus: Int?, message: String?) {
        val refusal = TwoFactorRefusal.classify(code, httpStatus, message)
        val res = when (refusal) {
            TwoFactorRefusal.OFFLINE -> R.string.email_verification_error_offline
            TwoFactorRefusal.TOO_MANY_ATTEMPTS -> R.string.login_two_factor_error_too_many_attempts
            TwoFactorRefusal.TOKEN_EXPIRED -> R.string.login_two_factor_error_token_expired
            TwoFactorRefusal.INVALID_CODE -> R.string.login_two_factor_error_invalid_code
            TwoFactorRefusal.UNEXPECTED -> R.string.common_error_generic
        }
        _state.update { it.copy(isSubmitting = false, errorMessage = null, errorRes = res).leavingTwoFactor(LoginFlowEvent.Refused(refusal)) }
    }

    /** Applique la loi [LoginFlow] : sortie de l'étape = jeton, code ET mot de passe vidés ; l'erreur éventuelle reste dite. */
    private fun AuthUiState.leavingTwoFactor(event: LoginFlowEvent): AuthUiState {
        if (loginFlow.reduce(event) is LoginFlow.TwoFactor) return this
        return copy(twoFactorToken = null, twoFactorCode = "", password = "")
            .let { if (event is LoginFlowEvent.Cancelled) it.copy(errorMessage = null, errorRes = null) else it }
    }

    fun onVerificationCodeChange(value: String) {
        _state.update {
            it.copy(verificationCode = value.filter(Char::isDigit).take(MAX_CODE_INPUT), errorMessage = null, errorRes = null)
        }
    }

    /**
     * iOS `EmailVerificationViewModel.verifyCode` : le code reçu, avec le mot de passe déjà
     * prouvé, ouvre la session — ou rend le défi de second facteur.
     */
    fun submitVerification() {
        val current = _state.value
        val pending = current.pendingVerification ?: return
        if (!current.canSubmitVerification) return
        abandonRestoration()
        _state.update { it.copy(isSubmitting = true, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            val request = EmailVerificationRequest(
                email = pending.email,
                code = current.verificationCode.trim(),
                password = current.password.takeIf { it.isNotEmpty() },
            )
            when (val result = authRepository.confirmEmail(request)) {
                is NetworkResult.Failure ->
                    showRefusal(result.error.code, result.error.httpStatus, result.error.message, verifying = true)
                is NetworkResult.Success -> followOutcome(result.data, adopt = true)
            }
        }
    }

    /**
     * La preuve de l'adresse est faite (feuille [EmailVerificationSheet]) : la session s'ouvre, ou le défi de
     * second facteur prend le relais.
     */
    fun completeEmailProof(outcome: LoginOutcome) {
        abandonRestoration()
        followOutcome(outcome, adopt = true)
    }

    /** « Renvoyer le code » : la passerelle répond succès même sans compte (anti-énumération). */
    fun resendVerification() {
        val pending = _state.value.pendingVerification ?: return
        if (_state.value.verificationResend == VerificationResend.SENDING) return
        _state.update { it.copy(verificationResend = VerificationResend.SENDING, errorMessage = null, errorRes = null) }
        viewModelScope.launch {
            val result = authRepository.resendEmailVerification(pending.email)
            _state.update {
                when (result) {
                    is NetworkResult.Success -> it.copy(verificationResend = VerificationResend.SENT)
                    is NetworkResult.Failure ->
                        it.copy(verificationResend = VerificationResend.IDLE, errorRes = R.string.email_verification_error_resend_failed)
                }
            }
        }
    }

    /** « Fermer » de l'étape de vérification : retour au formulaire. */
    fun cancelVerification() {
        _state.update {
            it.copy(
                pendingVerification = null,
                verificationCode = "",
                verificationResend = VerificationResend.IDLE,
                errorMessage = null,
                errorRes = null,
            )
        }
    }

    private fun followOutcome(outcome: LoginOutcome, adopt: Boolean = false) {
        when (outcome) {
            is LoginOutcome.Authenticated -> {
                if (adopt) authRepository.adoptSession(outcome.session)
                sessionOpened(outcome.session.user)
            }
            is LoginOutcome.TwoFactorRequired -> _state.update {
                it.copy(
                    isSubmitting = false,
                    twoFactorToken = outcome.twoFactorToken,
                    twoFactorCode = "",
                    password = "",
                    pendingVerification = null,
                    verificationCode = "",
                )
            }
            is LoginOutcome.VerificationRequired -> _state.update {
                it.copy(
                    isSubmitting = false,
                    pendingVerification = outcome.pending,
                    verificationCode = "",
                    verificationResend = VerificationResend.IDLE,
                )
            }
            is LoginOutcome.LinkConfirmationRequired ->
                _state.update { it.copy(isSubmitting = false, errorRes = R.string.common_error_generic) }
        }
    }

    private fun sessionOpened(user: MeeshyUser, restored: Boolean = false) {
        realtimeCoordinator.onAuthenticatedChanged(true)
        val sessions = accountSessions
        if (sessions != null) {
            sessions.recordOpened(user, keepsSession = _state.value.keepsNewSession, restored = restored)
        } else {
            savedAccountsStore.upsert(
                SavedAccount(
                    id = user.id,
                    username = user.username,
                    displayName = user.displayName,
                    avatarUrl = user.avatar,
                    lastActiveAtMillis = cacheClock.nowMillis(),
                    keepsSession = _state.value.keepsNewSession,
                    serverOrigin = config.serverOrigin,
                ),
            )
        }
        _state.update {
            it.copy(
                isSubmitting = false,
                isAuthenticated = true,
                hasAccount = authRepository.hasAccountSession,
                twoFactorToken = null,
                twoFactorCode = "",
                pendingVerification = null,
                verificationCode = "",
            )
        }
    }

    private fun showRefusal(code: String?, httpStatus: Int?, message: String?, verifying: Boolean = false) {
        val refusal = CredentialRefusal.classify(code, httpStatus)
        val reason = refusal.serverReason(message)
        val res = when (refusal) {
            CredentialRefusal.OFFLINE -> R.string.email_verification_error_offline
            CredentialRefusal.TOO_MANY_ATTEMPTS -> R.string.email_verification_error_too_many_attempts
            CredentialRefusal.INVALID_CODE -> R.string.email_verification_error_invalid_code
            CredentialRefusal.EXPIRED_CODE -> R.string.email_verification_error_expired_code
            CredentialRefusal.REJECTED, CredentialRefusal.UNEXPECTED ->
                if (verifying) R.string.email_verification_error_generic else R.string.common_error_generic
        }
        _state.update {
            it.copy(isSubmitting = false, errorMessage = reason, errorRes = res.takeIf { reason == null })
        }
    }

    /**
     * Adopte une session ouverte HORS de ce VM — inscription, lien magique, preuve par e-mail, nouvelle connexion
     * après une session fermée. Même post-traitement que [login] : sockets réveillés, compte enregistré dans son
     * environnement et compté dans les sessions gardées (#21245), état aligné.
     */
    fun onExternalSessionOpened() {
        abandonRestoration()
        accountSessions?.recordActiveOpened()
        realtimeCoordinator.onAuthenticatedChanged(authRepository.isAuthenticated)
        _state.update { it.copy(isAuthenticated = authRepository.isAuthenticated, hasAccount = authRepository.hasAccountSession) }
    }

    /** Ferme la session. Un second appel pendant la fermeture est sans effet. */
    fun logout() {
        if (_state.value.isLoggingOut) return
        _state.update { it.copy(isLoggingOut = true) }
        viewModelScope.launch {
            authRepository.logout()
            realtimeCoordinator.onAuthenticatedChanged(false)
            applySignedOutState()
        }
    }

    /**
     * Une fermeture de session menée ailleurs (l'écran Réglages attend `AuthRepository.logout()` sous son
     * propre overlay) vient de se terminer : la racine bascule sur la connexion.
     */
    fun onSignedOutExternally() {
        applySignedOutState()
    }

    /**
     * Le SDK a fermé la session parce que le serveur l'a fermée (`SessionRevocationCenter`, qui l'explique lui-même) : la
     * racine bascule sur la connexion. Sans effet si l'écran n'était plus connecté ou si une session s'est rouverte depuis.
     */
    fun onSessionClosedBySdk() {
        if (_state.value.isAuthenticated && !authRepository.isAuthenticated) applySignedOutState()
    }

    private fun applySignedOutState() {
        // The saved-account list AND the developer/QA environment selection are
        // both device-level, cross-account state — neither is part of what a
        // logout should reset (SessionTeardown.wipe() doesn't touch either).
        _state.value = AuthUiState(
            savedAccounts = savedAccountsStore.accounts.value,
            keptAccountIds = keptAccountIds(savedAccountsStore.accounts.value),
            selectedEnvironment = serverEnvironmentStore.selectedEnvironment,
            customHostInput = serverEnvironmentStore.customHost,
            showEnvironmentSelector = config.enableLogging,
            offersKeepSignedIn = offersKeepSignedIn(savedAccountsStore.accounts.value),
        )
    }

    private companion object {
        /** Un code TOTP (6 chiffres) ou de secours (`XXXX-XXXX`). */
        const val MAX_CODE_INPUT = 9

        /** Au-delà, la connexion se rend à la main : une sauvegarde hors ligne ne tient pas l'écran. */
        const val RESTORE_TIMEOUT_MILLIS = 8_000L
    }
}
