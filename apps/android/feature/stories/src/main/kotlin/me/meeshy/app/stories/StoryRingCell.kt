package me.meeshy.app.stories

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Collections
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.avatar.AvatarBadgeFrame
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.avatar.AvatarBadgeScope
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * Une cellule du plateau : avatar [StoryEntryMetrics.avatar] dans son anneau, points de comptage,
 * libellé. Tap = ouverture avec haptique ; appui long = menu « Voir les stories / Voir le profil ».
 * Reçoit des instantanés immuables (jamais un flux) : une présence ou un statut qui change ne
 * recompose que sa cellule.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun StoryRingCell(
    ring: StoryRing,
    label: String,
    cascadeIndex: Int,
    moodEmoji: String?,
    showAddBadge: Boolean,
    onOpen: () -> Unit,
    onShowProfile: (() -> Unit)?,
    onAppeared: (String?) -> Unit,
    onTap: () -> Unit = onOpen,
    tapDescription: String? = null,
    onAdd: (() -> Unit)? = null,
    onManage: (() -> Unit)? = null,
    onEdit: ((String) -> Unit)? = null,
    onAddStatus: (() -> Unit)? = null,
    onMoodTap: (() -> Unit)? = null,
    reserve: StoryEntryMetrics.DecorReserve = StoryEntryMetrics.DecorReserve.None,
) {
    val haptics = rememberMeeshyHaptics()
    val contour = rememberAvatarRing(ring.style.decorRing)
    var menuOpen by remember { mutableStateOf(false) }
    val openDescription = tapDescription ?: stringResource(R.string.stories_open, label)
    val reveal = remember { Animatable(if (StoryEntryMetrics.cascadeDelayMillis(cascadeIndex) == null) 1f else 0f) }

    LaunchedEffect(Unit) {
        StoryEntryMetrics.cascadeDelayMillis(cascadeIndex)?.let {
            delay(it)
            reveal.animateTo(1f, tween(CASCADE_DURATION_MILLIS))
        }
    }
    LaunchedEffect(Unit) { onAppeared(ring.displayedStoryId) }

    Column(
        modifier = Modifier
            .padding(horizontal = if (contour == null) MeeshySpacing.none else reserve.side)
            .width(StoryEntryMetrics.labelWidth)
            .graphicsLayer {
                alpha = reveal.value
                val scale = CASCADE_START_SCALE + (1f - CASCADE_START_SCALE) * reveal.value
                scaleX = scale
                scaleY = scale
            }
            .combinedClickable(
                onClick = {
                    haptics.medium()
                    onTap()
                },
                onLongClick = {
                    haptics.light()
                    menuOpen = true
                },
            )
            .semantics { role = Role.Button; contentDescription = openDescription },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(modifier = Modifier.padding(bottom = reserve.bottom), contentAlignment = Alignment.Center) {
            val posesStatus = showAddBadge && onAddStatus != null
            StoryFace(ring, contour, showsPresence = !posesStatus && moodEmoji.isNullOrEmpty()) {
                if (showAddBadge) AddBadge(onClick = onAdd)
                when {
                    showAddBadge && onAddStatus != null -> StatusBadge(moodEmoji, onClick = onAddStatus)
                    !moodEmoji.isNullOrEmpty() -> MoodBadge(moodEmoji, onClick = onMoodTap)
                }
            }
            StoryRingMenu(
                expanded = menuOpen,
                onDismiss = { menuOpen = false },
                onViewStories = { menuOpen = false; onOpen() },
                onShowProfile = onShowProfile?.let { open -> { menuOpen = false; open() } },
                selfActions = if (onAdd != null) {
                    StoryTraySelfMenu.actions(ring, canEdit = onEdit != null, canChangeMood = onAddStatus != null, canViewProfile = onShowProfile != null)
                } else {
                    null
                },
                onAdd = { menuOpen = false; onAdd?.invoke() },
                onManage = { menuOpen = false; onManage?.invoke() },
                onEdit = { menuOpen = false; ring.displayedStoryId?.let { onEdit?.invoke(it) } },
                onChangeMood = { menuOpen = false; onAddStatus?.invoke() },
            )
        }
        StoryCountDotsRow(
            dots = StoryCountDots.from(ring.storyCount, ring.unviewedCount),
            accentHex = ring.accentHex,
            unviewedCount = ring.unviewedCount,
            storyCount = ring.storyCount,
        )
        StoryLabel(label, unread = ring.hasUnviewed)
    }
}

