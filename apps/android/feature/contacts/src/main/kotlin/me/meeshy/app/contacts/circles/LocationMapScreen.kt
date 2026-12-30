package me.meeshy.app.contacts.circles

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.Dp
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.relation.MapPublication
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.MapZonePin
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import java.util.Locale
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.SharedMapStyle
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.SlippyMap
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.LocationMapGrouping
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.UnifiedMapPinStamp
import me.meeshy.sdk.model.relation.SharedLocationsMap
import me.meeshy.sdk.model.relation.UnifiedMapBanners
import me.meeshy.sdk.model.relation.UnifiedMapChromePart
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.sdk.model.relation.UnifiedMapEntry
import me.meeshy.sdk.model.relation.UnifiedMapViewers
import me.meeshy.sdk.model.relation.UnifiedMapFocus
import me.meeshy.sdk.model.relation.UnifiedMapKeys
import me.meeshy.sdk.model.relation.UnifiedMapLayer
import me.meeshy.sdk.model.relation.UnifiedMapRail
import me.meeshy.sdk.model.relation.UnifiedMapSituation
import me.meeshy.sdk.model.relation.UnifiedMapPersonTrace
import me.meeshy.sdk.model.relation.UnifiedMapZonePlacement
import me.meeshy.sdk.model.relation.UnifiedMapStyle
import me.meeshy.sdk.model.relation.UnifiedMapTouch
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.avatar.avatarDecoratedSpill
import me.meeshy.ui.component.avatar.avatarFade
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.kit.MeeshyAvatarMorph
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeLeading
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyMapPinPrecision
import me.meeshy.ui.component.kit.MeeshyMapPinRecipe
import me.meeshy.ui.component.location.TileMapView
import me.meeshy.ui.component.meeshyPresenceDotColor
import me.meeshy.ui.component.presentation.MeeshyCoverDialog
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

private const val MAX_BLUR_RADIUS_DP = 4_000f
private const val ARRIVAL_DELAY_MS = 180L
private const val HERO_DP = 96

/** L'emprise du visage d'une épingle : ce qui pend sous elle et ce qui la coiffe s'en écartent. */
private const val PIN_AVATAR_DP = 50

/** Le temps pendant lequel l'avis d'une demande qui n'a pas abouti reste dit, avant de s'effacer. */
private const val ASK_NOTICE_VISIBLE_MS = 4_000L

/** L'écart entre la carte et le panneau d'une zone sur grand écran : le chrome du bord de fin reste sur la carte. */
private const val PANEL_GAP_DP = 16

/** La marge de ma fiche et de sa poignée autour de la carte : 12 dp (16 avant, #24074). */
private const val CARD_MARGIN_DP = UnifiedMapDensity.CARD_PADDING_DP

/** La pastille de précision passe sous la rangée de tête : marge, cible de 48 dp, écart. */
private const val PRECISION_TOP_DP = 8 + UnifiedMapDensity.TARGET_DP + 4

/** L'âge d'une position pend sous l'avatar de l'épingle, sans déplacer sa pointe (iso `stampDrop`) : demi-avatar, écart, demi-étiquette. */
private const val STAMP_HALF_DP = 9
private const val STAMP_DROP_DP = PIN_AVATAR_DP / 2 + 4 + STAMP_HALF_DP

/** Le cœur d'un malaise coiffe l'avatar de l'épingle sans le couvrir (iso `LocationMapPinUnwellMark.lift`) : demi-avatar, écart. */
private const val UNWELL_RISE_DP = PIN_AVATAR_DP / 2 + 2

/** Deux épingles plus proches que l’épingle choisie, plus une marge, s’écartent en éventail (iso iOS `selectedDiameter + 4`). */
private const val FAN_DISTANCE_DP: Double = MeeshyMapPinRecipe.SELECTED_DP + 4.0

/**
 * LA CARTE COMME ACTION (#18890, planches Carte-Personne et Carte-Proches), en plein écran. Avec [focusUserId], l'avatar de
 * la personne quitte la fiche et devient l'épingle (K29 puis K36) pendant que la fiche devient la feuille basse (K15) ; sans
 * lui, c'est la carte de TOUS mes proches, sur la même carte et la même épingle. Aucune seconde carte : `TileMapView`.
 * L'[entry] dit d'où l'on vient (#22645, iso `UnifiedMapEntry`) : Chats et une personne ouvrent côté amis, Feed côté
 * publications ; sans elle, une personne si [focusUserId] est posé, Chats sinon.
 */
