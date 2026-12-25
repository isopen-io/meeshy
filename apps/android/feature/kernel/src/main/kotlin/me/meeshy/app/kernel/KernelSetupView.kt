package me.meeshy.app.kernel

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.core.kernel.screen.KernelCodeRejection
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.vault.KernelSetupAssistant
import me.meeshy.core.kernel.vault.KernelVaultState
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonActivation
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyMeter
import me.meeshy.ui.component.kit.MeeshyMeterForm
import me.meeshy.ui.component.kit.MeeshyMeterSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'assistant de création du Kernel (N0 → N2d), miroir de `KernelSetupView` d'iOS : la présentation, puis cinq étapes
 * numérotées, une décision par écran, et « Prêt ». L'état et la création vivent dans [assistant], tenu par le ViewModel
 * (#23918) : cette vue peut partir et revenir sans rien perdre. Le ✕ est à l'hôte, qui a déjà sa barre de titre.
 */
@Composable
internal fun KernelSetup(assistant: KernelSetupAssistant, state: KernelVaultState, actions: KernelFlowActions) {
    val flow by assistant.flow.collectAsStateWithLifecycle()
    val reduce = LocalReduceMotion.current
    LaunchedEffect(flow.step) { assistant.startCreation(actions.create) }
    val previousPage = flow.introPage.previous.takeIf { flow.step == KernelSetupStep.Welcome }
    BackHandler(enabled = flow.canGoBack || previousPage != null) {
        assistant.update { current -> previousPage?.let(current::showIntroPage) ?: current.back() }
    }
    Column(modifier = Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        SetupHeader(flow, assistant)
        flow.stepNumber?.let { SetupProgress(it) }
        AnimatedContent(
            targetState = flow.step,
            transitionSpec = { kernelPageTransform(reduce, deeper = depth(targetState) >= depth(initialState)) },
            modifier = Modifier.weight(1f),
            label = "kernel-setup",
        ) { step -> SetupScreen(step, flow, assistant, state, actions) }
    }
}

/** L'ordre des écrans : il dit seulement de quel côté la page suivante arrive. */
private fun depth(step: KernelSetupStep): Int = when (step) {
    KernelSetupStep.Welcome -> 0
    KernelSetupStep.CodeKind -> 1
    KernelSetupStep.CreateCode -> 2
    KernelSetupStep.ConfirmCode -> 3
    KernelSetupStep.Consent -> 4
    KernelSetupStep.Categories -> 5
    is KernelSetupStep.CategoryCode -> 6 + 2 * step.category.ordinal
    is KernelSetupStep.CategoryConfirm -> 7 + 2 * step.category.ordinal
    KernelSetupStep.Interrupted, KernelSetupStep.Creating -> 20
    KernelSetupStep.OwnCodesPending -> 21
    KernelSetupStep.Ready -> 22
}

@Composable
private fun SetupScreen(step: KernelSetupStep, flow: KernelSetupFlow, assistant: KernelSetupAssistant, state: KernelVaultState, actions: KernelFlowActions) {
    val owner = kernelSetupOwner()
    when (step) {
        KernelSetupStep.Welcome -> KernelIntroView(
            page = flow.introPage,
            alertsByMail = owner.alertAddress != null,
            onSelect = { page -> assistant.update { it.showIntroPage(page) } },
            onContinue = { assistant.update { it.continueIntro() } },
        )
        KernelSetupStep.CodeKind -> KernelSetupKindChoice(
            kind = flow.kind,
            onChoose = { kind -> assistant.update { it.chooseKind(kind) } },
            onContinue = { assistant.update { it.continueFromKind() } },
        )
        KernelSetupStep.CreateCode -> KernelSetupCreateCode(flow, owner.personalWords, assistant)
        KernelSetupStep.ConfirmCode -> KernelSetupConfirmCode(flow, assistant)
        KernelSetupStep.Consent -> KernelSetupConsent(
            accepted = flow.acceptedNoRecovery,
            alertAddress = owner.alertAddress,
            onAccept = { accepted -> assistant.update { it.accept(accepted) } },
            onContinue = { assistant.update { it.acceptConsent() } },
        )
        KernelSetupStep.Categories -> KernelSetupCategories(flow.ownCode, assistant)
        is KernelSetupStep.CategoryCode -> KernelSetupCategoryCode(step.category, flow.mismatch, assistant)
        is KernelSetupStep.CategoryConfirm -> KernelSetupCategoryConfirm(step.category, assistant)
        KernelSetupStep.Creating -> KernelSetupCreating()
        KernelSetupStep.Ready -> KernelSetupReady(flow.appliedOwn, onOpen = assistant::finish)
        KernelSetupStep.Interrupted -> KernelSetupInterrupted(
            onRetry = { assistant.update { it.retry() } },
            onLater = {
                assistant.finish()
                actions.leave()
            },
        )
        KernelSetupStep.OwnCodesPending -> KernelSetupOwnCodesPending(flow.categoryCodes.keys, state, assistant, actions.unlock)
    }
}

/** Retour, titre, et un (i) dont l'explication se déplie dessous ; sur la présentation, « Passer » à la place du (i). */
@Composable
private fun SetupHeader(flow: KernelSetupFlow, assistant: KernelSetupAssistant) {
    var explaining by remember(flow.step) { mutableStateOf(false) }
    val reduce = LocalReduceMotion.current
    val explanation = explanationOf(flow.step)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = Modifier.fillMaxWidth().heightIn(min = HEADER_SIDE).padding(horizontal = MeeshySpacing.lg),
    ) {
        Box(modifier = Modifier.widthIn(min = HEADER_SIDE)) {
            if (flow.canGoBack) {
                MeeshyGlassButton(
                    icon = MeeshyIcons.ChevronBackward,
                    label = stringResource(R.string.kernel_setup_back),
                    onClick = { assistant.update { it.back() } },
                    size = MeeshyGlassButtonSize.S36,
                    tone = MeeshyGlassTone.Theme,
                )
            }
        }
        SetupTitle(isShown = flow.stepNumber != null, modifier = Modifier.weight(1f))
        if (explanation != null) {
            MeeshyGlassButton(
                icon = if (explaining) MeeshyIcons.InfoFilled else MeeshyIcons.Info,
                label = stringResource(R.string.kernel_setup_info),
                onClick = { explaining = !explaining },
                size = MeeshyGlassButtonSize.S36,
                activation = MeeshyGlassButtonActivation.Expanded(explaining),
                tone = MeeshyGlassTone.Theme,
            )
        } else if (flow.introPage.next != null) {
            MeeshyButton(
                title = stringResource(R.string.kernel_intro_skip),
                onClick = { assistant.update { it.start() } },
                kind = MeeshyButtonKind.Text,
                size = MeeshyButtonSize.S36,
            )
        }
    }
    AnimatedVisibility(
        visible = explaining,
        enter = expandVertically(meeshySpec(reduce, MeeshyMotion.springDefault())) + fadeIn(meeshySpec(reduce, MeeshyMotion.springDefault())),
        exit = shrinkVertically(meeshySpec(reduce, MeeshyMotion.springDefault())) + fadeOut(meeshySpec(reduce, MeeshyMotion.springDefault())),
    ) {
        Text(
            text = explanation.orEmpty(),
            fontSize = MeeshyFontSize.subhead,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.sm),
        )
    }
}

