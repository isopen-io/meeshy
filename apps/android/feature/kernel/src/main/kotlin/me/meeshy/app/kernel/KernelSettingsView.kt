package me.meeshy.app.kernel

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelNewCodeEntry
import me.meeshy.core.kernel.screen.KernelOwnCodeToggle
import me.meeshy.core.kernel.screen.KernelSettingsLaw
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelPhases
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyBackButton
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshySectionHeaderForm
import me.meeshy.ui.component.kit.MeeshySectionHeaderSize
import me.meeshy.ui.component.kit.MeeshySkeleton
import me.meeshy.ui.component.kit.MeeshySkeletonShape
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.component.kit.MeeshyToggleRowKind
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val SKELETON_ROWS = 4
private const val SKELETON_GLYPH_DP = 24f

/**
 * Ce que les réglages lisent du coffre : le mode de chaque dossier, le travail en cours et sa dernière erreur.
 * [codeOnAdd] : « Demander le code à chaque ajout » (#25158) ; `null` quand la passerelle ne sait pas garder sans code.
 * [alertPosition] : « Position dans les alertes » (#22777) ; `null` quand la passerelle ne la connaît pas.
 */
internal data class KernelSettingsFacts(
    val modes: Map<KernelCategory, KernelCategoryMode>,
    val isWorking: Boolean,
    val problem: KernelProblem?,
    val codeOnAdd: Boolean? = null,
    val alertPosition: Boolean? = null,
)

/**
 * Les gestes des réglages, rendus par l'écran racine qui tient le coffre. Détruire n'est pas une page des réglages :
 * [requestDestroy] la confie à l'écran racine, qui l'héberge au-dessus de toute phase (relecture de la PR #24478).
 */
internal class KernelSettingsActions(
    val changeVaultCode: suspend (String, KernelCodeKind) -> Boolean,
    val setOwnCode: suspend (String, KernelCategory) -> Boolean,
    val removeOwnCode: suspend (KernelCategory) -> Boolean,
    val attempts: suspend () -> KernelAttemptsRead,
    val requestDestroy: () -> Unit,
    val setCodeOnAdd: suspend (Boolean) -> Boolean = { false },
    val setAlertPosition: suspend (Boolean) -> Boolean = { false },
)

/**
 * N12 et N13, miroir de `KernelSettingsView` d'iOS : changer le code du Kernel, un code propre par dossier, le journal des
 * tentatives, et la demande de destruction. Les pages se succèdent DANS la fenêtre protégée du Kernel
 * ([KernelSecureWindow]) ; le retour système remonte d'une page ([KernelSettingsLaw.back]). Tant qu'un enregistrement
 * court, quitter la page n'est pas offert : le retour est intercepté sans effet, et ce qui en sortirait est éteint. Un
 * code saisi ne vit qu'en mémoire de composition.
 */
@Composable
internal fun KernelSettings(
    page: KernelSettingsPage,
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf(false) }
    val busy = pending || facts.isWorking
    val work: (suspend () -> Unit) -> Unit = { block ->
        if (!pending) {
            pending = true
            scope.launch {
                try {
                    block()
                } finally {
                    pending = false
                }
            }
        }
    }
    BackHandler { if (!busy) onPage(KernelSettingsLaw.back(page)) }
    val reduce = LocalReduceMotion.current
    AnimatedContent(
        targetState = page,
        transitionSpec = { kernelPageTransform(reduce, deeper = KernelSettingsLaw.deepens(from = initialState, to = targetState)) },
        label = "kernel-settings-page",
        modifier = Modifier.fillMaxSize(),
    ) { shown ->
        Column(modifier = Modifier.fillMaxSize()) {
            SettingsHeader(title = headerTitle(shown), enabled = !busy, onBack = { onPage(KernelSettingsLaw.back(shown)) })
            Box(modifier = Modifier.weight(1f)) {
                SettingsPage(shown, facts.copy(isWorking = busy), actions, work, onPage)
            }
        }
    }
}

/**
 * Le passage d'une page du Kernel à l'autre : celle qui s'enfonce ([deeper]) entre par la fin de la ligne, celle qui
 * remonte par son début — `Start`/`End`, donc miroité en arabe —, d'un quart de largeur sous un fondu : les pages n'ont
 * pas de fond, la sortante s'efface au lieu de rester lisible sous l'entrante. Le quart et le fondu des menus de la
 * maison (`ConversationMenuContent`), éteint sous la réduction des animations.
 */
internal fun <S> AnimatedContentTransitionScope<S>.kernelPageTransform(reduce: Boolean, deeper: Boolean): ContentTransform {
    val towards = if (deeper) SlideDirection.Start else SlideDirection.End
    return meeshyContentTransform(
        reduce,
        (fadeIn(MeeshyMotion.springDefault()) + slideIntoContainer(towards, MeeshyMotion.springDefault()) { it / 4 }) togetherWith
            (fadeOut(MeeshyMotion.springDefault()) + slideOutOfContainer(towards, MeeshyMotion.springDefault()) { it / 4 }),
    )
}

