package me.meeshy.ui.component

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.presence.ConversationPeekSubject
import me.meeshy.sdk.model.presence.PeekClock
import me.meeshy.sdk.model.presence.PeekEpisode
import me.meeshy.sdk.model.presence.PeekingJournal
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.avatar.conversationPeekSlot
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.kit.MeeshyPersonRowRecipe
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.format.IntegerText
import me.meeshy.ui.format.rememberReaderLocale
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.QuietAnimatedContent
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.NunitoFontFamily

/**
 * Le journal des épiages de la session, fourni à la racine de l'app. Absent (aperçus, tests) : aucun épiage connu.
 * En mémoire seulement ; rien ici ne l'écrit ni ne l'envoie.
 */
val LocalConversationPeekJournal = staticCompositionLocalOf<StateFlow<PeekingJournal>?> { null }

/** Repères de test de la feuille « qui épie ? ». */
const val PEEKERS_SHEET_TITLE_TEST_TAG: String = "conversation-peekers-title"
const val PEEKERS_SHEET_EPISODE_TEST_TAG: String = "conversation-peekers-episode"

/** Le bord de la feuille suit celui des rangées de personnes du kit. */
private val EDGE = MeeshyPersonRowRecipe.LEADING_MARGIN.dp
private val PEER_AVATAR = 52.dp
private val COUNT_SIZE = 52.sp
private const val ONGOING_FILL = 0.14f

/**
 * **« Qui épie ? »** (#26295), ouverte en touchant 👀. Un groupe : le nombre en grand, puis ceux qui épient maintenant.
 * Une conversation privée : si le pair épie encore, puis chacun de ses épiages vus depuis l'ouverture de l'app, le plus
 * récent d'abord. Les deux se mettent à jour pendant que la feuille est ouverte, et restent ouvertes quand il n'y a
 * plus personne.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationPeekersSheet(subject: ConversationPeekSubject, accent: Color, onDismiss: () -> Unit) {
    MeeshyModalSheet(onDismissRequest = onDismiss, containerColor = MeeshyTheme.tokens.backgroundPrimary) {
        val sheet = this
        ConversationPeekersSheetContent(subject, accent, onClose = { sheet.dismiss() })
    }
}

/** Le contenu seul, sans la feuille système : ce que les témoins montent. */
@Composable
internal fun ConversationPeekersSheetContent(subject: ConversationPeekSubject, accent: Color, onClose: () -> Unit) {
    val peekers = rememberConversationPeekers(subject.conversationId)
    val peer = subject.peerUserId
    Column(
        modifier = Modifier.fillMaxWidth().padding(bottom = MeeshySpacing.lg),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        if (peer == null) {
            GroupHeader(count = peekers.size, onClose = onClose)
            PeekerList(subject = subject, peekers = peekers, accent = accent, modifier = Modifier.weight(1f, fill = false))
        } else {
            PeerHeader(subject = subject, isPeeking = peer in peekers, accent = accent, onClose = onClose)
            EpisodeList(episodes = rememberPeekEpisodes(subject.conversationId, peer), accent = accent, modifier = Modifier.weight(1f, fill = false))
            Text(
                text = stringResource(R.string.conversation_peek_sheet_kept_here),
                color = MeeshyTheme.tokens.textSecondary,
                fontSize = MeeshyFontSize.subhead,
                modifier = Modifier.padding(horizontal = EDGE),
            )
        }
    }
}

/** Les épiages de [userId] dans [conversationId] ; n'émet qu'au changement de CETTE liste. */
@Composable
private fun rememberPeekEpisodes(conversationId: String, userId: String): List<PeekEpisode> {
    val journal = LocalConversationPeekJournal.current ?: return emptyList()
    fun PeekingJournal.own() = episodesIn(conversationId).filter { it.userId == userId }
    val flow = remember(journal, conversationId, userId) { journal.map { it.own() }.distinctUntilChanged() }
    val episodes by flow.collectAsStateWithLifecycle(initialValue = journal.value.own())
    return episodes
}

@Composable
private fun SheetHeader(onClose: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = EDGE),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
    ) {
        content()
        MeeshyGlassButton(icon = MeeshyIcons.Close, label = stringResource(R.string.common_close), onClick = onClose)
    }
}

@Composable
private fun SheetTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        color = MeeshyTheme.tokens.textPrimary,
        fontFamily = NunitoFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = MeeshyFontSize.title3,
        modifier = modifier,
    )
}

