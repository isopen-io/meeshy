package me.meeshy.app.kernel

import android.icu.text.ListFormatter
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.screen.KernelAttemptLadder
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelSetupAssistant
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVaultState
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyGroupCardDivider
import me.meeshy.ui.component.kit.MeeshyGroupCardLayout
import me.meeshy.ui.component.kit.MeeshyGroupCardSurface
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionDecor
import me.meeshy.ui.component.kit.MeeshyMedallionKind
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteForm
import me.meeshy.ui.component.kit.MeeshyNoteItem
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyNoteLead
import me.meeshy.ui.component.kit.MeeshyNoteList
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.component.kit.MeeshyToggleRow
import me.meeshy.ui.component.kit.MeeshyToggleRowAccessory
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import java.text.NumberFormat

private val CONSENT_VISUAL_FLOOR = 520.dp
private val SHORT_VISUAL_FLOOR = 240.dp

/** N2a — ce qu'un code oublié et des essais ratés coûtent, puis le consentement qui débloque la suite. */
@Composable
internal fun KernelSetupConsent(accepted: Boolean, alertAddress: String?, onAccept: (Boolean) -> Unit, onContinue: () -> Unit) {
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_forgot_title),
        sentence = stringResource(R.string.kernel_setup_forgot_detail),
        primary = KernelSetupAction(
            title = stringResource(R.string.kernel_setup_continue),
            disabledReason = if (accepted) null else stringResource(R.string.kernel_setup_consent_required),
            onClick = onContinue,
        ),
        visualFloor = CONSENT_VISUAL_FLOOR,
        visual = { KernelVaultVisual(it, icon = MeeshyIcons.Key) },
    ) {
        AttemptLadderCard(alertAddress)
        MeeshyGroupCard(
            surface = if (accepted) MeeshyGroupCardSurface.Accent else MeeshyGroupCardSurface.Raised,
            layout = MeeshyGroupCardLayout.Group,
        ) {
            MeeshyToggleRow(
                title = stringResource(R.string.kernel_setup_noRecovery),
                onClick = { onAccept(!accepted) },
                accessory = MeeshyToggleRowAccessory.Checkbox(accepted),
                tint = MeeshyPalette.Indigo500,
            )
        }
    }
}

@Composable
private fun AttemptLadderCard(alertAddress: String?) {
    MeeshyGroupCard {
        Column(modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.lg), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            Text(
                text = stringResource(R.string.kernel_setup_attempts_title),
                fontSize = MeeshyFontSize.headline,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            if (isLargeKernelText()) {
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                    KernelAttemptLadder.rungs.forEach { RungView(it, Modifier.fillMaxWidth()) }
                }
            } else {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                    KernelAttemptLadder.rungs.forEach { RungView(it, Modifier.weight(1f)) }
                }
            }
            if (alertAddress != null) {
                MeeshyNote(
                    text = stringResource(R.string.kernel_setup_attempts_mail),
                    form = MeeshyNoteForm.Banner,
                    lead = MeeshyNoteLead.Icon(MeeshyIcons.MailFilled),
                    detail = "${stringResource(R.string.kernel_setup_alertsTo)} $alertAddress",
                )
            }
        }
    }
}

@Composable
private fun RungView(rung: KernelAttemptLadder.Rung, modifier: Modifier) {
    val attempts = kernelAttempts(rung)
    val pause = kernelPause(rung)
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = modifier.clearAndSetSemantics { contentDescription = "$attempts, $pause" },
    ) {
        MeeshyMedallion(value = attempts, kind = if (rung.destroys) MeeshyMedallionKind.Err else MeeshyMedallionKind.Warn, size = MeeshyMedallionSize.S44)
        Text(
            text = pause,
            fontSize = MeeshyFontSize.subhead,
            fontWeight = FontWeight.SemiBold,
            color = if (rung.destroys) MeeshyTheme.tokens.errorInk else MeeshyTheme.tokens.textPrimary,
        )
    }
}

