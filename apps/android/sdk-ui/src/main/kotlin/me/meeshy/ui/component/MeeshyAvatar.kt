package me.meeshy.ui.component

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import coil.ImageLoader
import coil.decode.DataSource
import coil.imageLoader
import coil.memory.MemoryCache
import coil.request.ImageRequest
import coil.compose.AsyncImage
import coil.compose.AsyncImagePainter
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarAccessibilityLabel
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingChoice
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.avatar.AvatarCornerBadge
import me.meeshy.sdk.model.avatar.AvatarDotTone
import me.meeshy.sdk.model.avatar.AvatarPresenceDot
import me.meeshy.sdk.model.avatar.AvatarPresenceTransition
import me.meeshy.sdk.model.avatar.ConversationHere
import me.meeshy.sdk.model.avatar.PresenceHereWave
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AvatarRingLayer
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.avatar.AvatarBadgeLayer
import me.meeshy.ui.component.avatar.AvatarBadgeScope
import me.meeshy.ui.component.avatar.AvatarCircleBadgeGlyph
import me.meeshy.ui.component.avatar.AvatarListeningOrbit
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.component.avatar.avatarCornerBadge
import me.meeshy.ui.component.avatar.avatarPaintedRadius
import me.meeshy.ui.component.avatar.listeningOrbitText
import me.meeshy.ui.component.avatar.listeningSpoken
import me.meeshy.ui.component.avatar.rememberListening
import me.meeshy.ui.component.avatar.AvatarGestureHost
import me.meeshy.ui.component.avatar.avatarCircleSpoken
import me.meeshy.ui.component.avatar.rememberAvatarCircle
import me.meeshy.ui.component.avatar.AvatarGestures
import me.meeshy.ui.component.avatar.AvatarStoryRing
import me.meeshy.ui.component.avatar.LocalSocialChrome
import me.meeshy.ui.component.avatar.storyRingRotates
import me.meeshy.ui.component.media.rememberThumbHashPainter
import me.meeshy.ui.motion.pulse
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.NunitoFontFamily

/** Story-ring affordance (parity plan §4.3 — port of iOS `StoryRingState`). */
public enum class StoryRingState { None, Unread, Read }

/**
 * CENTRAL presence-dot colour mapping for [presence], or `null` when no dot
 * should render. Pure so it stays unit-testable off Compose. Mirrors iOS
 * (MeeshyAvatar renders green online, orange away, grey idle, and NOTHING for
 * offline) and the web `PRESENCE_DOT_CLASS` consumers (which skip offline
 * dots) — règle 1/3/5 : green = online, orange = away (1-3min), grey =
 * idle (3-5min, AFFICHÉ), offline/no-data = no dot.
 * Every surface (contacts, profile, new-conversation) MUST consume this —
 * never redeclare the palette locally.
 */
public fun meeshyPresenceDotColor(presence: PresenceState?): Color? = when (presence) {
    PresenceState.ONLINE -> MeeshyPalette.Success // vert : connecté (<= 5min) / actif <= 60s
    PresenceState.AWAY -> MeeshyPalette.Warning   // orange : absent 1-3min
    PresenceState.IDLE -> MeeshyPalette.Neutral400 // gris AFFICHÉ : inactif 3-5min
    PresenceState.OFFLINE, null -> null           // hors ligne (> 5min) / aucune donnée : aucun dot
}

/**
 * Circular avatar (parity plan §4.3, port of iOS `MeeshyAvatar`). Gradient fill
 * (accent → [secondaryColor] or accent@60%) with rounded bold initials, plus the
 * optional signature affordances: a story ring, a presence dot, and a mood emoji
 * badge. Animations (ring rotation, mood pulse) are Phase 3 — this atom is static.
 *
 * SDK-pure: every behaviour is an explicit opaque parameter. The product decision
 * of *which* size/ring/presence a given surface uses (iOS `AvatarContext`) stays
 * app-side.
 *
 * [imageUrl] is the person's photo reference (iOS `avatarURL:`), resolved HERE ([AvatarFace]) so no
 * caller composes an address. ONE face at a time: the initials stand IN PLACE of the photo while it
 * loads or if it fails, and are removed once it shows — never layered under it (#12569). [localPhotoUri] : la photo que
 * l'appareil tient lui-même (une fiche du carnet, #24440), jamais une adresse venue du serveur.
 *
 * [here] : le pair a l'ecran de CETTE conversation ouvert ; son point « ici » prime sur la presence.
 *
 * Cette écriture par [size] est un ADAPTATEUR de l'écriture par contexte : la même scène ([AvatarScene]), la même
 * couche de badges, lue sur l'EMPREINTE [size] par la loi des ornements — point à 45° sur le cercle, humeur qui le
 * remplace, liseré de la loi. Elle n'a ni geste, ni chrome social, ni pulsation. [badges] pose ce que l'hôte ajoute
 * (batterie, orbite…) dans la couche de l'avatar, au-dessus de sa décoration.
 */
