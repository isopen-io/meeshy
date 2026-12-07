package me.meeshy.app.contacts

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.time.ZoneId
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import me.meeshy.app.contacts.circles.CircleLinkSheet
import me.meeshy.app.contacts.circles.formatDistance
import me.meeshy.app.contacts.circles.motionIcon
import me.meeshy.app.contacts.circles.motionRes
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.battery.BatteryState
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.battery.BatteryAskOutcome
import me.meeshy.sdk.model.friend.FriendPreviewAction
import me.meeshy.sdk.model.friend.FriendPreviewActions
import me.meeshy.sdk.model.friend.FriendPreviewFacts
import me.meeshy.sdk.model.friend.FriendPreviewRelation
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.ListeningEntry
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.avatar.FriendAvatar
import me.meeshy.ui.component.avatar.FriendAvatarNameGap
import me.meeshy.ui.component.avatar.LocalSocialChrome
import me.meeshy.ui.component.avatar.listeningOrbitText
import me.meeshy.ui.component.avatar.listeningSpoken
import me.meeshy.ui.component.avatar.rememberListening
import me.meeshy.ui.component.battery.BatteryPillVector
import me.meeshy.ui.component.battery.LocalBatteryAsk
import me.meeshy.ui.component.battery.batteryDescription
import me.meeshy.ui.component.battery.rememberBattery
import me.meeshy.ui.component.blooddistance.BloodDistanceWords
import me.meeshy.ui.component.blooddistance.bloodDistanceWords
import me.meeshy.ui.component.blooddistance.rememberBloodDistance
import me.meeshy.ui.component.chrome.FriendFlamePill
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeLeading
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.location.TileMapView
import me.meeshy.ui.component.people.BlockConfirmDialog
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.presentation.MeeshySheetPresence
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.format.RelativeTimeLongText
import me.meeshy.ui.format.rememberRelativeTimeLongStrings
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.profile.LocalProfileGameSlot
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor
import me.meeshy.ui.R as UiR

/** Étiquettes de test de l'aperçu d'un ami : la carte, et chaque action de son menu (`friend-preview-action-PROFILE`…). */
internal const val FriendPreviewTestTag: String = "friend-preview"
internal const val FriendPreviewMapTestTag: String = "friend-preview-map"
internal const val FriendPreviewActionTestTag: String = "friend-preview-action"
internal const val FriendPreviewBatteryTestTag: String = "friend-preview-battery"
internal const val FriendPreviewListeningTestTag: String = "friend-preview-listening"

/**
 * Ce que l'hôte sait faire pour une personne : chaque geste présent pose son action au menu (B2), un geste absent ne
 * pose rien. « Voir notre cercle », « Itinéraire », « Tu as la charge ? » et « Bloquer » sont tenus par l'aperçu lui-même.
 */
internal data class FriendPreviewGestures(
    val onOpenProfile: ((userId: String) -> Unit)? = null,
    val onWrite: ((userId: String) -> Unit)? = null,
    val onCall: ((userId: String) -> Unit)? = null,
    val onRename: ((userId: String) -> Unit)? = null,
    /** Répondre à la demande qu'elle m'a envoyée, ou annuler celle que je lui ai envoyée (vue Amis v3, K1). */
    val onAccept: ((userId: String) -> Unit)? = null,
    val onDecline: ((userId: String) -> Unit)? = null,
    val onCancel: ((userId: String) -> Unit)? = null,
)