@Composable
fun LocationMapDialog(
    focusUserId: String?,
    displayName: String?,
    onClose: () -> Unit,
    entry: UnifiedMapEntry? = null,
    onShareMine: (() -> Unit)? = null,
    onWrite: (() -> Unit)? = null,
    onCall: (() -> Unit)? = null,
    opensSharing: Boolean = false,
    talkie: (@Composable (MeeshyLabeledActionSize) -> Unit)? = null,
    bring: (@Composable (MeeshyLabeledActionSize) -> Unit)? = null,
) {
    val focused = LocationMapActions(onShareMine, onWrite, onCall, talkie, bring)
    val opening = entry ?: focusUserId?.let { UnifiedMapEntry.Person(it) } ?: UnifiedMapEntry.Chats
    MeeshyCoverDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Box(Modifier.fillMaxSize().background(MeeshyTheme.tokens.backgroundPrimary)) {
            LocationMapScreen(
                focusUserId = focusUserId,
                displayName = displayName,
                onClose = { dismiss() },
                actionsFor = { userId -> focused.takeIf { focusUserId != null && userId == focusUserId } },
                initialPanel = OwnLocationPanel.atOpening(focusUserId, opensSharing),
                initialFocus = opening.focus,
            )
        }
    }
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
internal fun LocationMapScreen(
    focusUserId: String?,
    displayName: String?,
    onClose: () -> Unit,
    actionsFor: (String?) -> LocationMapActions?,
    initialPanel: OwnLocationPanel? = null,
    initialFocus: UnifiedMapFocus = UnifiedMapFocus.FRIENDS,
    viewModel: SharedLocationsMapViewModel = hiltViewModel(),
    publications: MapPublicationsViewModel = hiltViewModel(),
    own: OwnLocationSharingViewModel = hiltViewModel(),
    self: OwnMapPositionViewModel = hiltViewModel(),
    titles: UnifiedMapPlaceTitleViewModel = hiltViewModel(),
) {
    val pins by viewModel.pins.collectAsStateWithLifecycle()
    val layer by publications.state.collectAsStateWithLifecycle()
    val mine by own.state.collectAsStateWithLifecycle()
    LaunchedEffect(own) { own.appeared() }
    val me by self.state.collectAsStateWithLifecycle()
    LaunchedEffect(self) { self.appeared() }
    val context = LocalContext.current
    val preferences = remember(context) { UnifiedMapPreferences.of(context) }
    LaunchedEffect(publications) { publications.restoreMode(preferences.publicationMode) }
    var focus by rememberSaveable { mutableStateOf(initialFocus) }
    val touched: (UnifiedMapTouch) -> Unit = { focus = focus.after(it) }
    val askAccess = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        self.accessResolved(granted = answers.values.any { it })
    }
    val askForAccess: () -> Unit = {
        askAccess.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }
    val locate: () -> Unit = { if (self.locate() == OwnMapLocate.ASK_ACCESS) askForAccess() }
    var panel by rememberSaveable { mutableStateOf(initialPanel) }
    val openPublication = rememberOpenPublication(onClose)
    val updatedAt by viewModel.updatedAt.collectAsStateWithLifecycle()
    val ended by viewModel.ended.collectAsStateWithLifecycle()
    val asked by viewModel.asked.collectAsStateWithLifecycle()
    val peopleFailed by viewModel.peopleFailed.collectAsStateWithLifecycle()
    val reasks by viewModel.reasks.collectAsStateWithLifecycle()
    val askNotice by viewModel.askNotice.collectAsStateWithLifecycle()
    LaunchedEffect(askNotice) {
        if (askNotice == null) return@LaunchedEffect
        delay(ASK_NOTICE_VISIBLE_MS)
        viewModel.consumeAskNotice()
    }
    LaunchedEffect(viewModel) { viewModel.appeared() }
    val reduceMotion = LocalReduceMotion.current
    var selectedId by rememberSaveable { mutableStateOf(focusUserId) }
    var arrived by rememberSaveable { mutableStateOf(focusUserId == null || reduceMotion) }
    LaunchedEffect(focusUserId) {
        if (arrived) return@LaunchedEffect
        delay(ARRIVAL_DELAY_MS)
        arrived = true
    }
    var style by rememberSaveable { mutableStateOf(preferences.style) }
    val enableLocation: () -> Unit = { if (me.access == OwnMapAccess.REFUSED) openAppSettings(context) else askForAccess() }
    val selected = pins.firstOrNull { it.userId == selectedId }
    val endedIds = remember(ended) { ended.map { it.userId } }
    val plan = remember(pins, focusUserId, selectedId, focus, me.point, endedIds) {
        LocationMapStagePlan.of(pins, focusUserId, selectedId, focus, own = me.point, ended = endedIds)
    }
    val cardsShown = plan.showsPersonSheet && layer.zone == null && (panel == null || panel == OwnLocationPanel.CARD)
    val trace = remember(selected, cardsShown, me.point) { UnifiedMapPersonTrace.make(selected?.takeIf { cardsShown }, me.point) }
    val moving = remember { mutableStateOf(false) }
    val situation = UnifiedMapSituation.resolve(
        showsCards = cardsShown && selected != null,
        showsSelfCard = panel != null,
        zoneIsOpen = layer.zone != null,
    )
    val scene = remember(situation) { UnifiedMapChromeScene(situation) { moving.value } }
    var flight by remember { mutableStateOf<LocationMapFlight?>(null) }
    val fly: (GeoPoint) -> Unit = { point -> flight = LocationMapFlight(point, (flight?.token ?: 0) + 1) }
    LaunchedEffect(me.flight) { if (me.flight > 0) me.point?.let(fly) }
    val stepTo: (UnifiedMapRail.Direction) -> Boolean = { direction ->
        val people = plan.rail.filter { !it.isMe && !it.isEnded }.map { it.id }
        val next = UnifiedMapRail.neighbor(selectedId, people, direction)
        next?.let { id ->
            touched(UnifiedMapTouch.RAIL)
            selectedId = id
            panel = panel.backToCard()
            pins.firstOrNull { it.userId == id }?.let { fly(it.point) }
        }
        next != null
    }
    val chooseMode: (MapPublicationMode) -> Unit = { mode ->
        publications.chooseMode(mode)
        preferences.publicationMode = mode
    }
    val keys = remember { FocusRequester() }
    LaunchedEffect(keys) { runCatching { keys.requestFocus() } }
    Box(
        Modifier
            .fillMaxSize()
            .onKeyEvent { event -> unifiedMapKey(event, chooseMode, stepTo) }
            .focusRequester(keys)
            .focusTarget(),
    ) {
        SharedTransitionLayout {
            MapStage(
                pins = pins,
                focusUserId = focusUserId,
                selectedId = selectedId,
                arrived = arrived,
                style = style.tiles,
                flight = flight,
                trace = trace,
                traceTint = selected?.circle?.level?.tint() ?: MeeshyPalette.Indigo500,
                densityOpacity = plan.densityOpacity.toFloat(),
                peopleOpacity = plan.peopleOpacity.toFloat(),
                isOffline = layer.isOffline,
                updatedAt = updatedAt,
                self = me,
                selfIsLive = mine.viewers.isNotEmpty(),
                selfIsSelected = panel == OwnLocationPanel.CARD,
                onSelect = { selectedId = it; panel = panel.backToCard(); touched(UnifiedMapTouch.PERSON) },
                onViewport = { bounds ->
                    viewModel.regionChanged(bounds)
                    publications.frameChanged(bounds)
                    titles.moved(bounds)
                },
                onMoving = { moving.value = it },
                layer = layer,
                onOpenPublication = { touched(UnifiedMapTouch.PUBLICATION); openPublication(it) },
                onTapMap = {
                    panel = panel.backToCard()
                    selectedId = null
                    touched(if (publications.touchedMap(it)) UnifiedMapTouch.DENSE_ZONE else UnifiedMapTouch.EMPTY_MAP)
                },
                onOpenZone = {
                    panel = panel.backToCard()
                    selectedId = null
                    touched(UnifiedMapTouch.DENSE_ZONE)
                    publications.touchedZonePin(it)
                },
                onOpenMine = { selectedId = null; panel = OwnLocationPanel.CARD },
            )
        }
        val zonePlacement = UnifiedMapZonePlacement.of(LocalConfiguration.current.screenWidthDp.toDouble())
        val panelOpen = layer.zone != null && zonePlacement == UnifiedMapZonePlacement.PANEL
        UnifiedMapChrome(
            publications = layer,
            plan = plan,
            endInset = if (panelOpen) (UnifiedMapZonePlacement.PANEL_WIDTH + PANEL_GAP_DP).dp else 0.dp,
            pins = pins,
            ended = ended,
            asked = asked,
            isLayered = style == UnifiedMapStyle.SATELLITE,
            isLocationRefused = me.isRefused,
            banners = UnifiedMapBanners.make(
                peopleFailed = peopleFailed,
                publicationsFailed = layer.failed,
                isOffline = layer.isOffline,
                isLocationRefused = UnifiedMapNotice.LOCATION_REFUSED in me.notices,
            ),
            viewers = UnifiedMapViewers.count(mine.viewers.size),
            onClose = onClose,
            onToggleKind = publications::toggle,
            onCycleMode = {
                publications.cycleMode()
                preferences.publicationMode = publications.state.value.mode
            },
            onLayers = {
                style = style.next(UnifiedMapStyle.SERVED_BY_TILES)
                preferences.style = style
            },
            onLocate = locate,
            onExpandRail = { touched(UnifiedMapTouch.RAIL) },
            onMe = {
                touched(UnifiedMapTouch.RAIL)
                val point = me.point
                if (point == null) {
                    locate()
                } else {
                    selectedId = null
                    panel = OwnLocationPanel.CARD
                    fly(point)
                }
            },
            onPerson = { id ->
                touched(UnifiedMapTouch.RAIL)
                selectedId = id
                panel = panel.backToCard()
                pins.firstOrNull { it.userId == id }?.let { fly(it.point) }
            },
            onReask = viewModel::reask,
            onRetry = { layer -> if (layer == UnifiedMapLayer.PEOPLE) viewModel.retryPeople() else publications.retry() },
            onViewers = { selectedId = null; panel = OwnLocationPanel.SHARE },
            spoken = PeopleSpokenInputs(updatedAt, me.point, rememberNowMillis()),
            offersReask = { reasks.offers(it) },
            askNotice = askNotice,
            scene = scene,
            placeTitle = { MapPlaceTitleHost(titles, isOverImagery = style == UnifiedMapStyle.SATELLITE) },
        )
        selected?.let { pin -> PrecisionBadge(pin.precision) }
        val shown = panel
        val listShown = layer.mode == MapPublicationMode.LIST && layer.listed.isNotEmpty() && shown == null
        val bottom = OwnSelfBottom.of(folded = shown == null, personHoldsBottom = plan.showsPersonSheet, listHoldsBottom = listShown)
        val status = OwnCardStatus.of(me.access, viewers = mine.viewers.size)
        when {
            shown != null && shown != OwnLocationPanel.CARD -> OwnLocationSheet(
                panel = shown,
                state = mine,
                onPanel = { panel = it },
                onShare = own::share,
                onStop = own::stop,
                onClose = { panel = OwnLocationPanel.CARD },
            )
            layer.zone != null -> MapZoneSheet(
                state = layer,
                pins = pins,
                me = me.point,
                onOpen = openPublication,
                onPickPerson = { id ->
                    publications.closeZone()
                    selectedId = id
                    touched(UnifiedMapTouch.PERSON)
                    pins.firstOrNull { it.userId == id }?.let { fly(it.point) }
                },
                onClose = publications::closeZone,
                placement = zonePlacement,
            )
            bottom == OwnSelfBottom.CARD -> Box(Modifier.fillMaxSize().navigationBarsPadding().padding(CARD_MARGIN_DP.dp), contentAlignment = Alignment.BottomCenter) {
                OwnLocationCard(
                    face = me.face,
                    status = status,
                    access = me.access,
                    sharing = mine,
                    actions = OwnCardActions(
                        onShare = { panel = OwnLocationPanel.SHARE },
                        onStopAll = { mine.viewers.forEach { own.stop(it.userId) } },
                        onSettings = { panel = OwnLocationPanel.SETTINGS },
                        onEnable = enableLocation,
                        onViewer = { panel = OwnLocationPanel.SHARE },
                        onFold = { panel = null },
                    ),
                )
            }
            bottom == OwnSelfBottom.HANDLE -> Box(Modifier.fillMaxSize().navigationBarsPadding().padding(CARD_MARGIN_DP.dp), contentAlignment = Alignment.BottomCenter) {
                MapChromePiece(UnifiedMapChromePart.SELF_HANDLE, scene) {
                    OwnLocationHandle(face = me.face, status = status, onOpen = { panel = OwnLocationPanel.CARD })
                }
            }
            listShown -> MapPublicationsSheet(layer, openPublication)
            plan.showsPersonSheet && selected != null -> PersonCardRow(
                people = plan.rail.filter { !it.isMe && !it.isEnded }.mapNotNull { entry -> pins.firstOrNull { it.userId == entry.id } },
                selectedId = selected.userId,
                onSettle = { id ->
                    if (id != selectedId) {
                        selectedId = id
                        touched(UnifiedMapTouch.PERSON)
                        pins.firstOrNull { it.userId == id }?.let { fly(it.point) }
                    }
                },
                onDismiss = { selectedId = null },
            ) { pin ->
                val directionsTitle = stringResource(R.string.location_map_directions)
                val actions = personCardActions(pin, actionsFor(pin.userId), onClose).copy(
                    onAskExtend = { viewModel.extend(pin.userId) }.takeIf { reasks.offers(pin.userId) && !layer.isOffline },
                    hasAskedExtend = pin.userId in asked,
                )
                PersonCardSurface(backdrop = actions.talkieField) {
                    PersonLocationCard(
                        pin,
                        updatedAt[pin.userId],
                        me.point,
                        actions,
                        { openDirections(context, it, directionsTitle) },
                        if (me.access == OwnMapAccess.LOCATING) null else enableLocation,
                    )
                }
            }
        }
        if (mine.replacing != null) ReplacePointQuestion(onConfirm = own::confirmReplacingPoint, onKeep = own::keepChosenPoint)
    }
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
@Suppress("LongParameterList", "LongMethod")
private fun SharedTransitionScope.MapStage(
    pins: List<SharedLocationPin>,
    focusUserId: String?,
    selectedId: String?,
    arrived: Boolean,
    style: SharedMapStyle,
    flight: LocationMapFlight?,
    trace: UnifiedMapPersonTrace?,
    traceTint: Color,
    densityOpacity: Float,
    peopleOpacity: Float,
    isOffline: Boolean,
    updatedAt: Map<String, Long>,
    self: OwnMapPositionState,
    selfIsLive: Boolean,
    selfIsSelected: Boolean,
    onSelect: (String) -> Unit,
    onViewport: (SharedLocationBounds?) -> Unit,
    layer: MapPublicationsState,
    onOpenPublication: (MapPublication) -> Unit,
    onTapMap: (GeoPoint) -> Unit,
    onOpenZone: (MapZonePin) -> Unit,
    onOpenMine: () -> Unit,
    onMoving: (Boolean) -> Unit = {},
) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val widthDp = maxWidth.value.toInt()
        val heightDp = maxHeight.value.toInt()
        val recentlyKnown = rememberOwnFramePoint()
        val own = self.point ?: recentlyKnown
        val lastKnown = rememberOwnLastKnownPoint()
        val country = remember { deviceCountry() }
        val framed = remember(pins, focusUserId, own) { SharedLocationsMap.framed(pins, focusUserId, own) }
        val opening = LocationMapOpening.frame(framed, own, lastKnown, country, widthDp, heightDp, SlippyMap.TILE_SIZE)
        var center by remember { mutableStateOf(opening.center) }
        var zoom by remember { mutableIntStateOf(opening.zoom) }
        var rank by remember { mutableStateOf<LocationMapFrameRank?>(opening.rank) }
        var userMoved by remember { mutableStateOf(false) }
        LaunchedEffect(opening) {
            if (!LocationMapOpening.replaces(rank, opening, userMoved)) return@LaunchedEffect
            center = opening.center
            zoom = opening.zoom
            rank = opening.rank
        }
        LaunchedEffect(flight) {
            val to = flight ?: return@LaunchedEffect
            val (point, level) = LocationMapOpening.flight(to.point, zoom)
            center = point
            zoom = level
            userMoved = true
        }
        LaunchedEffect(center, zoom, widthDp, heightDp) {
            onViewport(SharedLocationsMap.viewport(center, zoom, widthDp, heightDp, SlippyMap.TILE_SIZE))
        }
        val keepApart = setOfNotNull(selectedId, focusUserId?.takeIf { !arrived })
        val people = rememberPeopleStage(pins, center, zoom, widthDp, heightDp, keepApart, FAN_DISTANCE_DP)
        val onGroup: (LocationMapGrouping.PlacedGroup) -> Unit = { group ->
            val members = pins.filter { it.userId in group.ids }.map { it.userId to it.point }
            when (val tap = LocationMapGrouping.tap(members)) {
                is LocationMapGrouping.Tap.Select -> onSelect(tap.id)
                is LocationMapGrouping.Tap.Zoom -> SharedLocationsMap.fit(members.map { it.second }, widthDp, heightDp, SlippyMap.TILE_SIZE)?.let { (to, level) ->
                    center = to
                    zoom = SlippyMap.clampZoom(maxOf(level, zoom + 1))
                    userMoved = true
                }
            }
        }
        val pinned = remember(layer.pins) { layer.pins.associateBy { it.point } }
        val zoned = remember(layer.zonePins) { layer.zonePins.associateBy { it.point } }
        val showsTrace = trace != null
        val stage = remember(people, pinned, zoned, own, center, layer.showsDensity, showsTrace) {
            LocationMapMarkers.points(
                center = center,
                showsDensity = layer.showsDensity,
                zones = zoned.keys.reversed(),
                publications = pinned.keys.toList(),
                own = own,
                people = people.points,
                showsTrace = showsTrace,
            )
        }
        val now = rememberNowMillis()
        TileMapView(
            center = center,
            zoom = zoom,
            style = style,
            interactive = true,
            onCenterChange = { center = it },
            onZoomChange = { zoom = it },
            onInteractionChange = { touching ->
                if (touching) userMoved = true
                onMoving(touching)
            },
            markers = stage,
            marker = { point ->
                Box(contentAlignment = Alignment.Center) {
                    LocationMapMarkers.carries(point, center = center, showsDensity = layer.showsDensity, own = own, showsTrace = showsTrace).forEach { carried ->
                        when (carried) {
                            LocationMapMarker.DENSITY -> MapDensityLayer(layer, center, zoom, widthDp, heightDp, densityOpacity, onTapMap)
                            LocationMapMarker.TRACE -> trace?.let { PersonTraceLayer(it, center, zoom, widthDp, heightDp, traceTint) }
                            LocationMapMarker.OWN -> OwnPin(self.face, OwnPinBattery.of(self.battery), isLive = selfIsLive, isSelected = selfIsSelected, onOpen = onOpenMine)
                            LocationMapMarker.OTHERS -> {
                                zoned[point]?.let { zone -> ZonePin(zone) { onOpenZone(zone) } }
                                pinned[point]?.let { PublicationPin(it, zoom) { onOpenPublication(it) } }
                            }
                        }
                    }
                    people.singles[point]?.let { pin ->
                        PersonPin(
                            pin = pin,
                            zoom = zoom,
                            nowMillis = now,
                            isSelected = pin.userId == selectedId,
                            travels = pin.userId == focusUserId,
                            arrived = arrived,
                            onPress = { onSelect(pin.userId) },
                            isOffline = isOffline,
                            updatedAtMillis = updatedAt[pin.userId],
                            modifier = Modifier.avatarFade(peopleOpacity),
                        )
                    }
                    people.groups[point]?.let { group ->
                        LocationMapGroupPin(group.ids.size, onTap = { onGroup(group) }, modifier = Modifier.alpha(peopleOpacity))
                    }
                }
            },
            modifier = Modifier.fillMaxSize(),
        )
        val hero = pins.firstOrNull { it.userId == focusUserId }
        if (hero != null) {
            AnimatedVisibility(
                visible = !arrived,
                enter = EnterTransition.None,
                exit = ExitTransition.None,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 120.dp).decorative(),
            ) {
                MeeshyAvatarMorph(identity = hero.userId, sizeDp = HERO_DP, fromDp = HERO_DP, toDp = MeeshyMapPinRecipe.faceDp(isSelected = false).toInt(), visibility = this) {
                    PinFace(hero, HERO_DP, onPress = {})
                }
            }
        }
    }
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
@Suppress("LongParameterList")
private fun SharedTransitionScope.PersonPin(
    pin: SharedLocationPin,
    zoom: Int,
    nowMillis: Long,
    isSelected: Boolean,
    travels: Boolean,
    arrived: Boolean,
    onPress: () -> Unit,
    isOffline: Boolean = false,
    updatedAtMillis: Long? = null,
    modifier: Modifier = Modifier,
) {
    val presenceTint = meeshyPresenceDotColor(rememberPresence(pin.userId)) ?: MeeshyPalette.Indigo500
    val tint = if (isOffline) MeeshyPalette.Neutral400 else presenceTint
    val radiusDp = SharedLocationsMap.radiusPixels(pin.radiusMeters, pin.point.latitude, zoom, SlippyMap.TILE_SIZE)
        .toFloat()
        .coerceAtMost(MAX_BLUR_RADIUS_DP)
    val precision = when (pin.precision) {
        SharedLocationPrecision.EXACT -> MeeshyMapPinPrecision.Exact
        SharedLocationPrecision.NEIGHBORHOOD -> MeeshyMapPinPrecision.Area(radiusDp)
        SharedLocationPrecision.CITY -> MeeshyMapPinPrecision.Wide(radiusDp)
    }
    val motion = pin.drawnMotion(nowMillis)
    val stamp = UnifiedMapPinStamp.of(updatedAtMillis, isOffline, nowMillis)?.let { locationStampText(it) }
    val look = PersonPinLook(offlinePinLabel(pinLabel(pin, nowMillis), isOffline, stamp), tint, precision, isSelected, motion)
    val stampDrop = pinStampDrop(rememberAvatarRing(pin.ring), MeeshyMapPinRecipe.faceDp(isSelected).dp)
    Box(modifier, contentAlignment = Alignment.Center) {
        PersonPinBody(pin, travels, arrived, onPress, look)
        if (stamp != null) LocationMapPinStamp(stamp, Modifier.offset(y = stampDrop))
        LocationMapPinUnwellMark(pin.userId, pin.circle, nowMillis, Modifier.offset(y = -UNWELL_RISE_DP.dp))
    }
}

