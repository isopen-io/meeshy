package me.meeshy.app.conversations

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import me.meeshy.app.conversations.links.LinkCopyGlyph
import me.meeshy.app.conversations.links.rememberLinkCopied
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.component.MeeshyPrimaryButton
import me.meeshy.ui.component.chrome.MeeshyCard
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Success sheet surfaced once the link is created: shows the shareable join URL and
 * offers Copy / Share, then Done returns the caller to the previous screen. Replaces
 * the earlier bare pop so the owner never loses the freshly minted link.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CreatedShareLinkSheet(joinUrl: String, onDone: () -> Unit, onCustomize: (() -> Unit)? = null) {
    val context = LocalContext.current
    val haptics = rememberMeeshyHaptics()
    var copied by rememberLinkCopied()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDone,
        sheetState = sheetState,
        containerColor = MeeshyTheme.tokens.backgroundSecondary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.xl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Text(
                text = stringResource(R.string.share_link_created_title),
                style = MaterialTheme.typography.titleLarge,
                color = MeeshyTheme.tokens.textPrimary,
                fontWeight = FontWeight.SemiBold,
            )
            MeeshyCard {
                Text(
                    text = joinUrl,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MeeshyPalette.Indigo400,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                MeeshyButton(
                    title = stringResource(if (copied) R.string.shareLink_a11y_copied else R.string.share_link_created_copy),
                    onClick = {
                        copyToClipboard(context, joinUrl)
                        haptics.success()
                        copied = true
                    },
                    kind = MeeshyButtonKind.Outline,
                    width = MeeshyButtonWidth.Fill,
                    modifier = Modifier.weight(1f),
                    glyph = { LinkCopyGlyph(copied = copied, tint = MeeshyTheme.tokens.textPrimary) },
                )
                MeeshyButton(
                    title = stringResource(R.string.share_link_created_share),
                    onClick = { shareLink(context, joinUrl) },
                    icon = Icons.Filled.Share,
                    kind = MeeshyButtonKind.Outline,
                    width = MeeshyButtonWidth.Fill,
                    modifier = Modifier.weight(1f),
                )
            }
            onCustomize?.let {
                TextButton(onClick = it, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.invite_customize))
                }
            }
            MeeshyPrimaryButton(
                text = stringResource(R.string.share_link_created_done),
                onClick = onDone,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

private fun copyToClipboard(context: Context, text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    clipboard?.setPrimaryClip(ClipData.newPlainText("meeshy-share-link", text))
}

private fun shareLink(context: Context, joinUrl: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, context.getString(R.string.share_link_created_share_subject))
        putExtra(Intent.EXTRA_TEXT, joinUrl)
    }
    context.startActivity(Intent.createChooser(send, null))
}
