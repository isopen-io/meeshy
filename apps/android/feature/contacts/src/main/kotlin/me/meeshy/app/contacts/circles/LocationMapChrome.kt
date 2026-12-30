package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.sdk.model.relation.SharedLocationAskFeedback
import me.meeshy.sdk.model.relation.SharedLocationEndedPin
import me.meeshy.sdk.model.relation.UnifiedMapBanner
import me.meeshy.sdk.model.relation.UnifiedMapChromePart
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.sdk.model.relation.UnifiedMapLayer
import androidx.compose.material3.TextButton
import androidx.compose.ui.res.pluralStringResource
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.ui.component.avatar.avatarFade
import me.meeshy.ui.component.avatar.avatarRimBehind
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonRecipe
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteForm
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyNoteLead
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.inkColor
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

private const val CHIP_OFF_ALPHA = 0.45f
private const val RAIL_VISIBLE_ENTRIES = 7
private val TAP_TARGET = UnifiedMapDensity.TARGET_DP.dp
private val CHROME_BUTTON = MeeshyGlassButtonSize.S36

/** La place que le titre de lieu laisse à la sortie, de chaque côté : il reste centré sur la carte. */
private val TITLE_INSET = 56.dp
private const val RAIL_AVATAR_DP = 36
private val RAIL_CELL = 44.dp
private const val ENDED_ALPHA = 0.45f

/** L'onde d'une cellule : ronde sans découpe, les badges de l'avatar débordent la cellule (#20532). */
private val RailRipple = ripple(bounded = false, radius = RAIL_CELL / 2)

/**
 * LE CHROME DE LA CARTE UNIFIÉE (#21929, épuré #24074), posé aux places d'iOS (`UnifiedMapStageView`) : en tête la sortie et
 * le TITRE DE LIEU imprimé au centre ; dessous les puces de type, les bannières et « qui me voit » ; au bord de tête le rail
 * des personnes ; au bord de fin les trois boutons ronds (affichage des publications, fond de carte, ma position). Chaque
 * pièce demande à la loi ([UnifiedMapChromeScene]) si elle se montre, s'estompe pendant le geste ou s'absente. Des valeurs
 * et des rappels : la vue ne connaît aucun modèle.
 */
@Composable
@Suppress("LongParameterList", "LongMethod")
internal fun UnifiedMapChrome(
    publications: MapPublicationsState,
    plan: LocationMapStagePlan,
    endInset: Dp,
    pins: List<SharedLocationPin>,
    ended: List<SharedLocationEndedPin>,
    asked: Set<String>,
    isLayered: Boolean,
    isLocationRefused: Boolean,
    banners: List<UnifiedMapBanner>,
    viewers: Int?,
    onClose: () -> Unit,
    onToggleKind: (PublicationKind) -> Unit,
    onCycleMode: () -> Unit,
    onLayers: () -> Unit,
    onLocate: () -> Unit,
    onExpandRail: () -> Unit,
    onMe: () -> Unit,
    onPerson: (String) -> Unit,
    onReask: (String) -> Unit,
    onRetry: (UnifiedMapLayer) -> Unit,
    onViewers: () -> Unit,
    spoken: PeopleSpokenInputs = PeopleSpokenInputs(),
    offersReask: (String) -> Boolean = { true },
    askNotice: SharedLocationAskFeedback? = null,
    scene: UnifiedMapChromeScene = UnifiedMapChromeScene.Rest,
    placeTitle: @Composable () -> Unit = {},
) {
    Box(Modifier.fillMaxSize().statusBarsPadding().padding(end = endInset).padding(horizontal = 16.dp, vertical = 8.dp)) {
        Column(Modifier.align(Alignment.TopStart), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.fillMaxWidth().heightIn(min = TAP_TARGET), contentAlignment = Alignment.CenterStart) {
                MeeshyGlassButton(label = stringResource(R.string.location_map_close), onClick = onClose, size = CHROME_BUTTON) { size ->
                    Icon(MeeshyIcons.ChevronDown, null, Modifier.size(size))
                }
                Box(Modifier.fillMaxWidth().padding(horizontal = TITLE_INSET), contentAlignment = Alignment.Center) { placeTitle() }
            }
            MapChromePiece(UnifiedMapChromePart.KIND_CHIPS, scene) { MapKindChips(enabled = publications.enabled, onToggle = onToggleKind) }
            MapNotices(banners, onRetry)
            askNotice?.let { MapAskNotice(it) }
            viewers?.let { count -> MapChromePiece(UnifiedMapChromePart.VIEWERS_CAPSULE, scene) { MapViewersCapsule(count, onViewers) } }
        }
        MapChromePiece(UnifiedMapChromePart.RAIL, scene, Modifier.align(Alignment.CenterStart)) {
            when {
                plan.rail.isEmpty() -> Unit
                plan.railExpanded -> MapPeopleRail(
                    entries = plan.rail,
                    pins = pins,
                    ended = ended,
                    asked = asked,
                    spoken = spoken,
                    actions = RailActions(onMe = onMe, onPerson = onPerson, onReask = onReask, offersReask = offersReask),
                )
                else -> MapRailHandle(plan.handle, pins, onExpandRail)
            }
        }
        Column(Modifier.align(Alignment.CenterEnd), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MapChromePiece(UnifiedMapChromePart.MODE_BUTTON, scene) {
                MeeshyGlassButton(
                    label = stringResource(R.string.map_publications_mode_a11y, stringResource(modeRes(publications.mode))),
                    onClick = onCycleMode,
                    size = CHROME_BUTTON,
                ) { size -> Icon(modeIcon(publications.mode), null, Modifier.size(size)) }
            }
            MapChromePiece(UnifiedMapChromePart.STYLE_BUTTON, scene) {
                MeeshyGlassButton(
                    label = stringResource(R.string.location_map_layers),
                    onClick = onLayers,
                    kind = if (isLayered) MeeshyGlassButtonKind.Active else null,
                    size = CHROME_BUTTON,
                ) { size -> Icon(MeeshyIcons.Layers, null, Modifier.size(size)) }
            }
            MapChromePiece(UnifiedMapChromePart.LOCATE_BUTTON, scene) {
                MeeshyGlassButton(
                    label = stringResource(if (isLocationRefused) R.string.map_locate_refused else R.string.map_locate),
                    onClick = onLocate,
                    size = CHROME_BUTTON,
                ) { size -> Icon(if (isLocationRefused) MeeshyIcons.LocationOff else MeeshyIcons.MyLocation, null, Modifier.size(size)) }
            }
        }
    }
}