@Composable
public fun MeeshyAvatar(
    name: String,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    containerColor: Color = MeeshyPalette.Indigo500,
    secondaryColor: Color? = null,
    contentColor: Color = MeeshyPalette.White,
    storyRing: StoryRingState = StoryRingState.None,
    presence: PresenceState? = null,
    moodEmoji: String? = null,
    imageUrl: String? = null,
    here: ConversationHere = ConversationHere.ABSENT,
    decorRing: ServedProfileDecorItem? = null,
    badges: (@Composable AvatarBadgeScope.() -> Unit)? = null,
    localPhotoUri: String? = null,
) {
    val context = AvatarContext.Custom(size.value)
    val hasRing = storyRing != StoryRingState.None
    val frame = if (hasRing) context.ringSize.dp else size
    AvatarScene(
        name = name,
        context = context,
        frame = frame,
        modifier = modifier.size(frame),
        ring = rememberAvatarRing(decorRing),
        containerColor = containerColor,
        secondaryColor = secondaryColor,
        contentColor = contentColor,
        imageUrl = imageUrl,
        thumbHash = null,
        presence = presence,
        here = here,
        moodEmoji = moodEmoji,
        isUser = true,
        enablePulse = false,
        hasStoryRing = hasRing,
        circle = null,
        onMoodTap = null,
        onDotTap = null,
        listenedUserId = null,
        badges = badges,
        localPhotoUri = localPhotoUri,
    ) {
        AvatarStillStoryRing(state = storyRing, frame = frame, width = context.ringWidth.dp, accent = containerColor)
    }
}

/** L'anneau de story de l'écriture par taille : un trait plein, immobile (non lue : la marque, doublée ; lue : l'accent estompé). */
@Composable
private fun AvatarStillStoryRing(state: StoryRingState, frame: Dp, width: Dp, accent: Color) {
    when (state) {
        StoryRingState.Unread -> Box(Modifier.size(frame).border(width * 2, MeeshyPalette.Indigo500, CircleShape))
        StoryRingState.Read -> Box(Modifier.size(frame).border(width, accent.copy(alpha = READ_RING_ALPHA), CircleShape))
        StoryRingState.None -> Unit
    }
}

private const val READ_RING_ALPHA = 0.3f

/** Repère de test du point de présence d'un avatar : `presence-dot-ONLINE`, `-AWAY` ou `-IDLE` ; absent = aucun point. */
public fun presenceDotTag(presence: PresenceState?): String = "presence-dot-${presence?.name}"

/** Couleur d'une teinte de point ou de contour : « ici » en primaire, le reste par le mapping central. */
public fun meeshyDotToneColor(tone: AvatarDotTone): Color = when (tone) {
    AvatarDotTone.HERE -> MeeshyPalette.Indigo500
    AvatarDotTone.ONLINE -> MeeshyPalette.Success
    AvatarDotTone.AWAY -> MeeshyPalette.Warning
    AvatarDotTone.IDLE -> MeeshyPalette.Neutral400
}