@Composable
internal fun StoryRingMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    onViewStories: () -> Unit,
    onShowProfile: (() -> Unit)?,
    selfActions: List<StoryTraySelfAction>? = null,
    onAdd: () -> Unit = {},
    onManage: () -> Unit = {},
    onEdit: () -> Unit = {},
    onChangeMood: () -> Unit = {},
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        if (selfActions != null) {
            selfActions.forEach { action ->
                when (action) {
                    StoryTraySelfAction.ViewMyStory -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.stories_tray_view_my_story)) },
                        leadingIcon = { Icon(Icons.Filled.PlayArrow, contentDescription = null) },
                        onClick = onViewStories,
                    )
                    StoryTraySelfAction.EditStory -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.my_stories_edit)) },
                        leadingIcon = { Icon(MeeshyIcons.Edit, contentDescription = null) },
                        onClick = onEdit,
                    )
                    StoryTraySelfAction.ManageStories -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.stories_tray_manage)) },
                        leadingIcon = { Icon(Icons.Filled.Collections, contentDescription = null) },
                        onClick = onManage,
                    )
                    StoryTraySelfAction.AddStory -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.stories_tray_add_story)) },
                        leadingIcon = { Icon(Icons.Filled.Add, contentDescription = null) },
                        onClick = onAdd,
                    )
                    StoryTraySelfAction.ChangeMood -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.story_tray_a11y_changeMood)) },
                        leadingIcon = { Icon(MeeshyIcons.Emoji, contentDescription = null) },
                        onClick = onChangeMood,
                    )
                    StoryTraySelfAction.ViewProfile -> DropdownMenuItem(
                        text = { Text(stringResource(R.string.story_tray_menu_profile)) },
                        leadingIcon = { Icon(Icons.Filled.Person, contentDescription = null) },
                        onClick = { onShowProfile?.invoke() },
                    )
                }
            }
            return@DropdownMenu
        }
        DropdownMenuItem(
            text = { Text(stringResource(R.string.story_tray_menu_viewStories)) },
            leadingIcon = { Icon(Icons.Filled.PlayArrow, contentDescription = null) },
            onClick = onViewStories,
        )
        if (onShowProfile != null) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.story_tray_menu_profile)) },
                leadingIcon = { Icon(Icons.Filled.Person, contentDescription = null) },
                onClick = onShowProfile,
            )
        }
    }
}

/**
 * Le visage d'une tuile. Son point de présence est celui de l'atome ([MeeshyAvatar]), au diamètre et à l'ancre que la
 * loi des ornements donne à l'empreinte de la tuile ; une pastille d'humeur le remplace ([showsPresence] faux).
 *
 * Sous le [contour] équipé de l'auteur, l'anneau de story se ramène dedans et les pastilles ([badges]) s'en écartent : c'est
 * l'atome qui peint les trois ensemble, comme sur iPhone (#26878). Sans contour, l'anneau du rail reste le sien.
 */
@Composable
private fun StoryFace(
    ring: StoryRing,
    contour: AvatarRingDesign?,
    showsPresence: Boolean,
    badges: @Composable AvatarBadgeScope.() -> Unit,
) {
    val presence = if (showsPresence) rememberPresence(ring.userId, ring.servedPresence) else null
    if (contour == null) {
        StoryRingFrame(ring) {
            MeeshyAvatar(
                name = ring.displayName,
                size = StoryEntryMetrics.avatar,
                containerColor = hexColor(ring.accentHex),
                presence = presence,
                imageUrl = ring.avatarUrl,
                badges = badges,
            )
        }
        return
    }
    Box(Modifier.size(StoryEntryMetrics.ring), contentAlignment = Alignment.Center) {
        MeeshyAvatar(
            name = ring.displayName,
            context = AvatarContext.StoryTray,
            containerColor = hexColor(ring.accentHex),
            storyRing = ringState(ring),
            presence = presence,
            ring = contour,
            imageUrl = ring.avatarUrl,
            badges = badges,
        )
    }
}

/**
 * Le « + » de « Votre story », en haut côté début (iOS `MyStoryButton`) : le JUMEAU de la pastille d'humeur — son
 * diamètre et son débord, mirés dans le coin opposé — sur une cible de 48 dp.
 */
@Composable
private fun AvatarBadgeScope.AddBadge(onClick: (() -> Unit)? = null) {
    val addLabel = stringResource(R.string.stories_tray_add_story)
    BadgeTarget(
        frame = layout.mood.flippedVertically(layout.nominal).flippedHorizontally(layout.nominal),
        onClick = onClick,
        contentDescription = addLabel,
        color = MeeshyPalette.Indigo500,
    ) {
        Icon(Icons.Filled.Add, contentDescription = null, tint = MeeshyPalette.White, modifier = Modifier.size(layout.moodGlyph.dp))
    }
}

/** L'humeur posée sur l'avatar ; appuyée, elle ouvre le statut (cible de 48 dp, pastille au côté de la loi). */
@Composable
private fun AvatarBadgeScope.MoodBadge(emoji: String, onClick: (() -> Unit)? = null) {
    val moodLabel = "${stringResource(R.string.stories_mood_kind)} $emoji"
    BadgeTarget(frame = layout.mood, onClick = onClick, contentDescription = moodLabel) { MoodGlyph(emoji) }
}

/**
 * Le badge d'humeur du compte courant — iOS `MyStoryButton` : l'humeur posée quand il y en a une,
 * le « 💭 » d'invite sinon. Toujours un bouton qui mène au composeur d'humeur.
 */
