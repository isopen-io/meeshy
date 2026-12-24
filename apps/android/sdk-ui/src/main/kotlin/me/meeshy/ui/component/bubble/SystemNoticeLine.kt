package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.ArrivalGreeting
import me.meeshy.ui.format.bubbleClockLabel
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La ligne d'un avis système : centrée, petite, secondaire, SANS bulle (iOS `BubbleSystemNoticeView`
 * et `BubbleJoinNoticeView`). L'heure du fil se grave en petit au-dessus ; le texte est celui que
 * [BubbleContentBuilder] a composé chez le lecteur (capture, arrivées) ou le repli du `content`.
 *
 * - un avis d'arrivée ([BubbleContent.joinNotice]) se rend par [JoinNoticeCard] (BubbleJoinNotice.kt) ;
 * - une trace ou un réglage commun ([BubbleContent.threadNotice]) se rend par [ThreadNoticeLine], même allure ;
 * - la ligne d'arrivées groupées ([BubbleContent.isArrivalsNotice]) rend sa phrase seule ; quand l'hôte pose
 *   [BubbleCallbacks.onSayHi], son invite « dis-leur salut » devient une cible à part ([ArrivalGreetingInvite]), la même
 *   que celle de l'avis individuel, qui écrit les `@mentions` des arrivants (#16338).
 */
@Composable
internal fun SystemNoticeLine(
    content: BubbleContent,
    callbacks: BubbleCallbacks,
    accentColor: Color,
    modifier: Modifier = Modifier,
) {
    val join = content.joinNotice
    if (join != null && join.primaryName.isNotEmpty()) {
        JoinNoticeCard(
            join = join,
            createdAtIso = content.createdAtIso,
            onOpenProfile = callbacks.onOpenJoinProfile,
            accentColor = accentColor,
            modifier = modifier,
            onSayHi = callbacks.onSayHi,
        )
        return
    }
    if (content.text.isBlank()) return
    val clock = remember(content.createdAtIso) { bubbleClockLabel(content.createdAtIso) }
    val threadNotice = content.threadNotice
    if (threadNotice != null) {
        ThreadNoticeLine(kind = threadNotice, text = content.text, clock = clock, modifier = modifier)
        return
    }
    val muted = MeeshyTheme.tokens.textMuted
    val sayHi = callbacks.onSayHi?.takeIf { content.isArrivalsNotice }
    val line = remember(content.text, content.isArrivalsNotice, sayHi != null) {
        if (content.isArrivalsNotice) {
            ArrivalGreeting.arrivalsLine(content.text, canGreet = sayHi != null)
        } else {
            ArrivalGreeting.ArrivalsLine(sentence = content.text, invite = null)
        }
    }
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
            modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = line.sentence },
        ) {
            if (clock != null) {
                Text(text = clock, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, color = muted.copy(alpha = muted.alpha * 0.7f))
            }
            Text(
                text = line.sentence,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                color = muted,
                textAlign = TextAlign.Center,
            )
        }
        val invite = line.invite
        if (sayHi != null && invite != null) ArrivalGreetingInvite(text = invite, accentColor = accentColor, onTap = sayHi)
    }
}