/** L'étiquette d'âge pend sous l'avatar ; un contour pousse ses badges plus bas : elle descend d'autant (#20532). */
internal fun pinStampDrop(design: AvatarRingDesign?, face: Dp): Dp {
    if (design == null) return STAMP_DROP_DP.dp
    return maxOf(STAMP_DROP_DP.dp, face / 2 + avatarDecoratedSpill(design, face) + STAMP_HALF_DP.dp)
}

/** Ce que l'épingle d'une personne montre, tel que la scène l'a résolu. */
private class PersonPinLook(
    val label: String,
    val tint: Color,
    val precision: MeeshyMapPinPrecision,
    val isSelected: Boolean,
    val motion: SharedLocationMotion?,
)

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
private fun SharedTransitionScope.PersonPinBody(
    pin: SharedLocationPin,
    travels: Boolean,
    arrived: Boolean,
    onPress: () -> Unit,
    look: PersonPinLook,
) {
    val faceDp = MeeshyMapPinRecipe.faceDp(look.isSelected).toInt()
    MeeshyMapPin(
        label = look.label,
        tint = look.tint,
        precision = look.precision,
        isSelected = look.isSelected,
        onPress = onPress,
        dress = {
            if (travels) {
                AnimatedVisibility(visible = arrived, enter = EnterTransition.None, exit = ExitTransition.None) {
                    MeeshyAvatarMorph(identity = pin.userId, sizeDp = faceDp, fromDp = HERO_DP, toDp = faceDp, visibility = this) {
                        PinFace(pin, faceDp, onPress, look.motion)
                    }
                }
            } else {
                PinFace(pin, faceDp, onPress, look.motion)
            }
        },
    ) {}
}

