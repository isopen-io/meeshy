package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelNewCodeEntry
import me.meeshy.core.kernel.screen.KernelOwnCodeToggle
import me.meeshy.core.kernel.screen.KernelSettingsLaw
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.chrome.MeeshyBackButton
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshySectionHeaderForm
import me.meeshy.ui.component.kit.MeeshySectionHeaderSize
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.component.kit.MeeshyToggleRowKind
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que les réglages lisent du coffre : le mode de chaque dossier, le travail en cours et sa dernière erreur. */
internal data class KernelSettingsFacts(
    val modes: Map<KernelCategory, KernelCategoryMode>,
    val isWorking: Boolean,
    val problem: KernelProblem?,
)

/** Les gestes des réglages, rendus par l'écran racine qui tient le coffre. */
internal class KernelSettingsActions(
    val changeVaultCode: suspend (String) -> Boolean,
    val setOwnCode: suspend (String, KernelCategory) -> Boolean,
    val removeOwnCode: suspend (KernelCategory) -> Boolean,
    val attempts: suspend () -> List<KernelAttemptRow>,
    val destroy: suspend (String) -> Boolean,
)

/**
 * N12 à N14, miroir de `KernelSettingsView` d'iOS : changer le code du Kernel, un code propre par dossier, le journal des
 * tentatives, détruire maintenant. Les pages se succèdent DANS la fenêtre protégée du Kernel ([KernelSecureWindow]) ;
 * le retour système remonte d'une page ([KernelSettingsLaw.back]). Un code saisi ne vit qu'en mémoire de composition.
 */
@Composable
internal fun KernelSettings(
    page: KernelSettingsPage,
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    BackHandler { onPage(KernelSettingsLaw.back(page)) }
    val back = { onPage(KernelSettingsLaw.back(page)) }
    val toMain = { onPage(KernelSettingsPage.Main) }
    Column(modifier = Modifier.fillMaxSize()) {
        SettingsHeader(title = headerTitle(page), onBack = back)
        Box(modifier = Modifier.weight(1f)) {
            when (page) {
                KernelSettingsPage.Main -> SettingsMain(facts, actions, onPage)
                KernelSettingsPage.ChangeCode -> NewCodePad(
                    title = stringResource(R.string.kernel_settings_newCode),
                    facts = facts,
                    save = actions.changeVaultCode,
                    onSaved = toMain,
                )
                is KernelSettingsPage.OwnCode -> NewCodePad(
                    title = stringResource(R.string.kernel_settings_categoryCode, categoryTitle(page.category)),
                    facts = facts,
                    save = { code -> actions.setOwnCode(code, page.category) },
                    onSaved = toMain,
                )
                KernelSettingsPage.Journal -> AttemptsJournal(facts.problem, actions.attempts)
                KernelSettingsPage.Destroy -> KernelDestroyConfirm(
                    isWorking = facts.isWorking,
                    problem = facts.problem,
                    onDestroy = actions.destroy,
                    onClose = toMain,
                )
            }
        }
    }
}

@Composable
private fun headerTitle(page: KernelSettingsPage): String? = when (page) {
    KernelSettingsPage.Main -> stringResource(R.string.kernel_settings)
    KernelSettingsPage.ChangeCode -> stringResource(R.string.kernel_settings_changeCode)
    is KernelSettingsPage.OwnCode -> stringResource(R.string.kernel_settings_ownCodes)
    KernelSettingsPage.Journal -> stringResource(R.string.kernel_settings_journal)
    KernelSettingsPage.Destroy -> null
}

@Composable
private fun SettingsHeader(title: String?, onBack: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.xs),
    ) {
        MeeshyBackButton(onClick = onBack)
        if (title != null) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() },
            )
        }
    }
}