@Composable
internal fun AvatarBadgeScope.StatusBadge(moodEmoji: String?, onClick: () -> Unit) {
    val changeLabel = stringResource(R.string.story_tray_a11y_changeMood)
    BadgeTarget(frame = layout.mood, onClick = onClick, contentDescription = changeLabel) {
        MoodGlyph(moodEmoji?.takeIf { it.isNotEmpty() } ?: MOOD_PROMPT_GLYPH)
    }
}

/** L'emoji d'une pastille, à la taille de glyphe que la loi donne à l'humeur : elle suit la tuile, pas l'échelle du texte. */
@Composable
private fun AvatarBadgeScope.MoodGlyph(emoji: String) {
    Text(text = emoji, fontSize = with(LocalDensity.current) { layout.moodGlyph.dp.toSp() })
}

/**
 * Une pastille du rail sur l'avatar d'une tuile : un disque au rectangle [frame] que la loi des ornements donne à
 * l'humeur, cerné de son liseré, au centre d'une cible tactile de 48 dp qui déborde sans rien déplacer.
 */
@Composable
private fun AvatarBadgeScope.BadgeTarget(
    frame: AvatarBadgeFrame,
    onClick: (() -> Unit)?,
    contentDescription: String,
    color: Color = MeeshyTheme.tokens.backgroundTertiary,
    content: @Composable () -> Unit,
) {
    val rim = layout.rim.dp
    val rimColor = MeeshyTheme.tokens.backgroundPrimary
    Box(
        modifier = Modifier
            .avatarBadge(frame.touchTarget(BADGE_TARGET.value))
            .then(
                if (onClick != null) {
                    Modifier.clickable(role = Role.Button, onClick = onClick)
                        .semantics { this.contentDescription = contentDescription }
                } else {
                    Modifier
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(width = frame.width.dp, height = frame.height.dp)
                .drawBehind { drawCircle(rimColor, radius = size.minDimension / 2 + rim.toPx()) }
                .clip(CircleShape)
                .background(color),
            contentAlignment = Alignment.Center,
        ) { content() }
    }
}

@Composable
private fun StoryRingFrame(ring: StoryRing, content: @Composable BoxScope.() -> Unit) {
    val style = ring.style
    val brush = when (style.emphasis) {
        StoryRingEmphasis.Unread -> Brush.linearGradient(
            listOf(hexColor(ring.accentHex), MeeshyPalette.Indigo500, hexColor(ring.accentHex)),
        )
        StoryRingEmphasis.Read -> {
            val quiet = MeeshyTheme.tokens.textSecondary.copy(alpha = 0.35f)
            Brush.linearGradient(listOf(quiet, quiet))
        }
        StoryRingEmphasis.None -> null
    }
    val ringModifier = if (brush != null) {
        Modifier.border(style.widthDp.dp, brush, CircleShape)
    } else {
        Modifier
    }
    Box(
        modifier = Modifier.size(StoryEntryMetrics.ring).then(ringModifier),
        contentAlignment = Alignment.Center,
        content = content,
    )
}

/** Points de comptage sous l'anneau : stories VIVANTES seulement, 5 au plus puis « + ». */
@Composable
private fun StoryCountDotsRow(
    dots: StoryCountDots?,
    accentHex: String,
    unviewedCount: Int,
    storyCount: Int,
) {
    val activeColor = hexColor(accentHex)
    val inactiveColor = MeeshyTheme.tokens.textSecondary.copy(alpha = 0.35f)
    val description = stringResource(R.string.stories_count_dots, unviewedCount, storyCount)
    Row(
        modifier = Modifier
            .height(StoryEntryMetrics.labelSpacing)
            .semantics { if (dots != null) contentDescription = description },
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(DOT_SPACING),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dots == null) return@Row
        repeat(dots.dotCount) { index ->
            Box(
                modifier = Modifier
                    .size(DOT_SIZE)
                    .clip(CircleShape)
                    .background(if (dots.isActive(index)) activeColor else inactiveColor),
            )
        }
        if (dots.hasOverflow) {
            Text(
                text = "+",
                style = MaterialTheme.typography.labelSmall,
                color = inactiveColor,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@Composable
internal fun StoryLabel(label: String, unread: Boolean, modifier: Modifier = Modifier) {
    Text(
        text = label,
        fontSize = StoryEntryMetrics.LABEL_FONT_SP.sp,
        lineHeight = StoryEntryMetrics.LABEL_LINE_HEIGHT_SP.sp,
        color = if (unread) MeeshyTheme.tokens.textPrimary else MeeshyTheme.tokens.textSecondary,
        fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center,
        modifier = modifier.width(StoryEntryMetrics.labelWidth),
    )
}

private val BADGE_TARGET = 48.dp
private const val MOOD_PROMPT_GLYPH = "\uD83D\uDCAD"
private val DOT_SIZE = 4.dp
private val DOT_SPACING = 3.dp
private const val CASCADE_DURATION_MILLIS = 260
private const val CASCADE_START_SCALE = 0.85f