@Composable
private fun SettingsPage(
    page: KernelSettingsPage,
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    work: (suspend () -> Unit) -> Unit,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    val toMain = { onPage(KernelSettingsPage.Main) }
    when (page) {
        KernelSettingsPage.Main -> SettingsMain(facts, actions, work, onPage)
        KernelSettingsPage.ChangeCode -> NewCodePad(
            title = stringResource(R.string.kernel_settings_newCode),
            facts = facts,
            save = actions.changeVaultCode,
            work = work,
            onSaved = toMain,
        )
        is KernelSettingsPage.OwnCode -> NewCodePad(
            title = stringResource(R.string.kernel_settings_categoryCode, categoryTitle(page.category)),
            facts = facts,
            save = { code, _ -> actions.setOwnCode(code, page.category) },
            work = work,
            onSaved = toMain,
        )
        KernelSettingsPage.Journal -> AttemptsJournal(actions.attempts)
    }
}

@Composable
private fun headerTitle(page: KernelSettingsPage): String = when (page) {
    KernelSettingsPage.Main -> stringResource(R.string.kernel_settings)
    KernelSettingsPage.ChangeCode -> stringResource(R.string.kernel_settings_changeCode)
    is KernelSettingsPage.OwnCode -> stringResource(R.string.kernel_settings_ownCodes)
    KernelSettingsPage.Journal -> stringResource(R.string.kernel_settings_journal)
}

@Composable
private fun SettingsHeader(title: String, enabled: Boolean, onBack: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.xs),
    ) {
        MeeshyBackButton(onClick = onBack, enabled = enabled)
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

/**
 * N12 : six sections — le code, le code à chaque ajout (#25158), les codes propres, le journal, la position dans les
 * alertes (#22777), la destruction. Les pieds d'iOS ne sont pas repris : le module est au plafond de son cliquet de texte natif (#17587), écart
 * consigné sur #24428.
 */
@Composable
private fun SettingsMain(
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    work: (suspend () -> Unit) -> Unit,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    var failed by remember { mutableStateOf(false) }
    val toggled: (KernelCategory, Boolean) -> Unit = { category, enabled ->
        failed = false
        when (val toggle = KernelSettingsLaw.ownCodeToggled(category, enabled)) {
            is KernelOwnCodeToggle.AskCode -> onPage(KernelSettingsPage.OwnCode(toggle.category))
            is KernelOwnCodeToggle.Remove -> work { failed = !actions.removeOwnCode(toggle.category) }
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
        facts.codeOnAdd?.let { SettingSwitch(R.string.kernel_settings_codeOnAdd, it, facts, actions.setCodeOnAdd, work) }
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
            if (failed) SettingProblem(facts.problem)
        }
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_journal),
                onClick = { onPage(KernelSettingsPage.Journal) },
                accessory = MeeshyToggleRowAccessory.Chevron,
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
        }
        facts.alertPosition?.let { AlertPositionSection(it, facts, actions.setAlertPosition, work) }
        SettingsCard(tint = MeeshyPalette.Error) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_destroyAll),
                onClick = actions.requestDestroy,
                kind = MeeshyToggleRowKind.Destructive,
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
        }
    }
}

/**
 * « Position dans les alertes » (#22777). L'autorisation de l'appareil se demande ici, au moment d'activer, jamais pendant
 * un essai de code ; refusée, l'interrupteur reste éteint et le dit.
 */
@Composable
private fun AlertPositionSection(
    enabled: Boolean,
    facts: KernelSettingsFacts,
    change: suspend (Boolean) -> Boolean,
    work: (suspend () -> Unit) -> Unit,
) {
    var denied by remember { mutableStateOf(false) }
    var granted by remember { mutableStateOf<(() -> Unit)?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        denied = answers.values.none { it }
        if (!denied) granted?.invoke()
        granted = null
    }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        SettingSwitch(R.string.kernel_settings_alertPosition, enabled, facts, change, work) { asked, proceed ->
            denied = false
            if (asked) {
                granted = proceed
                ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            } else {
                proceed()
            }
        }
        if (denied) SettingLine(stringResource(R.string.kernel_alertPosition_denied))
    }
}

/**
 * Un interrupteur du coffre : il suit le geste, puis dit l'état réel, qu'un autre appareil a pu changer ; un refus se lit
 * dessous. [before] peut retenir le geste, le temps d'une autorisation.
 */
@Composable
private fun SettingSwitch(
    @StringRes title: Int,
    on: Boolean,
    facts: KernelSettingsFacts,
    change: suspend (Boolean) -> Boolean,
    work: (suspend () -> Unit) -> Unit,
    before: (Boolean, () -> Unit) -> Unit = { _, proceed -> proceed() },
) {
    var asked by remember { mutableStateOf<Boolean?>(null) }
    var refused by remember { mutableStateOf<Boolean?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            MeeshyToggleRow(
                title = stringResource(title),
                onClick = {
                    before(!on) {
                        work {
                            asked = !on
                            refused = null
                            try {
                                if (!change(!on)) refused = !on
                            } finally {
                                asked = null
                            }
                        }
                    }
                },
                accessory = MeeshyToggleRowAccessory.Toggle(asked ?: on),
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
        }
        if (refused != null && refused != on) SettingProblem(facts.problem)
    }
}