/** N12 : quatre sections, dans l'ordre d'iOS — le code, les codes propres et leur note, le journal, la destruction. */
@Composable
private fun SettingsMain(facts: KernelSettingsFacts, actions: KernelSettingsActions, onPage: (KernelSettingsPage?) -> Unit) {
    val scope = rememberCoroutineScope()
    var failed by remember { mutableStateOf(false) }
    val toggled: (KernelCategory, Boolean) -> Unit = { category, enabled ->
        failed = false
        when (val toggle = KernelSettingsLaw.ownCodeToggled(category, enabled)) {
            is KernelOwnCodeToggle.AskCode -> onPage(KernelSettingsPage.OwnCode(toggle.category))
            is KernelOwnCodeToggle.Remove -> scope.launch { failed = !actions.removeOwnCode(toggle.category) }
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_changeCode),
                onClick = { onPage(KernelSettingsPage.ChangeCode) },
                accessory = MeeshyToggleRowAccessory.Chevron,
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            MeeshySectionHeader(
                title = stringResource(R.string.kernel_settings_ownCodes),
                form = MeeshySectionHeaderForm.Overline,
                size = MeeshySectionHeaderSize.Sheet,
            )
            SettingsCard(tint = MeeshyPalette.Indigo500) {
                KernelCategory.entries.forEachIndexed { index, category ->
                    val own = facts.modes[category] == KernelCategoryMode.OWN_CODE
                    MeeshyToggleRow(
                        title = categoryTitle(category),
                        onClick = { toggled(category, !own) },
                        accessory = MeeshyToggleRowAccessory.Toggle(own),
                        showsDivider = index > 0,
                        tone = MeeshyGlassTone.Theme,
                        enabled = !facts.isWorking,
                    )
                }
            }
            Text(
                text = stringResource(R.string.kernel_settings_ownCodesFooter),
                style = MaterialTheme.typography.bodySmall,
                color = MeeshyTheme.tokens.textSecondary,
                modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
            )
            if (failed) {
                Text(
                    text = problemLine(facts.problem ?: KernelProblem.GENERIC),
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyPalette.Error,
                    modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
                )
            }
        }
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_journal),
                onClick = { onPage(KernelSettingsPage.Journal) },
                accessory = MeeshyToggleRowAccessory.Chevron,
                tone = MeeshyGlassTone.Theme,
            )
        }
        SettingsCard(tint = MeeshyPalette.Error) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_destroy),
                onClick = { onPage(KernelSettingsPage.Destroy) },
                kind = MeeshyToggleRowKind.Destructive,
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
        }
    }
}

/**
 * Saisie puis confirmation d'un nouveau code (miroir de `KernelNewCodeSheet`), refusé s'il a la forme d'une date de
 * naissance ([KernelNewCodeEntry]). Enregistré, on remonte aux réglages ; refusé par la passerelle, le pavé secoue et dit
 * pourquoi.
 */
@Composable
private fun NewCodePad(title: String, facts: KernelSettingsFacts, save: suspend (String) -> Boolean, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var entry by remember { mutableStateOf(KernelNewCodeEntry()) }
    var saving by remember { mutableStateOf(false) }
    var failures by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    KernelPinPad(
        title = if (entry.confirming) stringResource(R.string.kernel_setup_confirm_title) else title,
        subtitle = stringResource(if (entry.confirming) R.string.kernel_setup_confirm_hint else R.string.kernel_setup_code_digitsHint),
        warning = entry.rejection?.let { rejectionLine(it) } ?: if (failed) problemLine(facts.problem ?: KernelProblem.GENERIC) else null,
        isWorking = saving || facts.isWorking,
        rejection = entry.rejections + failures,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code ->
            if (!saving) {
                failed = false
                val next = entry.receive(code)
                entry = next.entry
                next.saved?.let { chosen ->
                    saving = true
                    scope.launch {
                        val saved = try {
                            save(chosen)
                        } finally {
                            saving = false
                        }
                        if (saved) {
                            onSaved()
                        } else {
                            failed = true
                            failures += 1
                        }
                    }
                }
            }
        },
    )
}

/** N13 : le journal des tentatives — réussite ou échec, la date, puis le lieu, l'IP partielle et l'appareil. */
@Composable
private fun AttemptsJournal(problem: KernelProblem?, attempts: suspend () -> List<KernelAttemptRow>) {
    val rows by produceState<List<KernelAttemptRow>?>(null) { value = attempts() }
    val shown = rows
    when {
        shown == null -> KernelLoading(stringResource(R.string.kernel_loading))
        shown.isEmpty() -> KernelMessage(if (problem != null) problemLine(problem) else stringResource(R.string.kernel_category_empty))
        else -> LazyColumn(
            modifier = Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        ) {
            items(shown) { row -> AttemptLine(row) }
        }
    }
}

@Composable
private fun AttemptLine(row: KernelAttemptRow) {
    val at = KernelPhases.epochMs(row.at)?.let { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(it)) } ?: row.at
    val detail = KernelSettingsLaw.attemptDetail(row)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = MeeshySpacing.sm)
            .semantics(mergeDescendants = true) {},
    ) {
        Icon(
            imageVector = if (row.success) MeeshyIcons.CheckCircleFilled else MeeshyIcons.ErrorFilled,
            contentDescription = null,
            tint = if (row.success) MeeshyPalette.Success else MeeshyPalette.Error,
        )
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
            Text(text = at, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary)
            if (detail.isNotEmpty()) {
                Text(
                    text = detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