/** « 3 », « 5 », « 7–9 », « 10 » : l'échelle de la politique, dans les chiffres de la langue. */
@Composable
internal fun kernelAttempts(rung: KernelAttemptLadder.Rung): String {
    val number = NumberFormat.getIntegerInstance(LocalConfiguration.current.locales[0])
    return if (rung.first == rung.last) number.format(rung.first) else "${number.format(rung.first)}–${number.format(rung.last)}"
}

@Composable
internal fun kernelPause(rung: KernelAttemptLadder.Rung): String =
    if (rung.destroys) stringResource(R.string.kernel_setup_destroyed) else pauseLabel(rung.lockForMs)

/** N2b — les quatre catégories, chacune ouverte par le code du Kernel ou par le sien. */
@Composable
internal fun KernelSetupCategories(ownCode: Set<KernelCategory>, assistant: KernelSetupAssistant) {
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_categories_title),
        sentence = stringResource(R.string.kernel_setup_categories_body),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_createMine)) { assistant.update { it.finishCategories() } },
        secondary = if (ownCode.isEmpty()) {
            null
        } else {
            KernelSetupAction(stringResource(R.string.kernel_setup_categories_skip)) { assistant.update { it.skipCategories() } }
        },
        visual = { KernelVaultVisual(it, isClosed = false) },
    ) {
        MeeshyGroupCard(layout = MeeshyGroupCardLayout.Group) {
            KernelCategory.entries.forEachIndexed { index, category ->
                if (index > 0) MeeshyGroupCardDivider()
                val isOwn = category in ownCode
                MeeshyToggleRow(
                    title = categoryTitle(category),
                    onClick = { assistant.update { it.toggle(category) } },
                    subtitle = stringResource(if (isOwn) R.string.kernel_setup_categories_ownCode else R.string.kernel_setup_categories_kernelCode),
                    accessory = MeeshyToggleRowAccessory.Toggle(isOwn),
                    tint = MeeshyPalette.Indigo500,
                    icon = categoryIcon(category),
                )
            }
        }
        if (ownCode.isNotEmpty()) MeeshyNote(stringResource(R.string.kernel_setup_categories_next), kind = MeeshyNoteKind.Info)
    }
}

@Composable
internal fun KernelSetupCreating() {
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_creating),
        sentence = stringResource(R.string.kernel_setup_creating_sentence),
        visualShare = 0.3f,
        visualFloor = SHORT_VISUAL_FLOOR,
        visual = { KernelVaultVisual(it) },
    ) {
        MeeshyProgressRing(progress = null, label = null, tint = MeeshyProgressRingTint.Solid(MeeshyPalette.Indigo500), showsPercent = false)
    }
}

/** N2d — « Prêt », avec le geste qui range un premier média. */
@Composable
internal fun KernelSetupReady(ownCount: Int, onOpen: () -> Unit) {
    val count = KernelCategory.entries.size
    val folders = if (ownCount == 0) {
        stringResource(R.string.kernel_setup_ready_categoriesInherited, count)
    } else {
        stringResource(R.string.kernel_setup_ready_categories, count, ownCount)
    }
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_ready_title),
        sentence = stringResource(R.string.kernel_setup_ready_body),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_ready_open), onClick = onOpen),
        visualShare = 0.3f,
        visual = { KernelVaultVisual(it, icon = MeeshyIcons.Check) },
    ) {
        MeeshyGroupCard {
            MeeshyNoteList(
                items = listOf(stringResource(R.string.kernel_setup_ready_key), stringResource(R.string.kernel_setup_ready_code), folders)
                    .map { MeeshyNoteItem(MeeshyIcons.CheckCircleFilled, it) },
                kind = MeeshyNoteKind.Ok,
                modifier = Modifier.padding(MeeshySpacing.lg),
            )
        }
        MeeshyNote(
            text = stringResource(R.string.kernel_intro_adding_body, stringResource(R.string.kernel_keep_action)),
            lead = MeeshyNoteLead.Icon(MeeshyIcons.Lock),
        )
    }
}

