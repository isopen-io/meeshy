package me.meeshy.app.kernel

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.screen.KernelCodeChecklist
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelCodeRejection
import me.meeshy.core.kernel.screen.KernelCodeRequirement
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelSetupAssistant
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.auth.MeeshyPasswordField
import me.meeshy.ui.component.auth.MeeshyPasswordRole
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** N1b — le code : le champ et ses quatre règles, ou le pavé de six chiffres. */
@Composable
internal fun KernelSetupCreateCode(flow: KernelSetupFlow, personalWords: List<String>, assistant: KernelSetupAssistant) {
    if (flow.kind == KernelCodeKind.DIGITS) {
        CreateDigits(personalWords, assistant)
        return
    }
    val checklist = flow.checklist(personalWords)
    val submit = { assistant.update { it.submitCode(personalWords) } }
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_code_title),
        sentence = stringResource(R.string.kernel_setup_code_sentence),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_continue), enabled = checklist.passes, onClick = submit),
        secondary = KernelSetupAction(stringResource(R.string.kernel_setup_switchToDigits)) { assistant.update { it.chooseKind(KernelCodeKind.DIGITS) } },
        visual = { KernelVaultVisual(it, isClosed = checklist.passes) },
    ) {
        CodeField(flow.draft, onChange = { text -> assistant.update { it.typed(text) } }, onDone = submit)
        MeeshyGroupCard {
            Column(modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.lg), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
                RuleRow(checklist.longEnough, stringResource(R.string.kernel_setup_rule_length))
                RuleRow(checklist.mixesLettersAndDigits, stringResource(R.string.kernel_setup_rule_mix))
                RuleRow(checklist.notASequence, stringResource(R.string.kernel_setup_rule_sequence))
                RuleRow(checklist.notPersonal, stringResource(R.string.kernel_setup_rule_personal))
                KernelStrengthMeter(checklist.strength, isOk = checklist.passes)
            }
        }
    }
}

@Composable
private fun CreateDigits(personalWords: List<String>, assistant: KernelSetupAssistant) {
    var broken by remember { mutableStateOf<KernelCodeRequirement?>(null) }
    var refusals by remember { mutableIntStateOf(0) }
    KernelPinPad(
        title = stringResource(R.string.kernel_setup_code_title),
        subtitle = stringResource(R.string.kernel_setup_code_digitsHint),
        warning = broken?.let { brokenRuleLine(it) },
        rejection = refusals,
        allowsAlphanumeric = false,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code ->
            broken = KernelCodeChecklist.evaluate(code, KernelCodeKind.DIGITS, personalWords).firstBrokenRule
            if (broken == null) assistant.update { it.typed(code).submitCode(personalWords) } else refusals += 1
        },
    )
}

@Composable
private fun brokenRuleLine(rule: KernelCodeRequirement): String = stringResource(
    when (rule) {
        KernelCodeRequirement.LENGTH -> R.string.kernel_setup_code_digitsHint
        KernelCodeRequirement.MIX -> R.string.kernel_setup_rule_mix
        KernelCodeRequirement.SEQUENCE -> R.string.kernel_setup_rule_sequence
        KernelCodeRequirement.PERSONAL -> R.string.kernel_setup_rule_personal
    },
)

/** N1c — la seconde frappe. Un code différent laisse ici, et le dit (#23918). */
@Composable
internal fun KernelSetupConfirmCode(flow: KernelSetupFlow, assistant: KernelSetupAssistant) {
    if (flow.kind == KernelCodeKind.DIGITS) ConfirmDigits(flow.mismatch, assistant) else ConfirmField(flow.mismatch, assistant)
}

