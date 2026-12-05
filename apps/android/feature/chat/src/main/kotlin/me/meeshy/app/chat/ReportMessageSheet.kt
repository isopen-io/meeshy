package me.meeshy.app.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.delay
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.ConfirmationSettle
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.model.report.ReportRequestBuilder
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Report-a-message bottom sheet — port of the iOS `ReportMessageSheet`, driven entirely by the pure
 * [ReportMessageForm] state machine in [ChatViewModel]. A radio list of [ReportReason]s (the wider
 * message set), an optional details field with a live counter, and a submit button. On success the
 * sheet confirms on the submit button itself, then dismisses; every decision (details cap, submit-guard, error
 * handling) lives in the tested ViewModel + form, so this is coverage-exempt Compose glue.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReportMessageSheet(
    form: ReportMessageForm,
    accentColor: Color,
    onSelectReason: (ReportReason) -> Unit,
    onDetailsChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onConfirmSubmit: () -> Unit,
    onCancelConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val reduce = LocalReduceMotion.current
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(form.isSubmitted) {
        if (form.isSubmitted) {
            haptics.success()
            delay(ConfirmationSettle.dismissDelayMillis(reduce))
            onDismiss()
        }
    }

    if (form.isConfirming) {
        AlertDialog(
            onDismissRequest = onCancelConfirm,
            title = { Text(stringResource(R.string.message_detail_report_confirm_title)) },
            text = { Text(stringResource(R.string.message_detail_report_confirm_message)) },
            confirmButton = {
                TextButton(onClick = onConfirmSubmit) {
                    Text(stringResource(R.string.common_send), color = MeeshyPalette.Error)
                }
            },
            dismissButton = {
                TextButton(onClick = onCancelConfirm) { Text(stringResource(R.string.common_cancel)) }
            },
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            Text(
                stringResource(R.string.report_message_title),
                style = MaterialTheme.typography.titleSmall,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.padding(vertical = MeeshySpacing.sm),
            )

            form.reasons.forEach { reason ->
                ReasonRow(
                    label = reasonLabel(reason),
                    selected = reason == form.selectedReason,
                    accentColor = accentColor,
                    onClick = { onSelectReason(reason) },
                )
            }

            AnimatedVisibility(
                visible = form.showsDetails,
                enter = meeshyEnter(reduce, expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springFast())),
                exit = meeshyExit(reduce, shrinkVertically(MeeshyMotion.springFast()) + fadeOut(MeeshyMotion.springFast())),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                    Text(
                        stringResource(R.string.report_message_details_header),
                        style = MaterialTheme.typography.labelMedium,
                        color = MeeshyTheme.tokens.textSecondary,
                        modifier = Modifier.padding(top = MeeshySpacing.sm),
                    )

                    OutlinedTextField(
                        value = form.details,
                        onValueChange = onDetailsChange,
                        modifier = Modifier.fillMaxWidth(),
                        minLines = DETAILS_MIN_LINES,
                        maxLines = DETAILS_MAX_LINES,
                        placeholder = { Text(stringResource(R.string.report_message_details_placeholder)) },
                        supportingText = {
                            Text(
                                "${form.detailsCount}/${ReportRequestBuilder.MAX_DETAILS_LENGTH}",
                                modifier = Modifier.fillMaxWidth(),
                                textAlign = TextAlign.End,
                            )
                        },
                    )
                }
            }

            if (form.hasError) {
                Text(
                    stringResource(R.string.report_message_error),
                    color = MeeshyPalette.Error,
                    modifier = Modifier.fillMaxWidth(),
                    textAlign = TextAlign.Center,
                )
            }

            ReportSubmitButton(form = form, reduce = reduce, onSubmit = onSubmit)
        }
    }
}

@Composable
private fun ReportSubmitButton(form: ReportMessageForm, reduce: Boolean, onSubmit: () -> Unit) {
    AnimatedContent(
        targetState = form.isSubmitted,
        transitionSpec = { meeshyContentTransform(reduce, meeshyPopIn(reduce) togetherWith meeshyPopOut(reduce)) },
        modifier = Modifier.fillMaxWidth(),
        label = "reportSubmit",
    ) { sent ->
        if (sent) {
            MeeshyButton(
                title = stringResource(R.string.report_message_sent),
                onClick = {},
                icon = MeeshyIcons.CheckCircleFilled,
                kind = MeeshyButtonKind.Danger,
                width = MeeshyButtonWidth.Fill,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        } else {
            MeeshyButton(
                title = stringResource(R.string.report_message_submit),
                onClick = { if (ConfirmationSettle.acceptsTap(form.isSubmitted)) onSubmit() },
                kind = MeeshyButtonKind.Danger,
                width = MeeshyButtonWidth.Fill,
                isPending = form.isSubmitting,
                enabled = form.canSubmit || form.isSubmitting,
            )
        }
    }
}

@Composable
private fun ReasonRow(
    label: String,
    selected: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        val reduce = LocalReduceMotion.current
        val tint by animateColorAsState(
            targetValue = if (selected) accentColor else MeeshyTheme.tokens.textSecondary,
            animationSpec = meeshySpec(reduce, MeeshyMotion.springFast()),
            label = "reasonTint",
        )
        AnimatedContent(
            targetState = selected,
            transitionSpec = { meeshyContentTransform(reduce, meeshyPopIn(reduce) togetherWith meeshyPopOut(reduce)) },
            label = "reasonRadio",
        ) { on ->
            Icon(
                imageVector = if (on) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
                contentDescription = null,
                tint = tint,
            )
        }
        Text(label, color = MeeshyTheme.tokens.textPrimary)
    }
}

@Composable
private fun reasonLabel(reason: ReportReason): String = stringResource(
    when (reason) {
        ReportReason.SPAM -> R.string.report_reason_spam
        ReportReason.INAPPROPRIATE -> R.string.report_reason_inappropriate
        ReportReason.HARASSMENT -> R.string.report_reason_harassment
        ReportReason.VIOLENCE -> R.string.report_reason_violence
        ReportReason.HATE_SPEECH -> R.string.report_reason_hate_speech
        ReportReason.IMPERSONATION -> R.string.report_reason_impersonation
        ReportReason.OTHER, ReportReason.FAKE_PROFILE -> R.string.report_reason_other
    },
)

private const val DETAILS_MIN_LINES = 3
private const val DETAILS_MAX_LINES = 6
