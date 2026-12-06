d='/private/tmp/claude-504/s/009142939186/scratchpad/a-auth/apps/android/feature/auth/src/main/kotlin/me/meeshy/app/auth'
def patch(name, pairs):
    p=d+'/'+name; s=open(p).read()
    for a,b in pairs:
        assert s.count(a)==1,(name,a)
        s=s.replace(a,b)
    open(p,'w').write(s)

# ---------- LoginScreen : trois ressorts comme iOS ----------
patch('LoginScreen.kt',[
('import androidx.compose.foundation.layout.Column\n','import androidx.compose.foundation.layout.Column\nimport androidx.compose.foundation.layout.Spacer\n'),
('import androidx.compose.ui.platform.LocalContext\n','import androidx.compose.ui.platform.LocalContext\nimport androidx.compose.ui.platform.testTag\n'),
('''            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            LoginBrandHeader(reduceMotion = reduceMotion)

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .graphicsLayer {
                        alpha = appearance.coerceIn(0f, 1f)
                        translationY = if (reduceMotion) 0f else (1f - appearance) * FIELDS_RISE.toPx()
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                LoginBody(''','''            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // iOS `LoginView` : trois ressorts égaux — le formulaire au centre, le pied (inscription, serveur,
            // signature) repoussé vers le bas, aussi loin du formulaire que du bord.
            Spacer(Modifier.weight(1f))
            Column(
                modifier = Modifier.fillMaxWidth().testTag(LOGIN_FORM_TAG),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                LoginBrandHeader(reduceMotion = reduceMotion)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .graphicsLayer {
                            alpha = appearance.coerceIn(0f, 1f)
                            translationY = if (reduceMotion) 0f else (1f - appearance) * FIELDS_RISE.toPx()
                        },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    LoginBody('''),
('''                        onMagicLink()
                    },
                )

                LoginSignupLink(''','''                        onMagicLink()
                    },
                )
                }
            }
            Spacer(Modifier.weight(1f))
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .graphicsLayer { alpha = appearance.coerceIn(0f, 1f) }
                    .testTag(LOGIN_FOOTER_TAG),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                LoginSignupLink('''),
('''                BrandSignature(modifier = Modifier.padding(top = MeeshySpacing.md))
            }
        }''','''                BrandSignature(modifier = Modifier.padding(top = MeeshySpacing.md))
            }
            Spacer(Modifier.weight(1f))
        }'''),
])

# ---------- RecoveryScaffold : en-tête fixe, corps posé au tiers haut ----------
patch('AccountRecoveryScreens.kt',[
('import androidx.compose.foundation.layout.Arrangement\n','import androidx.compose.foundation.layout.Arrangement\nimport androidx.compose.foundation.layout.BoxWithConstraints\nimport androidx.compose.foundation.layout.heightIn\n'),
('import androidx.compose.ui.Modifier\n','import androidx.compose.ui.BiasAlignment\nimport androidx.compose.ui.Modifier\nimport androidx.compose.ui.platform.testTag\n'),
('''    MeeshyBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                // Cet ecran n'a pas de Scaffold : depuis que le Scaffold racine ne
                // reserve plus les barres systeme (MeeshyApp.kt, contentWindowInsets
                // a zero), il pose lui-meme son inset. Le fond reste PLEIN ECRAN,
                // seul le CONTENU est retreci — c'est exactement la geometrie
                // d'avant, le degrade en plus.
                .systemBarsPadding()
                .verticalScroll(rememberScrollState())
                .formColumnWidth()
                .padding(horizontal = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(top = MeeshySpacing.xl),
            ) {''','''    MeeshyBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                // Cet ecran n'a pas de Scaffold : depuis que le Scaffold racine ne
                // reserve plus les barres systeme (MeeshyApp.kt, contentWindowInsets
                // a zero), il pose lui-meme son inset. Le fond reste PLEIN ECRAN,
                // seul le CONTENU est retreci.
                .systemBarsPadding()
                .formColumnWidth()
                .padding(horizontal = MeeshySpacing.xl),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(top = MeeshySpacing.xl).testTag(RECOVERY_HEADER_TAG),
            ) {'''),
('''                    fontWeight = FontWeight.Bold,
                )
            }
            content()
        }
    }
}''','''                    fontWeight = FontWeight.Bold,
                )
            }
            RecoveryBody(centered = centered, content = content)
        }
    }
}

/**
 * Le corps défile sous l'en-tête fixe. [centered] le pose au TIERS HAUT de la place libre (iOS : un ressort au-dessus,
 * deux en dessous) au lieu de le coller sous l'en-tête et de laisser le bas de la feuille vide.
 */
@Composable
private fun ColumnScope.RecoveryBody(centered: Boolean, content: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val viewport = maxHeight
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .heightIn(min = viewport)
                .padding(top = MeeshySpacing.lg, bottom = MeeshySpacing.xl),
            verticalArrangement = if (centered) Arrangement.aligned(UPPER_THIRD) else Arrangement.Top,
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().testTag(RECOVERY_BODY_TAG),
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
            ) {
                content()
            }
        }
    }
}

private val UPPER_THIRD = BiasAlignment.Vertical(-1f / 3f)'''),
('import androidx.compose.foundation.layout.Column\n','import androidx.compose.foundation.layout.Column\nimport androidx.compose.foundation.layout.ColumnScope\n'),
])