private val HEADER_SIDE = 48.dp

/** Hors des étapes numérotées, la barre de l'hôte dit déjà où l'on est. */
@Composable
private fun SetupTitle(isShown: Boolean, modifier: Modifier) {
    Box(contentAlignment = Alignment.Center, modifier = modifier) {
        if (isShown) {
            Text(
                text = stringResource(R.string.kernel_setup_title),
                fontSize = MeeshyFontSize.headline,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { heading() },
            )
        }
    }
}

/** Nulle sur la présentation : ses pages SONT l'explication. */
@Composable
private fun explanationOf(step: KernelSetupStep): String? = when (step) {
    KernelSetupStep.Welcome -> null
    KernelSetupStep.CodeKind -> R.string.kernel_setup_info_kind
    KernelSetupStep.CreateCode, is KernelSetupStep.CategoryCode -> R.string.kernel_setup_info_code
    KernelSetupStep.ConfirmCode, is KernelSetupStep.CategoryConfirm -> R.string.kernel_setup_info_confirm
    KernelSetupStep.Consent -> R.string.kernel_setup_info_consent
    KernelSetupStep.Categories -> R.string.kernel_setup_info_categories
    KernelSetupStep.Creating, KernelSetupStep.Ready -> R.string.kernel_setup_info_ready
    KernelSetupStep.OwnCodesPending -> R.string.kernel_setup_info_pending
    KernelSetupStep.Interrupted -> R.string.kernel_setup_info_interrupted
}?.let { stringResource(it) }

/** La barre « Étape n sur 5 ». */
@Composable
private fun SetupProgress(step: Int) {
    val line = stringResource(R.string.kernel_setup_step, step, KernelSetupFlow.TOTAL_STEPS)
    MeeshyMeter(
        value = step.toDouble(),
        total = KernelSetupFlow.TOTAL_STEPS.toDouble(),
        label = stringResource(R.string.kernel_setup_title),
        form = MeeshyMeterForm.Stepped(KernelSetupFlow.TOTAL_STEPS),
        size = MeeshyMeterSize.S5,
        spokenValue = line,
        startCaption = line,
        modifier = Modifier.padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
    )
}

@Composable
internal fun rejectionLine(reason: KernelCodeRejection): String = stringResource(
    when (reason) {
        KernelCodeRejection.TOO_SHORT -> R.string.kernel_code_tooShort
        KernelCodeRejection.REPEATED -> R.string.kernel_code_repeated
        KernelCodeRejection.SEQUENCE -> R.string.kernel_code_sequence
        KernelCodeRejection.DATE -> R.string.kernel_code_date
        KernelCodeRejection.MISMATCH -> R.string.kernel_setup_mismatch
    },
)