/**
 * L'APERÇU D'UN AMI AU LONG PRESS (vue Amis v2, B1–B2) — iso `FriendPreview` (iOS). Une feuille : en tête, la mini-carte
 * s'il me partage sa position (lui, moi si ma position est connue, le trait entre nous), son avatar complet (orbite
 * d'écoute, capsule de batterie), son nom et sa flamme, son @pseudo, « cercle · lieu · fraîcheur », puis la distance et
 * son déplacement ; dessous, le menu en trois groupes ([FriendPreviewActions]). Rien qui ne soit servi.
 *
 * Monté une fois par l'écran ; [friend] non nul ouvre l'aperçu, [onDismiss] le referme. « Bloquer » passe par la
 * confirmation unique ([BlockConfirmDialog]) ; « Voir notre cercle » ouvre la fiche du lien ([CircleLinkSheet]).
 *
 * Vue Amis v3 (#22741) : la carte s'ouvre pour TOUTE personne d'une liste (K1) — [relation] dit ce qu'elle est pour moi,
 * et une personne qui n'est pas encore amie n'a au menu que ses gestes ; l'en-tête porte sa bannière et son cadre quand
 * ils sont servis (K2), le bloc jeu suit quand le serveur le sert (K3) ; mini-carte, pastilles et menu restent ceux de
 * la v2 (K5). La feuille défile quand son contenu dépasse l'écran.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FriendPreviewHost(
    friend: FriendRequestUser?,
    gestures: FriendPreviewGestures,
    onDismiss: () -> Unit,
    viewModel: FriendPreviewViewModel = hiltViewModel(),
    relation: FriendPreviewRelation = FriendPreviewRelation.FRIEND,
) {
    val positions by viewModel.positions.collectAsStateWithLifecycle()
    val catalog by viewModel.catalog.collectAsStateWithLifecycle()
    val me by viewModel.me.collectAsStateWithLifecycle()
    val places by viewModel.places.collectAsStateWithLifecycle()
    val links by viewModel.links.collectAsStateWithLifecycle()
    val config by viewModel.config.collectAsStateWithLifecycle()
    val batteryAsk = LocalBatteryAsk.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val localToasts = remember { MutableSharedFlow<FeedbackToastRequest>(extraBufferCapacity = 4) }
    val toasts = remember(viewModel) { merge(viewModel.toasts, localToasts) }
    var confirmBlock by remember { mutableStateOf<FriendRequestUser?>(null) }
    var circle by remember { mutableStateOf<Pair<RelationLink, CirclePerson>?>(null) }
    LaunchedEffect(friend?.id) { friend?.id?.takeIf { it.isNotBlank() }?.let(viewModel::opened) }

    MeeshySheetPresence(item = friend) { person ->
        val level = LocalFriendRowSignals.current.levelOf(person.id)
        val position = positions[person.id]
        val blood = rememberBloodDistance(person.id)
        val nowMillis = remember(person.id, position) { System.currentTimeMillis() }
        val facts = remember(level, position, me, blood != null, nowMillis) {
            FriendPreviewFacts.of(level, position, me, hasBloodDistance = blood != null, nowMillis = nowMillis)
        }
        val link = links[person.id]
        val offered = buildSet {
            if (gestures.onOpenProfile != null) add(FriendPreviewAction.PROFILE)
            if (gestures.onWrite != null) add(FriendPreviewAction.WRITE)
            if (gestures.onCall != null) add(FriendPreviewAction.CALL)
            if (link != null) add(FriendPreviewAction.CIRCLE)
            if (gestures.onAccept != null) add(FriendPreviewAction.ACCEPT)
            if (gestures.onDecline != null) add(FriendPreviewAction.DECLINE)
            if (gestures.onCancel != null) add(FriendPreviewAction.CANCEL)
            add(FriendPreviewAction.DIRECTIONS)
            if (batteryAsk != null) add(FriendPreviewAction.BATTERY)
            if (gestures.onRename != null) add(FriendPreviewAction.RENAME)
            add(FriendPreviewAction.BLOCK)
        }
        val groups = FriendPreviewActions.groups(offered, sharesPosition = facts.showsMap, level = level, relation = relation)
        val place = places[person.id]?.takeIf { p -> position != null && p.point == GeoPoint(position.latitude, position.longitude) }
        val decor = remember(person.profileDecor) { ServedProfileDecor.of(person.profileDecor) }
        LaunchedEffect(decor, catalog) { viewModel.requestDecor(decor) }
        val header = remember(decor, catalog) { catalog?.let { FriendPreviewBanner.of(decor, it) } }
        MeeshyModalSheet(onDismissRequest = onDismiss, containerColor = MeeshyTheme.tokens.backgroundPrimary) {
            Column(modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                FriendPreviewCard(friend = person, facts = facts, place = place?.name, me = me, nowMillis = nowMillis, banner = header)
                FriendPreviewMenu(groups = groups) { action ->
                    dismiss {
                        onDismiss()
                        when (action) {
                            FriendPreviewAction.PROFILE -> gestures.onOpenProfile?.invoke(person.id)
                            FriendPreviewAction.WRITE -> gestures.onWrite?.invoke(person.id)
                            FriendPreviewAction.CALL -> gestures.onCall?.invoke(person.id)
                            FriendPreviewAction.CIRCLE -> link?.let {
                                circle = it to CirclePerson(
                                    person.id,
                                    person.shownName,
                                    person.username.ifBlank { null },
                                    person.avatar,
                                    decor.avatarRing,
                                )
                            }
                            FriendPreviewAction.ACCEPT -> gestures.onAccept?.invoke(person.id)
                            FriendPreviewAction.DECLINE -> gestures.onDecline?.invoke(person.id)
                            FriendPreviewAction.CANCEL -> gestures.onCancel?.invoke(person.id)
                            FriendPreviewAction.DIRECTIONS -> position?.let { openDirections(context, it.latitude, it.longitude) }
                            FriendPreviewAction.BATTERY -> batteryAsk?.let { gateway ->
                                scope.launch { localToasts.emit(askOutcomeToast(gateway.ask(person.id, person.shownName))) }
                            }
                            FriendPreviewAction.RENAME -> gestures.onRename?.invoke(person.id)
                            FriendPreviewAction.BLOCK -> confirmBlock = person
                        }
                    }
                }
            }
        }
    }

    confirmBlock?.let { person ->
        BlockConfirmDialog(
            displayName = person.shownName.takeIf { it != "?" },
            fallbackName = stringResource(R.string.contacts_block_fallback_name),
            title = stringResource(R.string.contacts_block_confirm_title),
            message = { name -> stringResource(R.string.contacts_block_confirm_message, name) },
            confirmLabel = stringResource(R.string.contacts_block_action),
            cancelLabel = stringResource(R.string.contacts_block_cancel),
            onConfirm = {
                confirmBlock = null
                viewModel.block(person.id)
            },
            onDismiss = { confirmBlock = null },
        )
    }
    circle?.let { (link, person) ->
        CircleLinkSheet(link = link, person = person, config = config, onDismiss = { circle = null })
    }
    FeedbackToastHost(toasts = toasts)
}

/**
 * La carte de l'aperçu (B1, K2–K5). Sans bannière servie : la mini-carte s'il me partage sa position, puis qui il est et
 * où il en est — l'en-tête de la v2. Avec une bannière : elle fait l'en-tête, dans son cadre, l'avatar posé par-dessus ;
 * la mini-carte suit le bloc jeu. Le bloc jeu ([LocalProfileGameSlot]) ne se pose que si le serveur le sert.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FriendPreviewCard(
    friend: FriendRequestUser,
    facts: FriendPreviewFacts,
    place: String?,
    me: GeoPoint?,
    nowMillis: Long,
    banner: FriendPreviewBanner? = null,
) {
    val name = friend.shownName
    val signals = LocalFriendRowSignals.current
    val social = LocalSocialChrome.current
    val flameDays = signals.flameDays(friend.id)
    val presence = rememberPresence(friend.id, friend.servedPresence())
    val battery = rememberBattery(friend.id)
    val listening = rememberListening(friend.id)
    val blood = rememberBloodDistance(friend.id)?.takeIf { facts.showsBloodDistance }?.let { bloodDistanceWords(it, name) }
    val decorRing = remember(friend.profileDecor) { ServedProfileDecor.of(friend.profileDecor).avatarRing }
    val containerColor = hexColor(DynamicColorGenerator.colorForName(friend.id.ifBlank { name }))
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg)
            .testTag(FriendPreviewTestTag),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        val orbit = listening?.let { listeningOrbitText(it) }
        val map: @Composable () -> Unit = {
            facts.position?.let { position ->
                PreviewMap(
                    friend = GeoPoint(position.latitude, position.longitude),
                    me = me.takeIf { facts.distanceMeters != null },
                    avatar = {
                        FriendAvatar(
                            name = name,
                            imageUrl = friend.avatar,
                            containerColor = containerColor,
                            presence = null,
                            decorRing = decorRing,
                            listening = orbit,
                            reservesOrbitRoom = false,
                        )
                    },
                )
            }
        }
        if (banner != null) {
            FriendPreviewBannerHeader(banner = banner, accentHex = DynamicColorGenerator.colorForName(friend.id.ifBlank { name }))
        } else {
            map()
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            FriendAvatar(
                name = name,
                imageUrl = friend.avatar,
                containerColor = containerColor,
                presence = presence,
                modifier = if (banner != null) Modifier.offset(y = -BANNER_AVATAR_OVERLAP) else Modifier,
                context = PREVIEW_AVATAR,
                level = facts.circle,
                decorRing = decorRing,
                moodEmoji = social.moodFor(friend.id),
                battery = battery,
                listening = orbit,
            )
            Spacer(Modifier.width(FriendAvatarNameGap))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus)) {
                    Text(
                        text = name,
                        fontSize = MeeshyFontSize.label,
                        fontWeight = FontWeight.SemiBold,
                        color = MeeshyTheme.tokens.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    flameDays?.let { FriendFlamePill(days = it) }
                }
                friend.username.takeIf { it.isNotBlank() }?.let {
                    Text(
                        text = "@$it",
                        fontSize = MeeshyFontSize.small,
                        color = MeeshyTheme.tokens.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                PreviewDetailLine(facts = facts, place = place, nowMillis = nowMillis)
            }
        }
        if (friend.id.isNotBlank()) LocalProfileGameSlot.current?.card?.invoke(friend.id, name)
        if (banner != null) map()
        PreviewChips(
            facts = facts,
            blood = blood,
            battery = battery?.let { it to batteryDescription(it, name) },
            listening = listening,
        )
    }
}

/**
 * Les pastilles servies, et elles seules (B1, iso `FriendPreviewCard.chips` iOS) : la distance, le déplacement, la
 * batterie (« 18 % ») et l'écoute, en contour teinté du cercle. Chacune dit sa phrase à TalkBack.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PreviewChips(
    facts: FriendPreviewFacts,
    blood: BloodDistanceWords?,
    battery: Pair<BatteryState, String>?,
    listening: ListeningEntry?,
) {
    val distance = facts.distanceMeters?.let { formatDistance(it, LocalConfiguration.current.locales[0]) } ?: blood?.shown
    val motion = facts.motion?.let { m -> motionIcon(m)?.let { icon -> motionRes(m)?.let { res -> icon to res } } }
    val heard = listening?.let { entry -> listeningOrbitText(entry).takeIf { it.isNotBlank() }?.let { it to listeningSpoken(entry) } }
    if (distance == null && motion == null && battery == null && heard == null) return
    val tint = facts.circle?.tint()
    FlowRow(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        distance?.let {
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(it),
                leading = MeeshyBadgeLeading.Icon(MeeshyIcons.LocationFilled),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S28,
                label = blood?.spoken,
            )
        }
        motion?.let { (icon, res) ->
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(stringResource(res)),
                leading = MeeshyBadgeLeading.Icon(icon),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S28,
            )
        }
        battery?.let { (state, spoken) ->
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(stringResource(UiR.string.battery_level, state.level)),
                leading = MeeshyBadgeLeading.Icon(BatteryPillVector),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S28,
                label = spoken,
                modifier = Modifier.testTag(FriendPreviewBatteryTestTag),
            )
        }
        heard?.let { (shown, spoken) ->
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(shown),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S28,
                label = spoken,
                modifier = Modifier.testTag(FriendPreviewListeningTestTag),
            )
        }
    }
}

/** « Sang · Belleville · il y a 4 min » : le cercle nommé au-dessus de Public, le lieu, la fraîcheur ; rien sinon (iso iOS). */
@Composable
private fun PreviewDetailLine(facts: FriendPreviewFacts, place: String?, nowMillis: Long) {
    val locale = LocalConfiguration.current.locales[0]
    val strings = rememberRelativeTimeLongStrings()
    val fresh = facts.position?.let { RelativeTimeLongText.long(it.updatedAtMillis, nowMillis, ZoneId.systemDefault(), locale, strings) }
    val parts = listOfNotNull(
        facts.circle?.let { levelTitle(it, null) },
        place,
        fresh,
    )
    if (parts.isEmpty()) return
    Text(
        text = parts.joinToString(" · "),
        fontSize = MeeshyFontSize.small,
        color = MeeshyTheme.tokens.textMuted,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
    )
}

