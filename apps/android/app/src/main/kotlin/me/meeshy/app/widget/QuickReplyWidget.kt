package me.meeshy.app.widget

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import java.util.Locale
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity as actionStartActivityIntent
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import dagger.hilt.android.EntryPointAccessors
import me.meeshy.app.MainActivity
import me.meeshy.app.R
import me.meeshy.app.widget.kit.WidgetTheme
import me.meeshy.app.widget.kit.widgetSurface
import me.meeshy.app.widget.kit.WidgetReaderPrismStore
import me.meeshy.app.widget.kit.widgetEphemeralLabel
import me.meeshy.app.widget.kit.widgetPreviewLabels

/**
 * Home-screen widget — parity target: iOS `MeeshyWidgets.QuickReplyWidget`
 * (`.systemMedium`/`.systemLarge`, here a single resizable face). Fourth
 * sub-tranche of `feature-parity.md`'s "Home-screen widgets" item. Features the
 * SAME conversation iOS's own `QuickReplyWidgetView` would (first unread, else
 * first, over the same pinned-first-then-recency ordering the sibling widgets
 * already apply) with 4 canned-reply chips (👍/OK/Thanks!/Call me — the exact
 * set iOS ships).
 *
 * **Genuinely functional, unlike its iOS counterpart**: iOS's own quick-reply
 * buttons deep-link to `meeshy://quickreply/{id}?text=...`, a host
 * `DeepLinkRouter.swift` never handles — dead in production (confirmed by
 * reading the full router before this slice; see `NOTES.md`/`PROGRESS.md` for
 * the `dynamic-launcher-shortcuts` slice that found it). Android's chips
 * deep-link via the real, newly-wired `meeshy://conversation/{id}?draft={text}`
 * (`chat-composer-prefill-draft` slice) — tapping one opens the conversation with
 * the reply text already typed in the composer, ready to confirm. Deliberately
 * PREFILLS rather than auto-sends: a blind background send from a cold widget
 * process has no confirmation step, prefilling matches the "opens the app with
 * the reply ready" posture instead.
 */
internal class QuickReplyWidget : GlanceAppWidget() {

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val entryPoint = EntryPointAccessors.fromApplication(context, WidgetEntryPoint::class.java)
        val conversations = entryPoint.conversationRepository().recentCachedConversations()
        val currentUserId = entryPoint.tokenStore().userId
        val labels = widgetPreviewLabels(context)
        val prism = WidgetReaderPrismStore(context).load()
        val chips = quickReplyChips(context, QuickReplyDrafts.draftLanguage(prism.account))
        val presentation = QuickReplyWidgetPresentation.from(
            conversations = conversations,
            currentUserId = currentUserId,
            previewLabels = labels,
            preferredLanguages = prism::of,
            ephemeralLabel = widgetEphemeralLabel(context),
        )

        provideContent {
            QuickReplyWidgetContent(presentation, chips)
        }
    }
}

@Composable
private fun QuickReplyWidgetContent(presentation: QuickReplyWidgetPresentation?, chips: List<QuickReplyChip>) {
    val context = LocalContext.current
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .widgetSurface()
            .padding(12.dp),
    ) {
        Text(
            text = context.getString(R.string.widget_quick_reply_title),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold, color = WidgetTheme.title),
        )
        if (presentation == null) {
            Column(
                modifier = GlanceModifier
                    .fillMaxSize()
                    .clickable(actionStartActivity<MainActivity>()),
                horizontalAlignment = Alignment.Horizontal.CenterHorizontally,
                verticalAlignment = Alignment.Vertical.CenterVertically,
            ) {
                Text(
                    text = context.getString(R.string.widget_quick_reply_empty),
                    style = TextStyle(fontSize = 12.sp, color = WidgetTheme.textSecondary),
                )
            }
        } else {
            Text(
                text = presentation.title,
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium, color = WidgetTheme.textPrimary),
                maxLines = 1,
                modifier = GlanceModifier.padding(top = 8.dp),
            )
            Text(
                text = presentation.preview,
                style = TextStyle(fontSize = 11.sp, color = WidgetTheme.textSecondary),
                maxLines = 2,
            )
            Row(modifier = GlanceModifier.fillMaxWidth().padding(top = 8.dp)) {
                chips.forEach { chip ->
                    QuickReplyChipView(chip = chip, conversationId = presentation.conversationId)
                }
            }
        }
    }
}

@Composable
private fun QuickReplyChipView(chip: QuickReplyChip, conversationId: String) {
    val context = LocalContext.current
    Box(
        modifier = GlanceModifier
            .padding(end = 6.dp)
            .background(WidgetTheme.chipBackground)
            .clickable(actionStartActivityIntent(quickReplyIntent(context, conversationId, chip.draft)))
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Text(text = chip.label, style = TextStyle(fontSize = 12.sp, color = WidgetTheme.chipText))
    }
}

/**
 * Libellés selon la locale de l'appareil (chrome), brouillons selon la langue du compte (contenu
 * signé par l'utilisateur) : un compte francophone sur un téléphone anglais lit « Thanks! » et
 * dépose « Merci ! ». Même source de chaînes, deux locales.
 */
private fun quickReplyChips(context: Context, draftLanguage: String?): List<QuickReplyChip> {
    val labels = quickReplyTexts(context)
    val drafts = draftLanguage?.let { tag ->
        val configuration = Configuration(context.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) }
        quickReplyTexts(context.createConfigurationContext(configuration))
    }
    return QuickReplyDrafts.chips(labels, drafts)
}

private fun quickReplyTexts(context: Context): QuickReplyTexts =
    QuickReplyTexts(
        thumbsUp = "👍",
        ok = context.getString(R.string.widget_quick_reply_ok),
        thanks = context.getString(R.string.widget_quick_reply_thanks),
        callMe = context.getString(R.string.widget_quick_reply_call_me),
    )

private fun quickReplyIntent(context: Context, conversationId: String, text: String): Intent =
    Intent(
        Intent.ACTION_VIEW,
        Uri.parse(QuickReplyDeepLink.uri(conversationId, text)),
        context,
        MainActivity::class.java,
    )

/** Registers [QuickReplyWidget] with the OS (AndroidManifest `<receiver>`). */
internal class QuickReplyWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = QuickReplyWidget()
}