/**
 * Le visage de l'épingle (#22646) : l'avatar complet de la personne, posé sur le disque sans y être découpé (#20532) ; le
 * toucher la choisit, comme l'épingle.
 */
@Composable
internal fun PinFace(pin: SharedLocationPin, sizeDp: Int, onPress: () -> Unit, motion: SharedLocationMotion? = null) {
    MapPersonAvatar(
        userId = pin.userId,
        name = pin.name ?: pin.initials,
        avatarUrl = pin.avatarUrl,
        ring = pin.ring,
        sizeDp = sizeDp,
        onTap = onPress,
        motion = motion,
    )
}

/**
 * La précision de la personne choisie (iso K15) : ce que je vois d'elle, jamais plus fin. Sous le titre de lieu, qui tient
 * la tête de la carte (#24074).
 */
@Composable
private fun PrecisionBadge(precision: SharedLocationPrecision) {
    Box(Modifier.fillMaxSize().statusBarsPadding().padding(top = PRECISION_TOP_DP.dp)) {
        MeeshyBadge(
            content = MeeshyBadgeContent.Label(stringResource(viewRes(precision))),
            leading = MeeshyBadgeLeading.Icon(MeeshyIcons.Location),
            surface = MeeshyBadgeSurface.Glass,
            size = MeeshyBadgeSize.S28,
            modifier = Modifier.align(Alignment.TopCenter),
        )
    }
}

