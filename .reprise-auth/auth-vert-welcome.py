import sys
d='/private/tmp/claude-504/s/009142939186/scratchpad/a-auth/apps/android/feature/auth/src/main/kotlin/me/meeshy/app/auth'
p=d+'/WelcomeViewModel.kt'; s=open(p).read()
def rep(a,b):
    global s
    assert s.count(a)==1, a
    s=s.replace(a,b)
rep('''enum class WelcomeRecovery { SIGN_IN_LINK, FORGOT_PASSWORD }''','''/** La feuille d'accès que l'inscription ouvre par-dessus elle-même (iOS : présentée par `SignupView`). */
enum class WelcomeRecovery { SIGN_IN_LINK, FORGOT_PASSWORD }''')
rep('''    data object SignInLinkRequested : WelcomeUiEvent

    data object ForgotPasswordRequested : WelcomeUiEvent

    data object RecoveryClosed : WelcomeUiEvent

    data object SessionOpened : WelcomeUiEvent''','''    /** « Est-ce vous ? » : le lien et le code sont partis, la connexion par e-mail s'ouvre sur son attente. */
    data object SignInLinkRequested : WelcomeUiEvent

    /** « Mot de passe oublié ? » depuis une adresse déjà prise. */
    data object ForgotPasswordRequested : WelcomeUiEvent

    /** La feuille se referme sans session : l'inscription reste telle quelle. */
    data object RecoveryClosed : WelcomeUiEvent

    /** La feuille a ouvert une session (code saisi, lien suivi, second facteur à poursuivre) : l'accueil est soldé. */
    data object SessionOpened : WelcomeUiEvent''')
rep('''    private val signingUp = MutableStateFlow(false)

    val state: StateFlow<WelcomeUiState> = combine(store.isSettled, signingUp) { settled, signing ->
        WelcomeUiState(hasSeenWelcome = settled ?: true, isSigningUp = signing)
    }''','''    private val surface = MutableStateFlow(Surface())

    val state: StateFlow<WelcomeUiState> = combine(store.isSettled, surface) { settled, open ->
        WelcomeUiState(hasSeenWelcome = settled ?: true, isSigningUp = open.signingUp, recovery = open.recovery)
    }''')
rep('''            WelcomeUiEvent.CreateAccountTapped -> signingUp.value = true
            WelcomeUiEvent.SignupClosed -> signingUp.value = false
            WelcomeUiEvent.SignInTapped -> settle()
            WelcomeUiEvent.AccountCreated -> settle()''','''            WelcomeUiEvent.CreateAccountTapped -> surface.value = Surface(signingUp = true)
            WelcomeUiEvent.SignupClosed -> surface.value = Surface()
            WelcomeUiEvent.SignInLinkRequested -> openRecovery(WelcomeRecovery.SIGN_IN_LINK)
            WelcomeUiEvent.ForgotPasswordRequested -> openRecovery(WelcomeRecovery.FORGOT_PASSWORD)
            WelcomeUiEvent.RecoveryClosed -> surface.update { it.copy(recovery = null) }
            WelcomeUiEvent.SignInTapped -> settle()
            WelcomeUiEvent.AccountCreated -> settle()
            WelcomeUiEvent.SessionOpened -> settle()''')
rep('''                settle()
            }
            else -> Unit
        }
    }

    private fun settle() {
        signingUp.update { false }''','''                settle()
            }
        }
    }

    private fun openRecovery(recovery: WelcomeRecovery) {
        surface.update { if (it.signingUp) it.copy(recovery = recovery) else it }
    }

    private fun settle() {
        surface.value = Surface()''')
rep('''    private companion object {''','''    private data class Surface(val signingUp: Boolean = false, val recovery: WelcomeRecovery? = null)

    private companion object {''')
open(p,'w').write(s)
print('welcome ok')
