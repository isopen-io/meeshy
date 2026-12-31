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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelNewCodeEntry
import me.meeshy.core.kernel.screen.KernelOwnCodeToggle
import me.meeshy.core.kernel.screen.KernelSettingsLaw
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelCodedFolder
import me.meeshy.core.kernel.vault.KernelOwnCodeRemoval
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelSeparateFolder
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyBackButton
import me.meeshy.ui.component.kernel.kernelServesKept
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshySectionHeader
import me.meeshy.ui.component.kit.MeeshySectionHeaderForm
import me.meeshy.ui.component.kit.MeeshySectionHeaderSize
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.component.kit.MeeshyToggleRowContent
import me.meeshy.ui.component.kit.MeeshyToggleRowFace
import me.meeshy.ui.component.kit.MeeshyToggleRowKind
import me.meeshy.ui.component.settings.SettingsCard
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Ce que les réglages lisent du coffre : le mode de chaque dossier, le travail en cours et sa dernière erreur.
 * [codeOnAdd] : « Demander le code à chaque ajout » (#25158) ; `null` quand la passerelle ne sait pas garder sans code.
 * [alertPosition] : « Position dans les alertes » (#22777) ; `null` quand la passerelle ne la connaît pas.
 * [codeKind] : la forme du code du Kernel (#23872) ; `null` quand la passerelle ne la dit pas.
 */
internal data class KernelSettingsFacts(
    val modes: Map<KernelCategory, KernelCategoryMode>,
    val isWorking: Boolean,
    val problem: KernelProblem?,
    val codeOnAdd: Boolean? = null,
    val alertPosition: Boolean? = null,
    val codeKind: KernelCodeKind? = null,
    /** Les genres gardés que cette passerelle sait garder à part (#26896), et ceux qui ont leur propre code. */
    val separable: Set<KernelSeparateFolder> = emptySet(),
    val keptOwnCodes: Set<KernelSeparateFolder> = emptySet(),
    /** Les dossiers de médias ouverts : le code des autres se demande avant de se retirer. */
    val readable: Set<KernelCategory> = KernelCategory.entries.toSet(),
    /** Ce que le pavé montre quand le code d'un dossier refermé se demande. */
    val folderCode: KernelFolderFacts = KernelFolderFacts(),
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
    val setKeptCode: suspend (String, KernelSeparateFolder) -> Boolean = { _, _ -> false },
    val removeKeptCode: suspend (KernelSeparateFolder) -> KernelOwnCodeRemoval = { KernelOwnCodeRemoval.Refused(KernelProblem.UNAVAILABLE) },
    val unlockKept: suspend (KernelCodeTry, KernelSeparateFolder) -> KernelUnlockOutcome? = { _, _ -> null },
    val unlockCategory: suspend (KernelCodeTry, KernelCategory) -> KernelUnlockOutcome? = { _, _ -> null },
    val codePadShown: suspend () -> Unit = {},
    val forgotten: KernelForgottenActions = KernelForgottenActions(),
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
    var refused by remember { mutableStateOf<KernelProblem?>(null) }
    val turnOffKept: (KernelSeparateFolder) -> Unit = { folder ->
        refused = null
        work {
            when (val removal = actions.removeKeptCode(folder)) {
                KernelOwnCodeRemoval.Removed -> Unit
                KernelOwnCodeRemoval.NeedsItsCode -> onPage(KernelSettingsPage.KeptCodeRemoval(folder))
                is KernelOwnCodeRemoval.Refused -> refused = removal.problem
            }
        }
    }
    val turnOff: (KernelCategory) -> Unit = { category ->
        refused = null
        work { if (!actions.removeOwnCode(category)) refused = KernelProblem.GENERIC }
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
                SettingsPage(shown, facts.copy(isWorking = busy, folderCode = facts.folderCode.copy(isWorking = busy)), actions, work, refused, turnOff, turnOffKept, onPage)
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
    refused: KernelProblem?,
    turnOff: (KernelCategory) -> Unit,
    turnOffKept: (KernelSeparateFolder) -> Unit,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    val toMain = { onPage(KernelSettingsPage.Main) }
    when (page) {
        KernelSettingsPage.Main -> SettingsMain(facts, actions, work, refused, turnOff, turnOffKept, onPage)
        KernelSettingsPage.ChangeCode -> KernelNewCodePad(
            title = stringResource(R.string.kernel_settings_newCode),
            isWorking = facts.isWorking,
            problem = facts.problem,
            save = actions.changeVaultCode,
            work = work,
            onSaved = toMain,
        )
        is KernelSettingsPage.OwnCode -> KernelNewCodePad(
            title = stringResource(R.string.kernel_settings_categoryCode, categoryTitle(page.category)),
            isWorking = facts.isWorking,
            problem = facts.problem,
            save = { code, _ -> actions.setOwnCode(code, page.category) },
            work = work,
            onSaved = toMain,
        )
        is KernelSettingsPage.KeptCode -> KernelNewCodePad(
            title = stringResource(R.string.kernel_settings_categoryCode, stringResource(page.folder.title)),
            isWorking = facts.isWorking,
            problem = facts.problem,
            save = { code, _ -> actions.setKeptCode(code, page.folder) },
            work = work,
            onSaved = toMain,
        )
        is KernelSettingsPage.CategoryCodeRemoval -> CodeRemovalGate(
            folder = remember(page) { KernelCodedFolder.Media(page.category) },
            facts = facts,
            actions = actions,
            unlock = { attempt -> actions.unlockCategory(attempt, page.category) },
            toMain = toMain,
            remove = { turnOff(page.category) },
        )
        is KernelSettingsPage.KeptCodeRemoval -> CodeRemovalGate(
            folder = remember(page) { KernelCodedFolder.Kept(page.folder) },
            facts = facts,
            actions = actions,
            unlock = { attempt -> actions.unlockKept(attempt, page.folder) },
            toMain = toMain,
            remove = { turnOffKept(page.folder) },
        )
        KernelSettingsPage.Journal -> AttemptsJournal(actions.attempts)
        KernelSettingsPage.Intro -> KernelIntroReplay(onDone = toMain)
    }
}

/** Le code d'un dossier fermé se demande avant de se retirer ; oublié, celui du Kernel le remplace (#26902). */
@Composable
private fun CodeRemovalGate(
    folder: KernelCodedFolder,
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    unlock: suspend (KernelCodeTry) -> KernelUnlockOutcome?,
    toMain: () -> Unit,
    remove: () -> Unit,
) = KernelFolderGate(
    folder = folder,
    facts = facts.folderCode,
    forgotten = actions.forgotten,
    // La page quittée annule cette attente : le bon code ne retire alors rien.
    onUnlock = { attempt ->
        unlock(attempt).also {
            if (it == KernelUnlockOutcome.Opened) {
                toMain()
                remove()
            }
        }
    },
    onCancel = toMain,
    onShown = actions.codePadShown,
    onReset = toMain,
)

@Composable
private fun headerTitle(page: KernelSettingsPage): String = when (page) {
    KernelSettingsPage.Main -> stringResource(R.string.kernel_settings)
    KernelSettingsPage.ChangeCode -> stringResource(R.string.kernel_settings_changeCode)
    is KernelSettingsPage.OwnCode, is KernelSettingsPage.KeptCode, is KernelSettingsPage.CategoryCodeRemoval,
    is KernelSettingsPage.KeptCodeRemoval,
    -> stringResource(R.string.kernel_settings_ownCodes)
    KernelSettingsPage.Journal -> stringResource(R.string.kernel_settings_journal)
    KernelSettingsPage.Intro -> stringResource(R.string.kernel_intro_replay)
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
 * N12 : six sections — le code, le code à chaque ajout (#25158), les codes propres, le journal et la présentation (#23872), la position dans les
 * alertes (#22777), la destruction. Les pieds d'iOS ne sont pas repris : le module est au plafond de son cliquet de texte natif (#17587), écart
 * consigné sur #24428.
 */
@Composable
private fun SettingsMain(
    facts: KernelSettingsFacts,
    actions: KernelSettingsActions,
    work: (suspend () -> Unit) -> Unit,
    refused: KernelProblem?,
    turnOff: (KernelCategory) -> Unit,
    turnOffKept: (KernelSeparateFolder) -> Unit,
    onPage: (KernelSettingsPage?) -> Unit,
) {
    val servesKept = kernelServesKept()
    val toggled: (KernelCategory, Boolean) -> Unit = { category, enabled ->
        when (val toggle = KernelSettingsLaw.ownCodeToggled(category, enabled, isReadable = category in facts.readable)) {
            is KernelOwnCodeToggle.AskCode -> onPage(KernelSettingsPage.OwnCode(toggle.category))
            is KernelOwnCodeToggle.AskItsCode -> onPage(KernelSettingsPage.CategoryCodeRemoval(toggle.category))
            is KernelOwnCodeToggle.Remove -> turnOff(toggle.category)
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
                subtitle = facts.codeKind?.let { stringResource(it.title) },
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
                if (servesKept) {
                    KernelKeptFolder.entries.forEach { folder ->
                        if (folder.separate in facts.separable) {
                            val own = folder.separate in facts.keptOwnCodes
                            MeeshyToggleRow(
                                title = stringResource(folder.title),
                                onClick = { if (own) turnOffKept(folder.separate) else onPage(KernelSettingsPage.KeptCode(folder.separate)) },
                                accessory = MeeshyToggleRowAccessory.Toggle(own),
                                showsDivider = true,
                                tone = MeeshyGlassTone.Theme,
                                enabled = !facts.isWorking,
                            )
                        } else {
                            KeptFolderLine(folder)
                        }
                    }
                }
            }
            refused?.let { SettingProblem(it.takeIf { problem -> problem != KernelProblem.GENERIC } ?: facts.problem) }
            if (servesKept && facts.separable.isNotEmpty()) SettingLine(stringResource(R.string.kernel_kept_apartNotice), MeeshyTheme.tokens.textSecondary)
            if (servesKept && KernelSeparateFolder.MESSAGES !in facts.keptOwnCodes) SettingLine(stringResource(R.string.kernel_kept_opensWithKernelCode), MeeshyTheme.tokens.textSecondary)
        }
        SettingsCard(tint = MeeshyPalette.Indigo500) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_settings_journal),
                onClick = { onPage(KernelSettingsPage.Journal) },
                accessory = MeeshyToggleRowAccessory.Chevron,
                tone = MeeshyGlassTone.Theme,
                enabled = !facts.isWorking,
            )
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_intro_replay),
                onClick = { onPage(KernelSettingsPage.Intro) },
                accessory = MeeshyToggleRowAccessory.Chevron,
                showsDivider = true,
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

/** Sans second code possible (#26081) : la ligne dit lequel l'ouvre, et ne se touche pas. */
@Composable
private fun KeptFolderLine(folder: KernelKeptFolder) {
    val title = stringResource(folder.title)
    val code = stringResource(R.string.kernel_setup_categories_kernelCode)
    MeeshyToggleRowFace(
        content = MeeshyToggleRowContent(
            title = title,
            accessory = MeeshyToggleRowAccessory.Value(code),
            showsDivider = true,
            tone = MeeshyGlassTone.Theme,
        ),
        modifier = Modifier.clearAndSetSemantics { contentDescription = "$title, $code" },
    )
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
private fun SettingLine(text: String, color: Color = MeeshyPalette.Error) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = color,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
    )
}

/**
 * Saisie puis confirmation d'un nouveau code (miroir de `KernelNewCodeSheet`), refusé s'il a la forme d'une date de
 * naissance ([KernelNewCodeEntry]). Enregistré, on remonte aux réglages ; refusé par la passerelle, le pavé secoue et dit
 * pourquoi. L'enregistrement court sur la portée des réglages ([work]) et le coffre le mène au bout même page quittée.
 */
@Composable
internal fun KernelNewCodePad(
    title: String,
    isWorking: Boolean,
    problem: KernelProblem?,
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
        warning = entry.rejection?.let { rejectionLine(it) } ?: if (failed) problemLine(problem ?: KernelProblem.GENERIC) else null,
        isWorking = isWorking,
        rejection = entry.rejections + failures,
        recommendsAlphanumeric = true,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code, kind ->
            if (!isWorking) {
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