# ---------- MagicLinkSheet : héros, centrage, focus ----------
patch('MagicLinkSheet.kt',[
('import androidx.compose.runtime.LaunchedEffect\n','import androidx.compose.runtime.LaunchedEffect\nimport androidx.compose.runtime.remember\n'),
('import androidx.compose.ui.Modifier\n','''import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
'''),
('import androidx.lifecycle.compose.collectAsStateWithLifecycle\n','import androidx.lifecycle.compose.collectAsStateWithLifecycle\nimport kotlinx.coroutines.delay\n'),
('''    RecoveryScaffold(title = stringResource(R.string.auth_magic_title), onBack = onBack) {''','''    RecoveryScaffold(title = stringResource(R.string.auth_magic_title), onBack = onBack, centered = true) {'''),
('''internal fun MagicLinkEmailInput(state: MagicLinkUiState, onEvent: (MagicLinkEvent) -> Unit) {
    Text(
        text = stringResource(R.string.auth_magic_subtitle),
        style = MaterialTheme.typography.bodyMedium,
        color = MeeshyTheme.tokens.textSecondary,
    )
    AuthTextField(''','''internal fun MagicLinkEmailInput(state: MagicLinkUiState, onEvent: (MagicLinkEvent) -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(EMAIL_FOCUS_DELAY_MS)
        runCatching { focus.requestFocus() }
    }
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxl),
        modifier = Modifier.fillMaxWidth(),
    ) {
        MagicWandHero()
        Text(
            text = stringResource(R.string.auth_magic_subtitle),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MeeshyTheme.tokens.textPrimary,
            textAlign = TextAlign.Center,
        )
        MagicLinkEmailForm(state = state, onEvent = onEvent, focus = focus)
    }
}

/** La baguette de 56 en dégradé indigo (iOS `wand.and.stars`) : décor, tue au lecteur d'écran. */
@Composable
private fun MagicWandHero() {
    val brush = remember { Brush.linearGradient(listOf(MeeshyPalette.Indigo600, MeeshyPalette.Indigo400)) }
    Icon(
        imageVector = MeeshyIcons.MagicWand,
        contentDescription = null,
        tint = Color.White,
        modifier = Modifier
            .padding(bottom = MeeshySpacing.lg)
            .size(HERO_SIZE)
            .testTag(MAGIC_LINK_HERO_TAG)
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithCache {
                onDrawWithContent {
                    drawContent()
                    drawRect(brush = brush, blendMode = BlendMode.SrcAtop)
                }
            },
    )
}

@Composable
private fun MagicLinkEmailForm(state: MagicLinkUiState, onEvent: (MagicLinkEvent) -> Unit, focus: FocusRequester) {
    AuthTextField('''),
('''        enabled = !state.isSubmitting,
    )
    AuthErrorMessage(text = state.errorMessage)
    AuthActionButton(
        title = stringResource(R.string.auth_magic_send),
        onClick = { onEvent(MagicLinkEvent.Send) },
        enabled = state.canSend,
        isLoading = state.isSubmitting,
    )
}''','''        enabled = !state.isSubmitting,
        modifier = Modifier.focusRequester(focus),
    )
    AuthErrorMessage(text = state.errorMessage)
    AuthActionButton(
        title = stringResource(R.string.auth_magic_send),
        onClick = { onEvent(MagicLinkEvent.Send) },
        enabled = state.canSend,
        isLoading = state.isSubmitting,
    )
}

private const val EMAIL_FOCUS_DELAY_MS = 300L
private val HERO_SIZE = 56.dp'''),
])
print('ecrans ok')