/**
 * LES BANNIÈRES D'ÉTAT (#22649), iso `UnifiedMapNoticeStack` (iOS, planche E2 à E4) : hors ligne, une couche en échec (avec
 * « Réessayer »), l'accès à ma position refusé. Elles disent et s'annoncent ; la carte reste dessous, entière.
 */
@Composable
internal fun MapNotices(banners: List<UnifiedMapBanner>, onRetry: (UnifiedMapLayer) -> Unit) {
    banners.forEach { banner ->
        when (banner) {
            UnifiedMapBanner.Offline -> MeeshyNote(
                text = stringResource(R.string.map_notice_offline),
                kind = MeeshyNoteKind.Warn,
                lead = MeeshyNoteLead.Icon(MeeshyIcons.WifiOff),
                announces = true,
            )
            is UnifiedMapBanner.LayerFailed -> MeeshyNote(
                text = stringResource(if (banner.layer == UnifiedMapLayer.PEOPLE) R.string.map_notice_people else R.string.map_notice_publications),
                kind = MeeshyNoteKind.Warn,
                lead = MeeshyNoteLead.Icon(MeeshyIcons.Warning),
                announces = true,
                action = {
                    TextButton(onClick = { onRetry(banner.layer) }, modifier = Modifier.heightIn(min = TAP_TARGET)) {
                        Text(stringResource(R.string.map_notice_retry), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                    }
                },
            )
            UnifiedMapBanner.LocationRefused -> MeeshyNote(
                text = stringResource(R.string.map_notice_location_refused),
                kind = MeeshyNoteKind.Info,
                lead = MeeshyNoteLead.Icon(MeeshyIcons.LocationOff),
                announces = true,
            )
        }
    }
}

/**
 * CE QU'UNE DEMANDE QUI N'A PAS ABOUTI DIT (#22679), iso `SharedLocationAskWording.show` (iOS) : dans la carte, sous les
 * bannières, et annoncé — un toast passerait sous la carte plein écran. Il s'efface seul.
 */
@Composable
private fun MapAskNotice(feedback: SharedLocationAskFeedback) {
    val res = when (feedback) {
        SharedLocationAskFeedback.ALREADY_ASKED -> R.string.map_ask_already_asked
        SharedLocationAskFeedback.UNAVAILABLE -> R.string.map_ask_unavailable
        SharedLocationAskFeedback.OFFLINE -> R.string.map_ask_offline
        SharedLocationAskFeedback.FAILED -> R.string.map_ask_failed
        SharedLocationAskFeedback.CLOSED -> return
    }
    val isFailure = feedback == SharedLocationAskFeedback.OFFLINE || feedback == SharedLocationAskFeedback.FAILED
    MeeshyNote(
        text = stringResource(res),
        kind = if (isFailure) MeeshyNoteKind.Warn else MeeshyNoteKind.Info,
        lead = MeeshyNoteLead.Icon(if (feedback == SharedLocationAskFeedback.OFFLINE) MeeshyIcons.WifiOff else MeeshyIcons.Warning),
        announces = true,
    )
}

/**
 * « (œil) N » (planche A1, loi de transparence, épuré #24074), iso `UnifiedMapViewersCapsule` : là dès que quelqu'un me
 * voit, sauf quand ma fiche, qui le dit déjà, est ouverte. La toucher ouvre le partage, où il s'arrête d'un geste. La voix
 * garde la phrase : « Visible par 3 personnes ».
 */
@Composable
private fun MapViewersCapsule(count: Int, onOpen: () -> Unit) {
    val spoken = pluralStringResource(R.plurals.map_self_status_seen_by, count, count)
    Box(
        Modifier
            .heightIn(min = TAP_TARGET)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onOpen)
            .clearAndSetSemantics { contentDescription = spoken }
            .testTag(MAP_VIEWERS_CAPSULE_TAG),
        contentAlignment = Alignment.CenterStart,
    ) {
        MeeshyNote(
            text = String.format(LocalConfiguration.current.locales[0], "%d", count),
            form = MeeshyNoteForm.Live,
            kind = MeeshyNoteKind.Ok,
            lead = MeeshyNoteLead.Icon(MeeshyIcons.Eye),
        )
    }
}