/**
 * La mini-carte (B1) : centrée sur lui, ou cadrée sur nous deux quand ma position est connue, le trait entre nous en
 * pointillé indigo. Muette pour TalkBack : la ligne de détail et la distance disent déjà où il est.
 */
@Composable
private fun PreviewMap(friend: GeoPoint, me: GeoPoint?, avatar: @Composable () -> Unit) {
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .height(PREVIEW_MAP_HEIGHT)
            .clip(RoundedCornerShape(MeeshyRadius.lg))
            .testTag(FriendPreviewMapTestTag)
            .clearAndSetSemantics { },
    ) {
        val widthDp = maxWidth.value.toInt()
        val heightDp = maxHeight.value.toInt()
        val points = listOfNotNull(friend, me)
        val (center, zoom) = remember(points, widthDp, heightDp) {
            SharedLocationsMap.fit(points, widthDp, heightDp, SlippyMap.TILE_SIZE) ?: (friend to SINGLE_ZOOM)
        }
        TileMapView(
            center = center,
            zoom = zoom,
            modifier = Modifier.fillMaxSize(),
            markers = points,
            marker = { point -> if (point == friend) avatar() else OwnDot() },
        )
        if (me != null) {
            val line = MeeshyPalette.Indigo500
            Canvas(modifier = Modifier.fillMaxSize()) {
                val (cx, cy) = SlippyMap.worldPixel(center, zoom)
                fun at(point: GeoPoint): Offset {
                    val (x, y) = SlippyMap.worldPixel(point, zoom)
                    return Offset(((x - cx) + widthDp / 2.0).toFloat().dp.toPx(), ((y - cy) + heightDp / 2.0).toFloat().dp.toPx())
                }
                drawLine(
                    color = line,
                    start = at(me),
                    end = at(friend),
                    strokeWidth = LINE_WIDTH.toPx(),
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(DASH.toPx(), DASH.toPx())),
                )
            }
        }
    }
}

