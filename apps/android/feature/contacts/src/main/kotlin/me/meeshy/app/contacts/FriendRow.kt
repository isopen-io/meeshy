package me.meeshy.app.contacts

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.PresenceLastSeen
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.avatar.AvatarCircleBadge
import me.meeshy.sdk.model.friend.FriendRowDetailPart
import me.meeshy.sdk.model.friend.FriendRowLaw
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.avatar.FriendAvatar
import me.meeshy.ui.component.avatar.FriendAvatarNameGap
import me.meeshy.ui.component.avatar.LocalSocialChrome
import me.meeshy.ui.component.avatar.avatarCircleSpoken
import me.meeshy.ui.component.avatar.listeningOrbitText
import me.meeshy.ui.component.avatar.listeningSpoken
import me.meeshy.ui.component.avatar.rememberListening
import me.meeshy.ui.component.battery.batteryDescription
import me.meeshy.ui.component.battery.rememberBattery
import me.meeshy.ui.component.blooddistance.BloodDistanceWords
import me.meeshy.ui.component.blooddistance.bloodDistanceWords
import me.meeshy.ui.component.blooddistance.rememberBloodDistance
import me.meeshy.ui.component.chrome.FriendFlamePill
import me.meeshy.ui.component.chrome.friendFlameSpoken
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor
import me.meeshy.ui.R as UiR

/** Étiquettes de test de la ligne d'ami : sa partie touchable (qui porte la phrase TalkBack) et sa ligne de détail. */
internal const val FriendRowTestTag: String = "friend-row"
internal const val FriendRowDetailTestTag: String = "friend-row-detail"

/**
 * LA LIGNE D'UN AMI (vue Amis v2, #22466) — la ligne ouvre le profil, l'humeur ouvre le statut, un appui long ouvre
 * l'aperçu de l'ami (B1–B2) avec une haptique quand [onPreview] est là — « Renommer » (#21419) vit dans son menu ;
 * [trailing] porte les deux boutons à glyphe (A8), un chevron sinon.
 *
 * - A1–A3 : l'avatar complet ([FriendAvatar]) — contour équipé, humeur en haut à droite, présence en bas à droite,
 *   pastille de cercle en bas à gauche, capsule de batterie pendant un épisode, orbite d'écoute autour.
 * - A4 : la flamme ambre de notre conversation directe à côté du nom, tant qu'une série court.
 * - A5 : le @pseudo. A6 : (épingle) distance d'un Sang qui la partage · (horloge) « il y a … » hors ligne. Le cercle
 *   ne s'y écrit pas : la pastille de l'avatar le porte (#24050).
 * - A7 : plus de texte « En ligne » ; A9 : la phrase TalkBack dit nom, cercle, présence, flamme, distance, batterie,
 *   écoute — seulement ce qui est montré ([FriendRowLaw.speech]).
 *
 * Le niveau et la série viennent des signaux de la liste ([LocalFriendRowSignals]), la présence, la batterie, la
 * distance et l'écoute de leurs magasins, chacun lu au plus bas : aucune requête par ligne. Sans [moodEmoji] fourni,
 * l'humeur vient de l'environnement social de l'app, comme pour tout avatar.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun FriendRow(
    friend: FriendRequestUser,
    moodEmoji: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMoodClick: (() -> Unit)? = null,
    nowMillis: Long = System.currentTimeMillis(),
    onPreview: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val previewLabel = stringResource(R.string.contacts_preview_a11y)
    val haptics = rememberMeeshyHaptics()
    val name = friend.shownName
    val signals = LocalFriendRowSignals.current
    val social = LocalSocialChrome.current
    val level = signals.levelOf(friend.id)
    val flameDays = signals.flameDays(friend.id)
    val presence = rememberPresence(friend.id, friend.servedPresence())
    val battery = rememberBattery(friend.id)
    val listening = rememberListening(friend.id)
    val distance = rememberBloodDistance(friend.id)?.let { bloodDistanceWords(it, name) }
    val detail = FriendRowLaw.detail(level, distance != null, presence, friend.lastActiveAt, nowMillis)
    val since = detail.firstNotNullOfOrNull { (it as? FriendRowDetailPart.LastSeen)?.since }
    val lastSeen = since?.let { lastSeenText(it) }
    val seenAge = since?.let { lastSeenAge(it) }
    val badgeLevel = AvatarCircleBadge.shownLevel(level)
    val speech = FriendRowLaw.speech(
        name = name,
        circle = badgeLevel?.let { avatarCircleSpoken(it) },
        presence = presenceSpoken(presence),
        lastSeen = lastSeen,
        flame = flameDays?.let { friendFlameSpoken(it) },
        distance = distance?.takeIf { FriendRowDetailPart.Distance in detail }?.spoken,
        battery = battery?.let { batteryDescription(it, name) },
        listening = listening?.let { listeningSpoken(it) },
    )
    val decorRing = remember(friend.profileDecor) { ServedProfileDecor.of(friend.profileDecor).avatarRing }
    Box(modifier = modifier.fillMaxWidth()) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = MIN_ROW_HEIGHT.dp)
                    .combinedClickable(
                        enabled = friend.id.isNotBlank(),
                        role = Role.Button,
                        onLongClickLabel = previewLabel.takeIf { onPreview != null },
                        onLongClick = onPreview?.let { preview ->
                            {
                                haptics.medium()
                                preview()
                            }
                        },
                        onClick = onClick,
                    )
                    .semantics(mergeDescendants = true) { contentDescription = speech }
                    .testTag(FriendRowTestTag)
                    .padding(start = 16.dp, end = if (trailing == null) 16.dp else 4.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FriendAvatar(
                    name = name,
                    imageUrl = friend.avatar,
                    containerColor = hexColor(DynamicColorGenerator.colorForName(friend.id.ifBlank { name })),
                    presence = presence,
                    level = level,
                    decorRing = decorRing,
                    moodEmoji = moodEmoji ?: social.moodFor(friend.id),
                    onMoodTap = onMoodClick ?: social.moodTapFor(friend.id),
                    battery = battery,
                    listening = listening?.let { listeningOrbitText(it) },
                )
                Spacer(Modifier.width(FriendAvatarNameGap))
                Column(modifier = Modifier.weight(1f)) {
                    FriendNameLine(name = name, flameDays = flameDays)
                    friend.username.takeIf { it.isNotBlank() }?.let {
                        Text(
                            text = "@$it",
                            style = MaterialTheme.typography.bodySmall,
                            color = MeeshyTheme.tokens.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    FriendDetailLine(detail = detail, distance = distance, seenAge = seenAge)
                }
                if (trailing == null) {
                    Icon(imageVector = MeeshyIcons.ChevronForward, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary)
                }
            }
            trailing?.invoke()
        }
    }
}

/** Le nom, et la flamme ambre à sa suite tant qu'une série court (A4) ; le nom cède sa place, jamais la flamme. */
@Composable
private fun FriendNameLine(name: String, flameDays: Int?) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = name,
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        flameDays?.let { FriendFlamePill(days = it) }
    }
}