/**
 * Avatar a LOI DE CONTEXTE (iOS `MeeshyAvatar(context:)`) : la taille, l'anneau, l'humeur, la pulsation et
 * l'ombre viennent de [AvatarContext], jamais de l'appelant. Le coin bas-droit est resolu par
 * [AvatarCornerBadge] : l'humeur MASQUE le point ; hors ligne ou presence absente = aucun point ; « ici »
 * ([here]) prime et se rend sans presence servie. Un VRAI changement de point le remplace (le sortant
 * diminue, l'entrant rebondit) ; rien ne pulse en liste ni sous Reduire les animations. TalkBack lit le nom,
 * l'humeur puis « dans la conversation ».
 *
 * [onDotTap] = toucher du POINT de presence (iOS `onOnlineTap`) : une zone de [DOT_TOUCH_ZONE] centree sur lui, bornee par le
 * cadre de l'avatar, donc jamais sur son centre ; le reste de l'avatar garde le geste de son hote. `null` = aucune zone.
 * [isUser] = faux pour une entite (communaute, groupe) : ni humeur ni anneau de story.
 * [ring] = le contour choisi par son porteur (miroir d'`avatarRingWithin`) : il se pose DANS l'empreinte, l'anneau de
 * story reste concentrique dedans, les badges se posent hors de lui (#20532). `null` = rendu historique.
 * [decorRing] = la RÉFÉRENCE du contour équipé telle que la passerelle la sert avec la personne (`profileDecor.avatarRing`),
 * résolue par le catalogue ([rememberAvatarRing]) ; [ring] (déjà résolu) prime, une entité n'en porte jamais ([AvatarRingChoice]).
 * Le contour est décoratif : ni toucher, ni TalkBack.
 * [circleUserId] = la personne dont la pastille de cercle se peint EN BAS À GAUCHE (#20178, iOS `circleUserId`), lue dans
 * [me.meeshy.ui.component.avatar.LocalAvatarCircleStore] ; par défaut [userId]. Hors cercle, entité ou avatar de moins de
 * 28 dp : aucune pastille. TalkBack dit le cercle juste après le nom, même quand la pastille ne se peint pas.
 * [listenedUserId] = la personne dont l'écoute tourne EN ORBITE autour de l'avatar (#19854, iOS `listenedUserId`), lue
 * dans [me.meeshy.ui.component.avatar.LocalListeningStore] ; `null` = aucune orbite. Sous 40 dp elle ne se dessine
 * pas ; TalkBack dit toujours ce qui s'écoute, à la fin du libellé.
 * [badges] = ce que l'hôte pose EN PLUS dans la couche de badges de l'avatar (batterie ou téléphone injoignable en
 * haut côté début…), aux tailles et aux ancres de la loi des ornements.
 *
 * Tout ce que l'avatar porte se dimensionne et se place par la loi des ornements, lue sur l'EMPREINTE `context.size` :
 * mêmes tailles avec ou sans story, contour, cadre fixe ou animé, et une place HORS du contour, jamais sur lui
 * (décision porteur, #20532). Ses badges débordent donc l'empreinte : aucun hôte ne la rogne.
 */
@Composable
public fun MeeshyAvatar(
    name: String,
    context: AvatarContext,
    modifier: Modifier = Modifier,
    containerColor: Color = MeeshyPalette.Indigo500,
    secondaryColor: Color? = null,
    contentColor: Color = MeeshyPalette.White,
    storyRing: StoryRingState = StoryRingState.None,
    presence: PresenceState? = null,
    moodEmoji: String? = null,
    here: ConversationHere = ConversationHere.ABSENT,
    isUser: Boolean = true,
    enablePulse: Boolean = context.defaultPulse,
    onMoodTap: (() -> Unit)? = null,
    onDotTap: (() -> Unit)? = null,
    ring: AvatarRingDesign? = null,
    imageUrl: String? = null,
    thumbHash: String? = null,
    userId: String? = null,
    gestures: AvatarGestures? = null,
    decorRing: ServedProfileDecorItem? = null,
    circleUserId: String? = userId,
    listenedUserId: String? = null,
    badges: (@Composable AvatarBadgeScope.() -> Unit)? = null,
) {
    val social = LocalSocialChrome.current
    val circle = rememberAvatarCircle(circleUserId).takeIf { isUser }
    val posedRing = AvatarRingChoice.effective(ring, rememberAvatarRing(decorRing), isUser)
    val reduceMotion = LocalReduceMotion.current
    val servedRing = if (storyRing != StoryRingState.None) storyRing else social.ringFor(userId)
    val effectiveRing = if (isUser && context.showsStoryRing) servedRing else StoryRingState.None
    val hasRing = effectiveRing != StoryRingState.None
    val frame = if (hasRing) context.ringSize.dp else context.size.dp

    val hosted = gestures?.let {
        AvatarGestures(
            onTap = it.onTap,
            onViewProfile = it.onViewProfile,
            onViewStory = it.onViewStory ?: social.storyOpenerFor(userId),
            menuItems = it.menuItems,
        )
    } ?: social.storyOpenerFor(userId)?.let { AvatarGestures(onViewStory = it) } ?: AvatarGestures()
    AvatarGestureHost(
        gestures = hosted,
        contextTappable = context.isTappable,
        isUser = isUser,
        storyUnread = effectiveRing == StoryRingState.Unread,
        hasStory = effectiveRing != StoryRingState.None,
        modifier = modifier.size(frame),
    ) {
        AvatarScene(
            name = name,
            context = context,
            frame = frame,
            modifier = Modifier.size(frame),
            ring = posedRing,
            containerColor = containerColor,
            secondaryColor = secondaryColor,
            contentColor = contentColor,
            imageUrl = imageUrl,
            thumbHash = thumbHash,
            presence = presence,
            here = here,
            moodEmoji = moodEmoji ?: social.moodFor(userId),
            isUser = isUser,
            enablePulse = enablePulse,
            hasStoryRing = hasRing,
            circle = circle,
            onMoodTap = onMoodTap ?: social.moodTapFor(userId),
            onDotTap = onDotTap,
            listenedUserId = listenedUserId,
            badges = badges,
        ) {
            AvatarStoryRing(
                state = effectiveRing,
                frame = frame,
                width = context.ringWidth.dp,
                accent = containerColor,
                rotates = storyRingRotates(effectiveRing, context.animatesStoryRing, reduceMotion),
            )
        }
    }
}

