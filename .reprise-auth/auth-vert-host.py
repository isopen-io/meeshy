root='/private/tmp/claude-504/s/009142939186/scratchpad/a-auth/apps/android'
p=root+'/app/src/main/kotlin/me/meeshy/app/navigation/auth/WelcomeDestination.kt'; s=open(p).read()
def rep(a,b):
    global s
    assert s.count(a)==1, a
    s=s.replace(a,b)
rep('''import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
''','''import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.HasDefaultViewModelProviderFactory
import androidx.lifecycle.SAVED_STATE_REGISTRY_OWNER_KEY
import androidx.lifecycle.VIEW_MODEL_STORE_OWNER_KEY
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.savedstate.SavedStateRegistryOwner
''')
rep('''import me.meeshy.app.auth.AuthViewModel
import me.meeshy.app.auth.SignupScreen
''','''import me.meeshy.app.auth.AuthViewModel
import me.meeshy.app.auth.ForgotPasswordScreen
import me.meeshy.app.auth.MagicLinkSheet
import me.meeshy.app.auth.SignupScreen
''')
rep('''import me.meeshy.app.auth.WelcomeScreen
''','''import me.meeshy.app.auth.WelcomeRecovery
import me.meeshy.app.auth.WelcomeScreen
''')
rep(''' * écran, avec son propre canal de toasts au-dessus de l'accueil ; « Se connecter » solde l'accueil et laisse la
 * connexion dessous.''',''' * écran, avec son propre canal de toasts au-dessus de l'accueil ; « Se connecter » solde l'accueil et laisse la
 * connexion dessous. « Est-ce vous ? » et « Mot de passe oublié ? » ouvrent leur feuille PAR-DESSUS l'inscription, comme
 * iOS `SignupView` : la connexion, composée sous l'accueil, n'est pas visible d'ici.''')
rep('''                    onOpenPrivacy = { navController.navigateSingleTop(Routes.legal(LegalDocumentKind.PRIVACY_POLICY)) },
                )
                FeedbackToastHost(toasts = remember { emptyFlow<FeedbackToastRequest>() })
            }
        }
    }
}''','''                    onOpenPrivacy = { navController.navigateSingleTop(Routes.legal(LegalDocumentKind.PRIVACY_POLICY)) },
                    onOpenSignInLink = { viewModel.onEvent(WelcomeUiEvent.SignInLinkRequested) },
                    onOpenForgotPassword = { viewModel.onEvent(WelcomeUiEvent.ForgotPasswordRequested) },
                )
                FeedbackToastHost(toasts = remember { emptyFlow<FeedbackToastRequest>() })
                state.recovery?.let { recovery ->
                    WelcomeRecoverySheet(
                        recovery = recovery,
                        authViewModel = authViewModel,
                        onClose = { viewModel.onEvent(WelcomeUiEvent.RecoveryClosed) },
                        onSessionOpened = {
                            authViewModel.onExternalSessionOpened()
                            viewModel.onEvent(WelcomeUiEvent.SessionOpened)
                            navController.navigateSingleTop(Routes.CONVERSATIONS) { popUpTo(0) { inclusive = true } }
                        },
                        onSecondFactor = { viewModel.onEvent(WelcomeUiEvent.SessionOpened) },
                    )
                }
            }
        }
    }
}

/**
 * La feuille d'accès ouverte depuis l'inscription de l'accueil. Ses ViewModels vivent dans un magasin à elle : chaque
 * ouverture repart de zéro et reprend l'envoi que l'inscription vient de faire, rien ne reste à l'activité.
 */
@Composable
private fun WelcomeRecoverySheet(
    recovery: WelcomeRecovery,
    authViewModel: AuthViewModel,
    onClose: () -> Unit,
    onSessionOpened: () -> Unit,
    onSecondFactor: () -> Unit,
) {
    BackHandler(onBack = onClose)
    val parent = checkNotNull(LocalViewModelStoreOwner.current)
    val owner = remember(recovery, parent) { RecoverySheetOwner(parent) }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
        when (recovery) {
            WelcomeRecovery.SIGN_IN_LINK -> MagicLinkSheet(
                onBack = onClose,
                onSessionOpened = onSessionOpened,
                onSecondFactor = { outcome ->
                    authViewModel.completeEmailProof(outcome)
                    onSecondFactor()
                },
            )
            WelcomeRecovery.FORGOT_PASSWORD -> ForgotPasswordScreen(onBack = onClose)
        }
    }
}

private class RecoverySheetOwner(private val parent: ViewModelStoreOwner) :
    ViewModelStoreOwner, HasDefaultViewModelProviderFactory {
    override val viewModelStore: ViewModelStore = ViewModelStore()

    override val defaultViewModelProviderFactory: ViewModelProvider.Factory
        get() = (parent as HasDefaultViewModelProviderFactory).defaultViewModelProviderFactory

    override val defaultViewModelCreationExtras: CreationExtras
        get() = MutableCreationExtras(
            (parent as? HasDefaultViewModelProviderFactory)?.defaultViewModelCreationExtras ?: CreationExtras.Empty,
        ).apply {
            set(VIEW_MODEL_STORE_OWNER_KEY, this@RecoverySheetOwner)
            if (get(SAVED_STATE_REGISTRY_OWNER_KEY) == null) (parent as? SavedStateRegistryOwner)?.let { set(SAVED_STATE_REGISTRY_OWNER_KEY, it) }
        }
}''')
open(p,'w').write(s)
p=root+'/feature/auth/src/main/kotlin/me/meeshy/app/auth/SignupScreen.kt'; s=open(p).read()
rep('''    onOpenSignInLink: () -> Unit = {},
    onOpenForgotPassword: () -> Unit = {},''','''    onOpenSignInLink: () -> Unit,
    onOpenForgotPassword: () -> Unit,''')
open(p,'w').write(s)
print('host ok')