/**
 * La ligne de détail (A6) : « [épingle] 3,2 km · [horloge] il y a 2 h », seulement ce qui est servi ; rien sinon. Chaque
 * signe dit ce que le mot disait (« à », « Vu ») ; la phrase TalkBack de la ligne garde les mots entiers. Les glyphes
 * suivent la taille du texte et restent sur une seule ligne avec lui.
 */
@Composable
private fun FriendDetailLine(detail: List<FriendRowDetailPart>, distance: BloodDistanceWords?, seenAge: String?) {
    if (detail.isEmpty()) return
    val tint = MeeshyTheme.tokens.textMuted
    val glyphs = HashMap<String, ImageVector>()
    val text = buildAnnotatedString {
        detail.forEach { part ->
            val (id, icon, words) = when (part) {
                FriendRowDetailPart.Distance -> distance?.figure?.let { Triple(GLYPH_DISTANCE, MeeshyIcons.LocationFilled, it) }
                is FriendRowDetailPart.LastSeen -> seenAge?.let { Triple(GLYPH_SEEN, MeeshyIcons.Schedule, it) }
            } ?: return@forEach
            if (length > 0) append(DETAIL_SEPARATOR)
            glyphs[id] = icon
            appendInlineContent(id)
            append(GLYPH_SPACE)
            append(words)
        }
    }
    if (text.isEmpty()) return
    val inline = glyphs.mapValues { (_, icon) ->
        InlineTextContent(Placeholder(GLYPH_SIZE, GLYPH_SIZE, PlaceholderVerticalAlign.TextCenter)) {
            Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.fillMaxSize())
        }
    }
    Text(
        text = text,
        inlineContent = inline,
        style = MaterialTheme.typography.labelSmall,
        color = tint,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.testTag(FriendRowDetailTestTag),
    )
}

/** L'âge écrit derrière l'horloge : « il y a 2 h ». */
@Composable
internal fun lastSeenAge(since: PresenceLastSeen): String? = when (since) {
    PresenceLastSeen.Online -> null
    is PresenceLastSeen.MinutesAgo -> stringResource(R.string.contacts_list_seen_minutes, since.value)
    is PresenceLastSeen.HoursAgo -> stringResource(R.string.contacts_list_seen_hours, since.value)
    is PresenceLastSeen.DaysAgo -> stringResource(R.string.contacts_list_seen_days, since.value)
}

/** La phrase dite : « Vu il y a 2 h ». */
@Composable
internal fun lastSeenText(since: PresenceLastSeen): String? = when (since) {
    PresenceLastSeen.Online -> null
    is PresenceLastSeen.MinutesAgo -> stringResource(R.string.contacts_list_last_seen_minutes, since.value)
    is PresenceLastSeen.HoursAgo -> stringResource(R.string.contacts_list_last_seen_hours, since.value)
    is PresenceLastSeen.DaysAgo -> stringResource(R.string.contacts_list_last_seen_days, since.value)
}

/** La présence DITE (A7, A9) : le point le montre, TalkBack le dit ; hors ligne, « Vu il y a … » le dit à sa place. */
@Composable
private fun presenceSpoken(presence: PresenceState?): String? = when (presence) {
    PresenceState.ONLINE -> stringResource(UiR.string.presence_online)
    PresenceState.AWAY -> stringResource(UiR.string.presence_away)
    PresenceState.IDLE -> stringResource(UiR.string.presence_idle)
    PresenceState.OFFLINE, null -> null
}

private const val DETAIL_SEPARATOR = " · "

/** Les glyphes de la ligne de détail : l'épingle de la distance et l'horloge de la dernière activité, à la taille du texte. */
private const val GLYPH_SEEN = "seen"
private const val GLYPH_DISTANCE = "distance"
private const val GLYPH_SPACE = "\u2009"
private val GLYPH_SIZE = 1.1.em

/** La cible d'une ligne : 48 dp au moins, même sans pseudo ni détail. */
private const val MIN_ROW_HEIGHT = 48