@Composable
private fun ConfirmField(mismatch: Boolean, assistant: KernelSetupAssistant) {
    var entry by remember { mutableStateOf("") }
    val submit = {
        if (entry.isNotEmpty()) {
            val entered = entry
            entry = ""
            assistant.update { it.confirm(entered) }
        }
    }
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_confirm_title),
        sentence = stringResource(R.string.kernel_setup_confirm_hint),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_continue), enabled = entry.isNotEmpty(), onClick = submit),
        secondary = KernelSetupAction(stringResource(R.string.kernel_setup_restart)) { assistant.update { it.restart() } },
        visualShare = 0.26f,
        visual = { KernelVaultVisual(it, icon = MeeshyIcons.Key) },
    ) {
        CodeField(entry, onChange = { entry = it }, onDone = submit)
        if (mismatch) MeeshyNote(stringResource(R.string.kernel_setup_mismatch), kind = MeeshyNoteKind.Warn, announces = true)
    }
}

@Composable
private fun ConfirmDigits(mismatch: Boolean, assistant: KernelSetupAssistant) {
    var refusals by remember { mutableIntStateOf(0) }
    Column(modifier = Modifier.fillMaxSize().padding(bottom = MeeshySpacing.md)) {
        KernelPinPad(
            title = stringResource(R.string.kernel_setup_confirm_title),
            subtitle = stringResource(R.string.kernel_setup_confirm_hint),
            warning = if (mismatch) stringResource(R.string.kernel_setup_mismatch) else null,
            rejection = refusals,
            allowsAlphanumeric = false,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            onSubmit = { code ->
                assistant.update { it.confirm(code) }
                if (assistant.flow.value.mismatch) refusals += 1
            },
        )
        MeeshyButton(
            title = stringResource(R.string.kernel_setup_restart),
            onClick = { assistant.update { it.restart() } },
            kind = MeeshyButtonKind.Text,
            width = MeeshyButtonWidth.Fill,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
        )
    }
}

/** N2c — le code propre d'un dossier. Une confirmation ratée ramène ici : on le choisit de nouveau. */
@Composable
internal fun KernelSetupCategoryCode(category: KernelCategory, mismatch: Boolean, assistant: KernelSetupAssistant) {
    var refusal by remember { mutableStateOf<KernelCodeRejection?>(null) }
    var refusals by remember { mutableIntStateOf(if (mismatch) 1 else 0) }
    KernelPinPad(
        title = stringResource(R.string.kernel_setup_categoryCode, categoryTitle(category)),
        subtitle = stringResource(R.string.kernel_setup_categoryCode_hint),
        warning = refusal?.let { rejectionLine(it) } ?: if (mismatch) stringResource(R.string.kernel_setup_mismatch) else null,
        rejection = refusals,
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code ->
            refusal = assistant.flow.value.categoryRejection(code)
            if (refusal == null) assistant.update { it.submitCategoryCode(code) } else refusals += 1
        },
    )
}

@Composable
internal fun KernelSetupCategoryConfirm(category: KernelCategory, assistant: KernelSetupAssistant) {
    KernelPinPad(
        title = stringResource(R.string.kernel_setup_categoryConfirm, categoryTitle(category)),
        modifier = Modifier.fillMaxSize(),
        onSubmit = { code -> assistant.update { it.confirmCategoryCode(code) } },
    )
}

@Composable
private fun CodeField(value: String, onChange: (String) -> Unit, onDone: () -> Unit) {
    val shape = RoundedCornerShape(MeeshyRadius.lg)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(MeeshyTheme.tokens.surfaceFill, shape)
            .border(1.dp, MeeshyTheme.tokens.hairline, shape)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
    ) {
        MeeshyPasswordField(
            value = value,
            onValueChange = onChange,
            placeholder = stringResource(R.string.kernel_setup_code_placeholder),
            role = MeeshyPasswordRole.Secret,
            onImeAction = onDone,
        )
    }
}

@Composable
private fun RuleRow(isMet: Boolean, text: String) {
    val state = stringResource(if (isMet) R.string.kernel_setup_rule_met else R.string.kernel_setup_rule_unmet)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { stateDescription = state },
    ) {
        Icon(
            if (isMet) MeeshyIcons.CheckCircleFilled else MeeshyIcons.RadioUnchecked,
            contentDescription = null,
            tint = if (isMet) MeeshyTheme.tokens.success else MeeshyTheme.tokens.textMuted,
        )
        Text(text = text, fontSize = MeeshyFontSize.body, color = MeeshyTheme.tokens.textPrimary)
    }
}