/** La création a échoué : rien n'existe, les codes restent en mémoire le temps de réessayer. */
@Composable
internal fun KernelSetupInterrupted(onRetry: () -> Unit, onLater: () -> Unit) {
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_interrupted_stopped),
        sentence = stringResource(R.string.kernel_setup_interrupted_check),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_retry), onClick = onRetry),
        secondary = KernelSetupAction(stringResource(R.string.kernel_setup_resumeLater), onClick = onLater),
        visualFloor = SHORT_VISUAL_FLOOR,
        visual = {
            MeeshyMedallion(
                icon = MeeshyIcons.WifiProblem,
                kind = MeeshyMedallionKind.Warn,
                decor = MeeshyMedallionDecor.Dashed,
                size = MeeshyMedallionSize.S96,
            )
        },
    )
}

/**
 * Le Kernel existe, des codes de dossier manquent. Refermé, sa porte se rouvre ici et les codes se posent aussitôt ;
 * ouvert, on réessaie ; en pause, on garde le code du Kernel ou on attend.
 */
@Composable
internal fun KernelSetupOwnCodesPending(
    categories: Set<KernelCategory>,
    state: KernelVaultState,
    assistant: KernelSetupAssistant,
    onUnlock: suspend (String) -> KernelUnlockOutcome?,
) {
    val names = categories.sortedBy { it.ordinal }.map { categoryTitle(it) }
    val body = stringResource(R.string.kernel_setup_pending_body, ListFormatter.getInstance(LocalConfiguration.current.locales[0]).format(names))
    val keep = KernelSetupAction(stringResource(R.string.kernel_setup_pending_keep)) {
        assistant.update { it.abandonOwnCodes() }
        assistant.settle()
    }
    val phase = state.phase
    if (phase !is KernelPhase.Locked) {
        KernelSetupPage(
            heading = stringResource(R.string.kernel_setup_pending_title),
            sentence = body,
            primary = if (phase == KernelPhase.Open) {
                KernelSetupAction(stringResource(R.string.kernel_setup_retry), isPending = state.isWorking, onClick = assistant::applyPendingCodes)
            } else {
                null
            },
            secondary = keep,
            visualFloor = SHORT_VISUAL_FLOOR,
            visual = {
                MeeshyMedallion(
                    icon = MeeshyIcons.FolderOff,
                    kind = MeeshyMedallionKind.Warn,
                    decor = MeeshyMedallionDecor.Dashed,
                    size = MeeshyMedallionSize.S96,
                )
            },
        )
        return
    }
    Column(modifier = Modifier.fillMaxSize().padding(bottom = MeeshySpacing.md), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        MeeshyNote(
            text = body,
            form = MeeshyNoteForm.Banner,
            kind = MeeshyNoteKind.Warn,
            detail = stringResource(R.string.kernel_setup_pending_unlock),
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
        )
        Box(contentAlignment = Alignment.TopCenter, modifier = Modifier.weight(1f).fillMaxWidth()) {
            KernelUnlockGate(
                info = phase.info,
                statusReads = state.statusReads,
                isWorking = state.isWorking,
                createdWhileLeaving = state.createdWhileLeaving,
                creationUnconfirmed = state.creationUnconfirmed,
                onUnlock = { code -> onUnlock(code).also { if (it == KernelUnlockOutcome.Opened) assistant.applyPendingCodes() } },
                onCancel = keep.onClick,
                codeKind = state.status?.codeKind,
                door = state.door,
                onShown = assistant::codePadShown,
            )
        }
        MeeshyButton(
            title = keep.title,
            onClick = keep.onClick,
            kind = MeeshyButtonKind.Text,
            width = MeeshyButtonWidth.Fill,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
        )
    }
}