/**
 * LA SCÈNE D'UN AVATAR, la même pour ses deux écritures : la décoration ([ring], l'anneau de story peint par
 * [storyRing]) et le visage dans [AvatarRingLayer], puis — mesurée sur l'EMPREINTE `context.size`, jamais sur le visage
 * tel qu'il est peint, et posée hors de ce que [ring] peint — la couche de badges ([AvatarBadges]). Le coin bas-fin est résolu par
 * [AvatarCornerBadge] ; TalkBack lit le nom, le cercle, l'humeur, « dans la conversation » puis ce qui s'écoute, que
 * le badge se dessine ou non.
 */
@Composable
private fun AvatarScene(
    name: String,
    context: AvatarContext,
    frame: Dp,
    modifier: Modifier,
    ring: AvatarRingDesign?,
    containerColor: Color,
    secondaryColor: Color?,
    contentColor: Color,
    imageUrl: String?,
    thumbHash: String?,
    presence: PresenceState?,
    here: ConversationHere,
    moodEmoji: String?,
    isUser: Boolean,
    enablePulse: Boolean,
    hasStoryRing: Boolean,
    circle: RelationLevel?,
    onMoodTap: (() -> Unit)?,
    onDotTap: (() -> Unit)?,
    listenedUserId: String?,
    badges: (@Composable AvatarBadgeScope.() -> Unit)?,
    localPhotoUri: String? = null,
    storyRing: @Composable () -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val apiBaseUrl = LocalMediaBaseUrl.current
    val face = remember(name, imageUrl, apiBaseUrl, localPhotoUri) { AvatarFace.resolve(name, imageUrl, apiBaseUrl, localPhotoUri) }
    val density = LocalDensity.current
    val size = context.size.dp
    val gradientEnd = secondaryColor ?: containerColor.copy(alpha = GRADIENT_END_ALPHA)
    val dot = AvatarPresenceDot.resolve(presence, isHere = here.isHere)
    val corner = AvatarCornerBadge.resolve(
        context = context, isUser = isUser, moodEmoji = moodEmoji, dot = dot, here = here,
        enablePulse = enablePulse, hasStoryRing = hasStoryRing, reduceMotion = reduceMotion,
    )
    val listening = rememberListening(listenedUserId)
    val orbitText = listening?.let { listeningOrbitText(it) }?.takeIf { it.isNotEmpty() }
    val listeningLabel = listening?.let { listeningSpoken(it) }?.takeIf { it.isNotEmpty() }
    val resources = LocalContext.current.resources
    val hereLabel = stringResource(R.string.presence_here)
    val fallback = stringResource(R.string.avatar_fallback)
    val circleLabel = circle?.let { avatarCircleSpoken(it) }
    val spokenName = AvatarAccessibilityLabel.spokenName(
        name = name,
        moodEmoji = (corner as? AvatarCornerBadge.Mood)?.emoji,
        isHere = dot == AvatarPresenceDot.Here,
        moodLabel = { resources.getString(R.string.avatar_a11y_mood, it) },
        hereLabel = hereLabel,
        fallbackName = fallback,
        circleLabel = circleLabel,
        listeningLabel = listeningLabel,
    )
    var transition by remember { mutableStateOf(AvatarPresenceTransition.initial(dot)) }
    LaunchedEffect(dot?.transitionKey) { transition = transition.observe(dot) }
    val storyRingSize = if (hasStoryRing) frame else null
    val painted = avatarPaintedRadius(ring, size, storyRingSize)

    Box(modifier = modifier, contentAlignment = Alignment.Center) {
        AvatarRingLayer(ring, footprint = size, storyRingSize = storyRingSize) {
            storyRing()
            AvatarDisc(
                face = face,
                size = size,
                brush = Brush.linearGradient(listOf(containerColor, gradientEnd)),
                contentColor = contentColor,
                fontSize = with(density) { context.initialFont.dp.toSp() },
                thumbHash = thumbHash,
                modifier = Modifier.semantics { contentDescription = spokenName },
            )
        }
        AvatarBadges(
            footprint = size,
            outerRadius = painted,
            corner = corner,
            transition = transition,
            here = here,
            reduceMotion = reduceMotion,
            circle = circle,
            orbitText = orbitText,
            onMoodTap = onMoodTap,
            onDotTap = onDotTap,
            badges = badges,
        )
    }
}