/**
 * LE CLAVIER PHYSIQUE (#22683), iso `keyCommands` (iOS) : Ctrl+1/2/3 (ou Méta) choisissent l'affichage, ↑ et ↓ la personne
 * voisine du rail. L'événement remonte de l'élément qui a le focus : un champ de saisie garde ses flèches et ses chiffres,
 * et une flèche sans voisine à rejoindre reste à la navigation du focus.
 */
private fun unifiedMapKey(
    event: KeyEvent,
    chooseMode: (MapPublicationMode) -> Unit,
    stepTo: (UnifiedMapRail.Direction) -> Boolean,
): Boolean {
    if (event.type != KeyEventType.KeyDown) return false
    val commanded = event.isCtrlPressed || event.isMetaPressed
    val digit = when (event.key) {
        Key.One, Key.NumPad1 -> 1
        Key.Two, Key.NumPad2 -> 2
        Key.Three, Key.NumPad3 -> 3
        else -> null
    }
    val mode = digit?.takeIf { commanded }?.let(UnifiedMapKeys::mode)
    if (mode != null) {
        chooseMode(mode)
        return true
    }
    val arrow = when (event.key) {
        Key.DirectionUp -> UnifiedMapKeys.Arrow.UP
        Key.DirectionDown -> UnifiedMapKeys.Arrow.DOWN
        else -> null
    } ?: return false
    if (commanded || event.isAltPressed || event.isShiftPressed) return false
    return stepTo(UnifiedMapKeys.step(arrow))
}