@Composable
private fun SettingProblem(problem: KernelProblem?) = SettingLine(problemLine(problem ?: KernelProblem.GENERIC))

@Composable
private fun SettingLine(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MeeshyPalette.Error,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
    )
}

/**
 * Saisie puis confirmation d'un nouveau code (miroir de `KernelNewCodeSheet`), refusé s'il a la forme d'une date de
 * naissance ([KernelNewCodeEntry]). Enregistré, on remonte aux réglages ; refusé par la passerelle, le pavé secoue et dit
 * pourquoi. L'enregistrement court sur la portée des réglages ([work]) et le coffre le mène au bout même page quittée.
 */
@Composable
private fun NewCodePad(
    title: String,
    facts: KernelSettingsFacts,
    save: suspend (String, KernelCodeKind) -> Boolean,
    work: (suspend () -> Unit) -> Unit,
    onSaved: () -> Unit,
) {
    var entry by remember { mutableStateOf(KernelNewCodeEntry()) }
    var failures by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    KernelPinPad(
        title = if (entry.confirming) stringResource(R.string.kernel_setup_confirm_title) else title,
        subtitle = stringResource(if (entry.confirming) R.string.kernel_setup_confirm_hint else R.string.kernel_setup_code_digitsHint),
        warning = entry.rejection?.let { rejectionLine(it) } ?: if (failed) problemLine(facts.problem ?: KernelProblem.GENERIC) else null,
        isWorking = facts.isWorking,
        rejection = entry.rejections + failures,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code, kind ->
            if (!facts.isWorking) {
                failed = false
                val next = entry.receive(code)
                entry = next.entry
                next.saved?.let { chosen ->
                    work {
                        if (save(chosen, kind)) {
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

/**
 * N13 : le journal des tentatives — réussite ou échec, la date, puis le lieu, l'IP partielle et l'appareil. Il tient
 * SA lecture : son chargement, son échec et « Réessayer » sont les siens, jamais la dernière erreur du coffre.
 */
@Composable
private fun AttemptsJournal(attempts: suspend () -> KernelAttemptsRead) {
    var reads by remember { mutableIntStateOf(0) }
    val read by produceState<KernelAttemptsRead?>(null, reads) {
        value = null
        value = attempts()
    }
    when (val shown = read) {
        null -> JournalSkeleton(stringResource(R.string.kernel_journal_loading))
        is KernelAttemptsRead.Failed -> MeeshyStateBlock(
            kind = MeeshyStateBlockKind.Error,
            title = problemLine(shown.problem),
            primary = MeeshyStateBlockAction(title = stringResource(R.string.kernel_retry), perform = { reads += 1 }),
            modifier = Modifier.fillMaxSize(),
        )
        is KernelAttemptsRead.Rows -> if (shown.rows.isEmpty()) {
            KernelMessage(stringResource(R.string.kernel_category_empty))
        } else {
            AttemptsList(shown.rows)
        }
    }
}

@Composable
private fun AttemptsList(rows: List<KernelAttemptRow>) {
    val format = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = MeeshySpacing.lg),
        contentPadding = WindowInsets.navigationBars.asPaddingValues(),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        itemsIndexed(rows, key = { index, row -> "${row.at}#$index" }) { _, row -> AttemptLine(row, format) }
    }
}

/** Le chargement du journal, à la forme de ses lignes ; le lecteur d'écran entend ce qui se lit. */
@Composable
private fun JournalSkeleton(label: String) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm)
            .semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        repeat(SKELETON_ROWS) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                MeeshySkeleton(MeeshySkeletonShape.Circle(SKELETON_GLYPH_DP))
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                    MeeshySkeleton(MeeshySkeletonShape.Line(widthRatio = 0.5f))
                    MeeshySkeleton(MeeshySkeletonShape.Line(widthRatio = 0.8f))
                }
            }
        }
    }
}

@Composable
private fun AttemptLine(row: KernelAttemptRow, format: DateFormat) {
    val at = KernelPhases.epochMs(row.at)?.let { format.format(Date(it)) } ?: row.at
    val detail = KernelSettingsLaw.attemptDetail(row)
    val outcome = stringResource(
        when {
            row.success -> R.string.kernel_attempt_succeeded
            row.isInterrupted -> R.string.kernel_attempt_interrupted
            else -> R.string.kernel_attempt_failed
        },
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = MeeshySpacing.sm)
            .semantics(mergeDescendants = true) { stateDescription = outcome },
    ) {
        Icon(
            imageVector = when {
                row.success -> MeeshyIcons.CheckCircleFilled
                row.isInterrupted -> MeeshyIcons.Hourglass
                else -> MeeshyIcons.ErrorFilled
            },
            contentDescription = null,
            tint = when {
                row.success -> MeeshyPalette.Success
                row.isInterrupted -> MeeshyTheme.tokens.textSecondary
                else -> MeeshyPalette.Error
            },
        )
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs)) {
            Text(text = at, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary)
            if (row.isInterrupted) {
                Text(text = outcome, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary)
            }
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
