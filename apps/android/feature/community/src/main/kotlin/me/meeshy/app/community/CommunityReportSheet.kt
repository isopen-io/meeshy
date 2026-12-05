package me.meeshy.app.community

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import me.meeshy.feature.community.R
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.model.report.ReportReasonPresentation
import me.meeshy.sdk.model.report.ReportRequestBuilder
import me.meeshy.ui.component.report.ReportDetailsField
import me.meeshy.ui.component.report.ReportReasonList
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Feuille « Signaler la communauté » (#21976) : les motifs du signalement d'un compte, des détails
 * facultatifs, « Envoyer » teinté de l'accent de la communauté. L'envoi remonte motif + détails nettoyés ;
 * le dépôt, la session et l'accusé appartiennent au [CommunityDetailViewModel].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CommunityReportSheet(
    accent: Color,
    onSubmit: (ReportReason, String?) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MeeshyTheme.tokens.backgroundSecondary,
    ) {
        CommunityReportForm(accent = accent, onSubmit = onSubmit, onCancel = onDismiss)
    }
}

/** Le contenu de la feuille, sans la feuille : testable tel quel. */
@Composable
internal fun CommunityReportForm(
    accent: Color,
    onSubmit: (ReportReason, String?) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = MeeshyTheme.tokens
    val haptics = rememberMeeshyHaptics()
    var reason by rememberSaveable { mutableStateOf(ReportReason.ordered.first()) }
    var details by rememberSaveable { mutableStateOf("") }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = MeeshySpacing.lg)
            .padding(bottom = MeeshySpacing.xl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(R.string.community_common_cancel), color = tokens.textSecondary)
            }
            Text(
                text = stringResource(R.string.community_report_nav_title),
                modifier = Modifier.weight(1f).semantics { heading() },
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = tokens.textPrimary,
            )
            TextButton(
                onClick = { onSubmit(reason, ReportRequestBuilder.sanitizeDetails(details)) },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Text(stringResource(R.string.community_report_send), color = accent, fontWeight = FontWeight.SemiBold)
            }
        }
        Text(
            text = stringResource(R.string.community_report_title),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.SemiBold,
            color = tokens.textPrimary,
        )
        ReportReasonList(
            reasons = ReportReasonPresentation.forUser,
            selected = reason,
            onSelect = {
                haptics.light()
                reason = it
            },
            label = { stringResource(it.reason.communityLabelRes()) },
        )
        Text(
            text = stringResource(R.string.community_report_details_label),
            style = MaterialTheme.typography.labelMedium,
            color = tokens.textSecondary,
        )
        ReportDetailsField(
            value = details,
            onValueChange = { details = it },
            placeholder = stringResource(R.string.community_report_details_placeholder),
            accessibilityLabel = stringResource(R.string.community_report_details_label),
            limit = ReportRequestBuilder.MAX_DETAILS_LENGTH,
        )
    }
}

@StringRes
internal fun ReportReason.communityLabelRes(): Int = when (this) {
    ReportReason.SPAM -> R.string.community_report_reason_spam
    ReportReason.HARASSMENT -> R.string.community_report_reason_harassment
    ReportReason.INAPPROPRIATE -> R.string.community_report_reason_inappropriate
    ReportReason.IMPERSONATION -> R.string.community_report_reason_impersonation
    ReportReason.OTHER, ReportReason.VIOLENCE, ReportReason.HATE_SPEECH, ReportReason.FAKE_PROFILE ->
        R.string.community_report_reason_other
}
