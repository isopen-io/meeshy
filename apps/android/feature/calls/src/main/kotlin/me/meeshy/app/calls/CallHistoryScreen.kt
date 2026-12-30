package me.meeshy.app.calls

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallRecord
import me.meeshy.ui.component.chrome.MeeshyBackButton
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le journal d'appels seul : un mince habillage (barre de titre, retour) autour de [CallJournal]. Le hub téléphone
 * (#21588, onglets Appels et Clavier) embarque [CallJournal] lui-même ; cet écran reste servi tel quel.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CallHistoryScreen(
    onBack: () -> Unit,
    onRedial: (record: CallRecord, isVideo: Boolean) -> Unit,
    viewModel: CallHistoryViewModel = hiltViewModel(),
) {
    MeeshyBackground {
        Scaffold(
            containerColor = Color.Transparent,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Color.Transparent,
                        scrolledContainerColor = Color.Transparent,
                        titleContentColor = MeeshyTheme.tokens.textPrimary,
                    ),
                    navigationIcon = { MeeshyBackButton(onClick = onBack) },
                    title = { Text(stringResource(R.string.call_history_title)) },
                )
            },
        ) { padding ->
            CallJournal(onRedial = onRedial, modifier = Modifier.fillMaxSize().padding(padding), viewModel = viewModel)
        }
    }
}

/**
 * Le journal d'appels, sans habillage : [CallsTab] et sa fiche de détail. Un toucher sur une ligne ouvre la fiche ;
 * le rappel passe par [onRedial] avec le média choisi. L'onglet Appels du hub téléphone et [CallHistoryScreen] le
 * posent tous deux.
 */
@Composable
fun CallJournal(
    onRedial: (record: CallRecord, isVideo: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: CallHistoryViewModel = hiltViewModel(),
) {
    var detail by remember { mutableStateOf<CallRecord?>(null) }
    val state by viewModel.state.collectAsStateWithLifecycle()

    CallsTab(
        onOpenDetail = { detail = it },
        onRedial = onRedial,
        modifier = modifier,
        viewModel = viewModel,
    )

    detail?.let { record ->
        CallDetailSheet(
            record = remember(record, state.records) { viewModel.shown(record) },
            onRedial = { video ->
                detail = null
                onRedial(record, video)
            },
            onDismiss = { detail = null },
        )
    }
}