/** Moi sur la mini-carte : un point indigo cerclé de blanc. */
@Composable
private fun OwnDot() {
    Box(
        modifier = Modifier
            .size(OWN_DOT)
            .background(MeeshyPalette.Indigo500, CircleShape)
            .border(OWN_DOT_BORDER, Color.White, CircleShape),
    )
}

/** Le menu de l'aperçu (B2) : ses groupes séparés d'un trait ; « Bloquer » en rouge erreur ; chaque cible fait 48 dp. */
@Composable
private fun FriendPreviewMenu(groups: List<List<FriendPreviewAction>>, onAction: (FriendPreviewAction) -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = MeeshySpacing.md, bottom = MeeshySpacing.lg)
            .navigationBarsPadding(),
    ) {
        groups.forEachIndexed { index, group ->
            if (index > 0) HorizontalDivider(color = MeeshyTheme.tokens.textMuted.copy(alpha = DIVIDER_ALPHA))
            group.forEach { action -> PreviewMenuItem(action = action, onClick = { onAction(action) }) }
        }
    }
}

@Composable
private fun PreviewMenuItem(action: FriendPreviewAction, onClick: () -> Unit) {
    val tint = if (action.isDestructive) MeeshyTheme.tokens.error else MeeshyTheme.tokens.textPrimary
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MeeshyControlSize.minTouchTarget)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MeeshySpacing.xl)
            .testTag("$FriendPreviewActionTestTag-${action.name}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = actionLabel(action), fontSize = MeeshyFontSize.label, color = tint, modifier = Modifier.weight(1f))
        Icon(imageVector = actionIcon(action), contentDescription = null, tint = tint)
    }
}