/** Un vol demandé vers un point ; le jeton fait rejouer un vol vers le même point. */
internal data class LocationMapFlight(val point: GeoPoint, val token: Int)

private fun viewRes(precision: SharedLocationPrecision): Int = when (precision) {
    SharedLocationPrecision.EXACT -> R.string.location_map_view_exact
    SharedLocationPrecision.NEIGHBORHOOD -> R.string.location_map_view_neighborhood
    SharedLocationPrecision.CITY -> R.string.location_map_view_city
}

/** Une feuille de partage ou de réglages refermée par un geste ailleurs revient à ma carte ; ma carte, elle, reste. */
private fun OwnLocationPanel?.backToCard(): OwnLocationPanel? = if (this == null) null else OwnLocationPanel.CARD

/** « Activer ma position » après un refus : les réglages de l'app, seul endroit où l'accès se rend (iso iOS). */
private fun openAppSettings(context: Context) {
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // Aucun écran de réglages : rien ne s'ouvre plutôt que de planter.
    }
}

/**
 * Le pays de l'APPAREIL, pas celui de la langue de l'app : une langue choisie dans Meeshy (« fr ») n'a pas de pays, et
 * la carte s'ouvrirait sur le monde au lieu de la région de l'utilisateur.
 */
private fun deviceCountry(): String {
    val system = android.content.res.Resources.getSystem().configuration.locales
    val fromSystem = (0 until system.size()).map { system.get(it).country }.firstOrNull { it.isNotBlank() }
    return fromSystem ?: Locale.getDefault().country
}

/** Le titre de lieu : seul cet hôte lit le nom, donc seul lui se recompose quand la carte change de lieu. */
@Composable
private fun MapPlaceTitleHost(titles: UnifiedMapPlaceTitleViewModel, isOverImagery: Boolean) {
    val title by titles.title.collectAsStateWithLifecycle()
    UnifiedMapPlaceTitleView(title, isOverImagery)
}