private const val GRADIENT_END_ALPHA = 0.6f

/**
 * LA COUCHE DE BADGES D'UN AVATAR (#22623), hors de sa décoration et mesurée sur son EMPREINTE : l'orbite d'écoute
 * autour, le point ou l'humeur en bas côté fin, la pastille de cercle en bas côté début, la zone tactile du point, puis
 * ce que l'hôte ajoute ([badges] : batterie ou téléphone injoignable en haut côté début). Chaque taille et chaque ancre
 * vient de la loi des ornements ([AvatarBadgeLayout]).
 */
@Composable
private fun AvatarBadges(
    footprint: Dp,
    outerRadius: Dp?,
    corner: AvatarCornerBadge,
    transition: AvatarPresenceTransition,
    here: ConversationHere,
    reduceMotion: Boolean,
    circle: RelationLevel?,
    orbitText: String?,
    onMoodTap: (() -> Unit)?,
    onDotTap: (() -> Unit)?,
    badges: (@Composable AvatarBadgeScope.() -> Unit)?,
) {
    AvatarBadgeLayer(footprint = footprint, outerRadius = outerRadius) {
        if (orbitText != null && layout.orbit != null) {
            AvatarListeningOrbit(text = orbitText, avatarSize = footprint, outerRadius = outerRadius)
        }
        AvatarCorner(
            corner = corner,
            layout = layout,
            transition = transition,
            here = here,
            reduceMotion = reduceMotion,
            onMoodTap = onMoodTap,
            modifier = Modifier.atBottomEnd(),
        )
        if (circle != null) AvatarCircleBadgeGlyph(circle, layout)
        if (onDotTap != null && corner is AvatarCornerBadge.Dot) AvatarDotTouchZone(layout, onDotTap)
        if (badges != null) badges(this)
    }
}

/** Etiquette de test de la zone tactile du point. */
public const val AvatarPresenceDotTouchTestTag: String = "avatar-presence-dot-touch"

/** Cote maximal (dp) de la zone tactile du point, centree sur lui ; le cadre de l'avatar la borne encore. */
public val DOT_TOUCH_ZONE: Dp = 32.dp

/** Marge (dp) entre le bord de la zone et le centre du cercle : le centre de l'avatar n'est JAMAIS dans la zone. */
private const val DOT_TOUCH_CENTER_CLEARANCE = 2f

@Composable
private fun AvatarDotTouchZone(layout: AvatarBadgeLayout, onTap: () -> Unit) {
    val zone = layout.presenceTouchZone(maximum = DOT_TOUCH_ZONE.value, centerClearance = DOT_TOUCH_CENTER_CLEARANCE)
    // Compose elargit toute cible plus petite que 48 dp : ici elle recouvrirait le centre de l'avatar, que son hote garde.
    val base = LocalViewConfiguration.current
    val exact = remember(base) {
        object : ViewConfiguration by base {
            override val minimumTouchTargetSize: DpSize = DpSize.Zero
        }
    }
    CompositionLocalProvider(LocalViewConfiguration provides exact) {
        Box(
            modifier = Modifier
                .avatarBadge(zone)
                .testTag(AvatarPresenceDotTouchTestTag)
                .pointerInput(onTap) { detectTapGestures(onTap = { onTap() }) },
        )
    }
}