/** « 4 | personnes épient en ce moment » : deux textes pour l'œil, UNE phrase pour TalkBack, redite quand elle change. */
@Composable
private fun GroupHeader(count: Int, onClose: () -> Unit) {
    val nobody = stringResource(R.string.conversation_peek_sheet_nobody)
    val spoken = if (count == 0) nobody else pluralStringResource(R.plurals.conversation_peek_sheet_count, count, count)
    SheetHeader(onClose) {
        Row(
            modifier = Modifier
                .weight(1f)
                .testTag(PEEKERS_SHEET_TITLE_TEST_TAG)
                .clearAndSetSemantics {
                    contentDescription = spoken
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        ) {
            if (count > 0) PeekerCount(count)
            SheetTitle(if (count == 0) nobody else pluralStringResource(R.plurals.conversation_peek_sheet_count_rest, count))
        }
    }
}

@Composable
private fun PeekerCount(count: Int) {
    val reduce = LocalReduceMotion.current
    val locale = rememberReaderLocale()
    QuietAnimatedContent(
        targetState = count,
        transitionSpec = {
            meeshyContentTransform(
                reduce,
                (slideInVertically(MeeshyMotion.springDefault()) { it / 2 } + fadeIn(MeeshyMotion.springDefault())) togetherWith
                    (slideOutVertically(MeeshyMotion.springDefault()) { -it / 2 } + fadeOut(MeeshyMotion.springDefault())),
            )
        },
        label = "peeker-count",
    ) { shown ->
        Text(
            text = IntegerText.format(shown, locale),
            color = MeeshyTheme.tokens.textPrimary,
            fontFamily = NunitoFontFamily,
            fontWeight = FontWeight.ExtraBold,
            fontSize = COUNT_SIZE,
            lineHeight = COUNT_SIZE,
        )
    }
}

@Composable
private fun PeekerList(subject: ConversationPeekSubject, peekers: Set<String>, accent: Color, modifier: Modifier) {
    val reduce = LocalReduceMotion.current
    val unknown = stringResource(R.string.conversation_peek_sheet_unknown_member)
    LazyColumn(modifier.fillMaxWidth()) {
        items(peekers.toList(), key = { it }) { userId ->
            val member = subject.member(userId)
            val name = member?.name ?: unknown
            MeeshyPersonRow(
                title = name,
                modifier = if (reduce) Modifier else Modifier.animateItem(),
                showsDivider = false,
                avatar = {
                    MeeshyAvatar(
                        name = name,
                        size = 44.dp,
                        containerColor = accent,
                        imageUrl = member?.avatarUrl,
                        modifier = Modifier.clearAndSetSemantics { },
                    )
                },
            )
        }
    }
}

@Composable
private fun PeerHeader(subject: ConversationPeekSubject, isPeeking: Boolean, accent: Color, onClose: () -> Unit) {
    val title = stringResource(
        if (isPeeking) R.string.conversation_peek_sheet_peer_now else R.string.conversation_peek_sheet_peer_gone,
        subject.name,
    )
    SheetHeader(onClose) {
        MeeshyAvatar(
            name = subject.name,
            size = PEER_AVATAR,
            containerColor = accent,
            imageUrl = subject.avatarUrl,
            badges = conversationPeekSlot(isPeeking),
            modifier = Modifier.clearAndSetSemantics { },
        )
        SheetTitle(
            text = title,
            modifier = Modifier
                .weight(1f)
                .testTag(PEEKERS_SHEET_TITLE_TEST_TAG)
                .semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
        )
    }
}

@Composable
private fun EpisodeList(episodes: List<PeekEpisode>, accent: Color, modifier: Modifier) {
    val reduce = LocalReduceMotion.current
    LazyColumn(
        modifier = modifier.fillMaxWidth().padding(horizontal = EDGE),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        items(episodes, key = PeekEpisode::id) { episode ->
            EpisodeCard(episode, accent, if (reduce) Modifier else Modifier.animateItem())
        }
    }
}

/** Un épiage : quand il a commencé, quand il a arrêté. TalkBack lit la carte d'un trait. */
@Composable
private fun EpisodeCard(episode: PeekEpisode, accent: Color, modifier: Modifier) {
    val tokens = MeeshyTheme.tokens
    val locale = rememberReaderLocale()
    val now = remember(episode) { System.currentTimeMillis() }
    val fill = if (episode.isOngoing) accent.copy(alpha = ONGOING_FILL) else tokens.backgroundSecondary
    Row(
        modifier = modifier
            .fillMaxWidth()
            .testTag(PEEKERS_SHEET_EPISODE_TEST_TAG)
            .semantics(mergeDescendants = true) { }
            .background(fill, RoundedCornerShape(MeeshyRadius.lg))
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        EpisodeTime(
            label = stringResource(R.string.conversation_peek_sheet_started),
            value = PeekClock.label(episode.startedAtMillis, now, locale = locale),
            color = tokens.textPrimary,
        )
        EpisodeTime(
            label = stringResource(R.string.conversation_peek_sheet_stopped),
            value = episode.endedAtMillis?.let { PeekClock.label(it, now, locale = locale) }
                ?: stringResource(R.string.conversation_peek_sheet_ongoing),
            color = if (episode.isOngoing) accent else tokens.textPrimary,
        )
    }
}

@Composable
private fun RowScope.EpisodeTime(label: String, value: String, color: Color) {
    Column(Modifier.weight(1f)) {
        Text(label, color = MeeshyTheme.tokens.textSecondary, fontSize = MeeshyFontSize.subhead)
        Text(value, color = color, fontSize = MeeshyFontSize.headline, fontWeight = FontWeight.Bold)
    }
}
