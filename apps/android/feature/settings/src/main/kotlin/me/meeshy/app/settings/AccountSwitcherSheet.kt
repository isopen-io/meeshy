package me.meeshy.app.settings

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.settings.R
import me.meeshy.sdk.auth.relaunchOnPersistedServer
import me.meeshy.sdk.model.auth.AccountRowState
import me.meeshy.ui.component.auth.SavedAccountIdentity
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.presentation.MeeshySheetPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La rangée « Changer de compte » des réglages (iOS `SettingsSwitchAccountButton`) et la feuille qu'elle ouvre. Le
 * compte actuel quitté pour la connexion, [onAccountLeft] fait basculer la racine.
 */
@Composable
internal fun SettingsSwitchAccountButton(enabled: Boolean, onAccountLeft: () -> Unit) {
    var showSheet by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    val hint = stringResource(R.string.settings_switch_account_message)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .clickable(enabled = enabled, role = Role.Button) { showSheet = true }
            .border(1.dp, MeeshyTheme.tokens.textMuted.copy(alpha = 0.3f), shape)
            .semantics { stateDescription = hint }
            .padding(vertical = MeeshySpacing.md),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.Repeat, contentDescription = null, tint = MeeshyTheme.tokens.textPrimary)
        Spacer(Modifier.width(MeeshySpacing.sm))
        Text(
            text = stringResource(R.string.settings_switch_account_title),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textPrimary,
        )
    }
    MeeshySheetPresence(item = Unit.takeIf { showSheet }) {
        AccountSwitcherSheet(onDismiss = { showSheet = false }, onAccountLeft = onAccountLeft)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AccountSwitcherSheet(
    onDismiss: () -> Unit,
    onAccountLeft: () -> Unit,
    viewModel: AccountSwitcherViewModel = hiltViewModel(),
) {
    val rows by viewModel.rows.collectAsStateWithLifecycle()
    val context = LocalContext.current
    MeeshyModalSheet(onDismissRequest = onDismiss) {
        LaunchedEffect(viewModel) {
            viewModel.effects.collect { effect ->
                when (effect) {
                    AccountSwitcherEffect.Relaunch -> relaunchOnPersistedServer(context)
                    AccountSwitcherEffect.OpenSignIn -> dismiss { onDismiss(); onAccountLeft() }
                }
            }
        }
        Column(
            modifier = Modifier
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Text(
                text = stringResource(R.string.settings_switch_account_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            rows.forEach { row ->
                val current = row.state == AccountRowState.CURRENT
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MeeshyTheme.tokens.backgroundSecondary,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(MaterialTheme.shapes.medium)
                        .clickable(enabled = !current, role = Role.Button) { viewModel.choose(row.account) }
                        .testTag("accounts.row.${row.account.id}"),
                ) {
                    SavedAccountIdentity(
                        account = row.account,
                        statusLabel = when (row.state) {
                            AccountRowState.CURRENT -> stringResource(R.string.settings_account_row_current)
                            AccountRowState.SIGNED_IN -> stringResource(R.string.settings_account_row_signed_in)
                            AccountRowState.SIGNED_OUT -> null
                        },
                        modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
                    )
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
                    .clip(MaterialTheme.shapes.medium)
                    .clickable(role = Role.Button, onClick = viewModel::addAccount)
                    .testTag("accounts.add"),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(MeeshyIcons.Add, contentDescription = null, tint = MeeshyPalette.Indigo500)
                Spacer(Modifier.width(MeeshySpacing.sm))
                Text(
                    text = stringResource(R.string.settings_accounts_add),
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyPalette.Indigo500,
                )
            }
        }
    }
}