/**
 * Le cercle d'avatar, UN seul visage ([AvatarFace.layer]) : les initiales tiennent la place de la photo
 * tant qu'elle charge ou si elle échoue (ni spinner, ni « Réessayer »), et sont RETIRÉES dès qu'elle
 * s'affiche. Une photo déjà en mémoire tient le cercle dès la première image ([AvatarPhotoState.firstFrame]) :
 * une ligne qui revient à l'écran ne fait pas clignoter ses initiales. La photo remplit le cercle en `Crop` :
 * une image non carrée ne laisse ni bande de dégradé ni initiales autour d'elle.
 */
@Composable
private fun AvatarDisc(
    face: AvatarFace,
    size: Dp,
    brush: Brush,
    contentColor: Color,
    fontSize: TextUnit,
    modifier: Modifier = Modifier,
    thumbHash: String? = null,
) {
    val context = LocalContext.current
    val hashPainter = rememberThumbHashPainter(thumbHash)
    val sidePx = with(LocalDensity.current) { size.roundToPx() }
    val resident = remember(face, sidePx) { face is AvatarFace.Photo && context.imageLoader.holds(face.model, sidePx) }
    var photoState by remember(face) { mutableStateOf(AvatarPhotoState.firstFrame(resident)) }
    var warm by remember(face) { mutableStateOf(resident) }
    val layer = face.layer(photoState)
    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .background(brush),
        contentAlignment = Alignment.Center,
    ) {
        if (layer is AvatarLayer.Initials && hashPainter != null && photoState == AvatarPhotoState.Loading) {
            Image(painter = hashPainter, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(size))
        } else if (layer is AvatarLayer.Initials) {
            Text(
                text = layer.text,
                color = contentColor,
                fontFamily = NunitoFontFamily,
                fontWeight = FontWeight.Bold,
                fontSize = fontSize,
            )
        }
        if (face is AvatarFace.Photo) {
            val photoAlpha by animateFloatAsState(
                targetValue = if (photoState == AvatarPhotoState.Success) 1f else 0f,
                animationSpec = if (warm) snap() else tween(PHOTO_FADE_MILLIS),
                label = "avatarPhotoFade",
            )
            val request = remember(face.model, context) { ImageRequest.Builder(context).data(face.model).build() }
            AsyncImage(
                model = request,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                onState = { state ->
                    if (state is AsyncImagePainter.State.Success) warm = state.result.dataSource == DataSource.MEMORY_CACHE
                    photoState = photoState.then(state.toPhotoState())
                },
                modifier = Modifier.size(size).alpha(photoAlpha),
            )
        }
    }
}

/** Le fondu de la photo qui remplace les initiales (iOS : 0,15 s) ; une photo déjà en mémoire s'affiche d'emblée. */
private const val PHOTO_FADE_MILLIS = 150

/**
 * La photo est-elle déjà en mémoire à une taille qui couvre le cercle ? Lecture synchrone, sans requête :
 * une valeur qui couvre les deux côtés est celle que Coil servira sans recharger.
 */
private fun ImageLoader.holds(model: String, sidePx: Int): Boolean {
    val bitmap = memoryCache?.get(MemoryCache.Key(model))?.bitmap ?: return false
    return bitmap.width >= sidePx && bitmap.height >= sidePx
}

private fun AsyncImagePainter.State.toPhotoState(): AvatarPhotoState = when (this) {
    is AsyncImagePainter.State.Success -> AvatarPhotoState.Success
    is AsyncImagePainter.State.Error -> AvatarPhotoState.Error
    else -> AvatarPhotoState.Loading
}

/**
 * Le coin bas-FIN de l'avatar : l'humeur, ou le point qu'elle remplace, chacun au rectangle que la loi lui donne sur
 * l'empreinte. Un VRAI changement remplace l'un par l'autre (le sortant diminue, l'entrant rebondit), ancrés au même coin.
 */