@Composable
private fun actionLabel(action: FriendPreviewAction): String = when (action) {
    FriendPreviewAction.PROFILE -> stringResource(R.string.contacts_preview_profile)
    FriendPreviewAction.WRITE -> stringResource(R.string.location_map_write)
    FriendPreviewAction.CALL -> stringResource(R.string.location_map_call)
    FriendPreviewAction.CIRCLE -> stringResource(R.string.contacts_preview_circle)
    FriendPreviewAction.ACCEPT -> stringResource(R.string.circles_requests_accept)
    FriendPreviewAction.DECLINE -> stringResource(R.string.circles_requests_decline)
    FriendPreviewAction.CANCEL -> stringResource(R.string.circles_requests_cancel)
    FriendPreviewAction.DIRECTIONS -> stringResource(R.string.location_map_directions)
    FriendPreviewAction.BATTERY -> stringResource(UiR.string.battery_ask)
    FriendPreviewAction.RENAME -> stringResource(R.string.contacts_rename_action)
    FriendPreviewAction.BLOCK -> stringResource(R.string.contacts_block_action)
}

private fun actionIcon(action: FriendPreviewAction) = when (action) {
    FriendPreviewAction.PROFILE -> MeeshyIcons.Person
    FriendPreviewAction.WRITE -> MeeshyIcons.Chat
    FriendPreviewAction.CALL -> MeeshyIcons.Call
    FriendPreviewAction.CIRCLE -> MeeshyIcons.Groups
    FriendPreviewAction.ACCEPT -> MeeshyIcons.Check
    FriendPreviewAction.DECLINE -> MeeshyIcons.Close
    FriendPreviewAction.CANCEL -> MeeshyIcons.Undo
    FriendPreviewAction.DIRECTIONS -> MeeshyIcons.Directions
    FriendPreviewAction.BATTERY -> MeeshyIcons.Bolt
    FriendPreviewAction.RENAME -> MeeshyIcons.EditFilled
    FriendPreviewAction.BLOCK -> MeeshyIcons.Block
}