internal const val MAP_VIEWERS_CAPSULE_TAG = "map.viewers"

/** LES TROIS PUCES DE TYPE, iso `UnifiedMapKindChips` : la légende de la densité ET son filtre ; éteinte, la puce s'estompe et se barre. */
@Composable
internal fun MapKindChips(enabled: Set<PublicationKind>, onToggle: (PublicationKind) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        PublicationKind.entries.forEach { kind -> MapKindChip(kind, kind in enabled) { onToggle(kind) } }
    }
}

@Composable
private fun MapKindChip(kind: PublicationKind, isOn: Boolean, onToggle: () -> Unit) {
    val name = stringResource(kindRes(kind))
    val state = stringResource(if (isOn) R.string.map_chip_on else R.string.map_chip_off)
    val ink = glassInk()
    Box(
        Modifier
            .heightIn(min = TAP_TARGET)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onToggle)
            .semantics {
                contentDescription = name
                stateDescription = state
                selected = isOn
            },
        contentAlignment = Alignment.Center,
    ) {
        MeeshyGlass(Modifier.alpha(if (isOn) 1f else CHIP_OFF_ALPHA), shape = CircleShape) {
            Row(
                Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(Modifier.size(10.dp).clip(CircleShape).background(kindColor(kind)))
                Text(
                    text = name,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = ink,
                    textDecoration = if (isOn) null else TextDecoration.LineThrough,
                    maxLines = 1,
                )
            }
        }
    }
}

/** L'encre des boutons de verre au ton courant : les puces et le rail se lisent comme les boutons ronds voisins. */
@Composable
private fun glassInk(): Color =
    MeeshyGlassButtonRecipe.resolve(MeeshyGlassButtonKind.Normal, MeeshyGlassButtonSize.S44, LocalMeeshyGlassTone.current)
        .inkColor(MeeshyTheme.tokens.textPrimary, MeeshyTheme.tokens.backgroundPrimary)

/** Ce que le rail sait faire : aller à moi, choisir une personne, redemander un partage fini (quand c'est encore offert). */
internal class RailActions(
    val onMe: () -> Unit,
    val onPerson: (String) -> Unit,
    val onReask: (String) -> Unit,
    val offersReask: (String) -> Boolean,
)

/**
 * LE RAIL, iso `UnifiedMapPeopleRail` (#22646) : moi d'abord, puis chaque personne localisée de la plus proche à la plus
 * lointaine, avec son avatar complet ; la choisie est cerclée, et TalkBack dit la phrase complète de chacune (#22683). Puis,
 * estompés, les partages qui viennent de finir : les toucher redemande, une fois.
 */