@Composable
private fun AvatarCorner(
    corner: AvatarCornerBadge,
    layout: AvatarBadgeLayout,
    transition: AvatarPresenceTransition,
    here: ConversationHere,
    reduceMotion: Boolean,
    onMoodTap: (() -> Unit)?,
    modifier: Modifier,
) {
    val latch = remember { AvatarCornerLatch(startedEmpty = corner == AvatarCornerBadge.None) }
    if (latch.staysStill(corner)) return
    val transitionState = remember { MutableTransitionState(latch.firstShown(corner)) }
    transitionState.targetState = corner
    rememberTransition(transitionState, label = "avatarCorner").AnimatedContent(
        modifier = modifier,
        transitionSpec = { presenceReplacement(reduceMotion) },
        contentAlignment = Alignment.BottomEnd,
        contentKey = {
            when (it) {
                AvatarCornerBadge.None -> "none"
                is AvatarCornerBadge.Mood -> "mood.${it.outline}"
                is AvatarCornerBadge.Dot -> it.dot.transitionKey
            }
        },
    ) { shown ->
        when (shown) {
            AvatarCornerBadge.None -> Unit
            is AvatarCornerBadge.Mood -> {
                val frame = layout.mood
                val side = frame.width.dp
                Box(contentAlignment = Alignment.Center, modifier = Modifier.avatarCornerBadge(frame, layout.nominal)) {
                    if (shown.outline == AvatarDotTone.HERE && transition.showsArrivalRipple(AvatarPresenceDot.Here, reduceMotion)) {
                        PresenceArrivalRipple(meeshyDotToneColor(AvatarDotTone.HERE), side)
                    }
                    MeeshyMoodBadge(
                        emoji = shown.emoji,
                        diameter = side,
                        animates = shown.animates,
                        outline = shown.outline?.let(::meeshyDotToneColor),
                        hushed = shown.hushed,
                        onTap = onMoodTap,
                        modifier = if (shown.animates) Modifier.pulse(shown.pulseIntensity) else Modifier,
                    )
                }
            }
            is AvatarCornerBadge.Dot -> AvatarPresenceDotGlyph(
                dot = shown.dot,
                layout = layout,
                pulses = shown.pulses,
                wave = PresenceHereWave.forHere(here),
                arrives = transition.showsArrivalRipple(shown.dot, reduceMotion),
                reduceMotion = reduceMotion,
                modifier = Modifier.avatarCornerBadge(layout.presence(here = shown.dot == AvatarPresenceDot.Here), layout.nominal),
            )
        }
    }
}

/**
 * Le coin d'un avatar qui n'a encore rien montré ne pose aucune transition : la plupart des rangées de la liste
 * n'ont ni point ni humeur, et chacune payait un `AnimatedContent` à chaque composition au défilement (trace S8,
 * #13985). Dès qu'un coin apparaît, la transition naît depuis le coin VIDE — l'arrivée garde son rebond — et ne
 * se retire plus, pour que le départ garde le sien.
 */
private class AvatarCornerLatch(private val startedEmpty: Boolean) {
    private var opened = !startedEmpty

    fun staysStill(corner: AvatarCornerBadge): Boolean {
        if (corner != AvatarCornerBadge.None) opened = true
        return !opened
    }

    fun firstShown(corner: AvatarCornerBadge): AvatarCornerBadge = if (startedEmpty) AvatarCornerBadge.None else corner
}

/** Remplacement d'un coin : le sortant DIMINUE, l'entrant REBONDIT un temps apres ; fondu seul sous reduction. */
private fun presenceReplacement(reduceMotion: Boolean): ContentTransform {
    if (reduceMotion) return fadeIn(tween(120)) togetherWith fadeOut(tween(120))
    val enter = scaleIn(
        initialScale = AvatarPresenceTransition.INSERT_FROM_SCALE,
        animationSpec = spring(
            dampingRatio = AvatarPresenceTransition.INSERT_SPRING_DAMPING,
            stiffness = MeeshyMotion.stiffnessForResponse(AvatarPresenceTransition.INSERT_SPRING_RESPONSE),
        ),
    ) + fadeIn(tween(AvatarPresenceTransition.INSERT_DELAY_MILLIS, delayMillis = AvatarPresenceTransition.INSERT_DELAY_MILLIS))
    val exit = scaleOut(
        targetScale = AvatarPresenceTransition.REMOVE_TO_SCALE,
        animationSpec = tween(AvatarPresenceTransition.REMOVE_DURATION_MILLIS),
    ) + fadeOut(tween(AvatarPresenceTransition.REMOVE_DURATION_MILLIS))
    return enter togetherWith exit
}