/** L'issue de « Tu as la charge ? », dite en toast : partie, trop tôt, refusée, ou injoignable. */
private fun askOutcomeToast(outcome: BatteryAskOutcome): FeedbackToastRequest = when (outcome) {
    BatteryAskOutcome.SENT -> FeedbackToastRequest(UiR.string.battery_ask_sent, FeedbackKind.Success)
    BatteryAskOutcome.TOO_SOON -> FeedbackToastRequest(UiR.string.battery_pull_too_soon, FeedbackKind.Info)
    BatteryAskOutcome.FORBIDDEN -> FeedbackToastRequest(UiR.string.battery_ask_forbidden, FeedbackKind.Error)
    BatteryAskOutcome.UNAVAILABLE -> FeedbackToastRequest(UiR.string.battery_pull_unavailable, FeedbackKind.Error)
}

/** « Itinéraire » : l'application de cartes de l'appareil, vers la position SERVIE (jamais plus fine). */
private fun openDirections(context: Context, latitude: Double, longitude: Double) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("geo:$latitude,$longitude?q=$latitude,$longitude"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // Aucune application de cartes : l'action ne fait rien plutôt que de planter.
    }
}

private val PREVIEW_MAP_HEIGHT = 140.dp

/** L'avatar de l'aperçu, plus grand que celui de la ligne (iso `FriendPreviewCard.avatarSize` iOS : 56). */
private val PREVIEW_AVATAR = AvatarContext.Custom(56f)
private const val SINGLE_ZOOM = 14
private val LINE_WIDTH = 2.dp
private val DASH = 6.dp
private val OWN_DOT = 14.dp
private val OWN_DOT_BORDER = 2.dp
private const val DIVIDER_ALPHA = 0.25f

/** De combien l'avatar remonte sur la bannière qui fait l'en-tête (K2). */
private val BANNER_AVATAR_OVERLAP = 28.dp