@Composable
internal fun MapPeopleRail(
    entries: List<LocationMapRailEntry>,
    pins: List<SharedLocationPin>,
    ended: List<SharedLocationEndedPin>,
    asked: Set<String>,
    spoken: PeopleSpokenInputs,
    actions: RailActions,
    modifier: Modifier = Modifier,
) {
    val byId = pins.associateBy { it.userId }
    val finished = ended.associateBy { it.userId }
    val railLabel = stringResource(R.string.map_rail_label)
    val maxHeight = (RAIL_CELL + 6.dp) * RAIL_VISIBLE_ENTRIES + 16.dp
    RailGlass(modifier.semantics { contentDescription = railLabel }) {
        LazyColumn(
            Modifier.heightIn(max = maxHeight),
            contentPadding = PaddingValues(vertical = 8.dp, horizontal = 4.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            items(entries, key = { it.id }) { entry ->
                when {
                    entry.isMe -> RailCell(label = stringResource(R.string.map_self_pin), isSelected = false, onTap = actions.onMe) {
                        Icon(MeeshyIcons.MyLocation, null, Modifier.size(20.dp), tint = glassInk())
                    }
                    entry.isEnded -> EndedRailCell(
                        userId = entry.id,
                        person = finished[entry.id],
                        isAsked = entry.id in asked,
                        offersReask = actions.offersReask(entry.id),
                        onReask = actions.onReask,
                    )
                    else -> {
                        val pin = byId[entry.id]
                        val name = pin?.name ?: stringResource(R.string.circles_locations_someone)
                        val choose = { actions.onPerson(entry.id) }
                        val label = pin?.let { personSpoken(it, spoken) } ?: name
                        RailCell(label = label, isSelected = entry.isSelected, onTap = choose) {
                            MapPersonAvatar(entry.id, name, pin?.avatarUrl, pin?.ring, RAIL_AVATAR_DP, onTap = choose)
                        }
                    }
                }
            }
        }
    }
}

/**
 * Le verre du rail et de sa poignée, posé DERRIÈRE leur contenu : une surface de verre découpe ce qu'elle contient, et les
 * badges d'un avatar débordent sa cellule (#20532).
 */
@Composable
private fun RailGlass(modifier: Modifier, press: MutableInteractionSource? = null, content: @Composable () -> Unit) {
    Box(modifier) {
        MeeshyGlass(Modifier.matchParentSize(), shape = CircleShape, interactionSource = press) {}
        content()
    }
}

/** LA POIGNÉE DU RAIL (vue P1), côté publications : le premier avatar et « +N » ; la toucher repasse côté amis. */
@Composable
internal fun MapRailHandle(
    handle: LocationMapRailHandle,
    pins: List<SharedLocationPin>,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = stringResource(R.string.map_rail_handle)
    val lead = handle.leadId?.let { id -> pins.firstOrNull { it.userId == id } }
    val press = remember { MutableInteractionSource() }
    RailGlass(modifier, press) {
        Column(
            Modifier
                .heightIn(min = TAP_TARGET)
                .clickable(interactionSource = press, indication = null, role = Role.Button, onClick = onExpand)
                .semantics { contentDescription = label }
                .padding(vertical = 8.dp, horizontal = 4.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (lead != null) {
                MapPersonAvatar(lead.userId, lead.name ?: lead.initials, lead.avatarUrl, lead.ring, RAIL_AVATAR_DP, onTap = onExpand)
            }
            if (handle.others > 0) {
                Text(
                    text = "+${handle.others}",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                    color = glassInk(),
                )
            }
        }
    }
}

/**
 * Un partage fini au rail : estompé, il dit « partage terminé » et se redemande ; une fois demandé, il le dit. Une personne
 * qui a fermé la demande (#22679) n'offre plus « Redemander » : la cellule ne dit que la fin, sans raison.
 */
@Composable
private fun EndedRailCell(userId: String, person: SharedLocationEndedPin?, isAsked: Boolean, offersReask: Boolean, onReask: (String) -> Unit) {
    val name = person?.name ?: stringResource(R.string.circles_locations_someone)
    val label = stringResource(R.string.map_rail_ended, name)
    val state = if (offersReask) stringResource(if (isAsked) R.string.map_rail_asked else R.string.map_rail_reask) else null
    val canReask = offersReask && !isAsked
    val reask = { onReask(userId) }
    Box(
        Modifier
            .size(RAIL_CELL)
            .clickable(interactionSource = null, indication = RailRipple, enabled = canReask, role = Role.Button, onClick = reask)
            .semantics {
                contentDescription = label
                state?.let { stateDescription = it }
            },
        contentAlignment = Alignment.Center,
    ) {
        MapPersonAvatar(
            userId = userId,
            name = name,
            avatarUrl = person?.avatarUrl,
            ring = person?.ring,
            sizeDp = RAIL_AVATAR_DP,
            onTap = { if (canReask) reask() },
            modifier = Modifier.avatarFade(ENDED_ALPHA),
        )
    }
}

@Composable
private fun RailCell(label: String, isSelected: Boolean, onTap: () -> Unit, content: @Composable () -> Unit) {
    Box(
        Modifier
            .size(RAIL_CELL)
            .then(if (isSelected) Modifier.avatarRimBehind(2.dp, MeeshyPalette.Indigo500) else Modifier)
            .clickable(interactionSource = null, indication = RailRipple, role = Role.Button, onClick = onTap)
            .semantics {
                contentDescription = label
                selected = isSelected
            },
        contentAlignment = Alignment.Center,
    ) { content() }
}
