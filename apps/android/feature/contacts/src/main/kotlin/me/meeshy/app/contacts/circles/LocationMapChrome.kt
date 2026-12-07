package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonRecipe
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyNote
import me.meeshy.ui.component.kit.MeeshyNoteKind
import me.meeshy.ui.component.kit.MeeshyNoteLead
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.inkColor
import me.meeshy.ui.component.meeshyPresenceDotColor
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

private const val CHIP_OFF_ALPHA = 0.45f
private const val RAIL_VISIBLE_ENTRIES = 7
private val TAP_TARGET = 44.dp
private val RAIL_AVATAR = 36.dp

/**
 * LE CHROME DE LA CARTE UNIFIÉE (#21929), posé aux places d'iOS (`UnifiedMapStageView`) : en haut la fermeture puis les
 * puces de type ; au bord de tête le rail des personnes ; au bord de fin les trois boutons ronds (affichage des
 * publications, fond de carte, ma position). Des valeurs et des rappels : la vue ne connaît aucun modèle.
 */
@Composable
@Suppress("LongParameterList")
internal fun UnifiedMapChrome(
    publications: MapPublicationsState,
    plan: LocationMapStagePlan,
    pins: List<SharedLocationPin>,
    isLayered: Boolean,
    isLocationRefused: Boolean,
    notices: List<UnifiedMapNotice>,
    onClose: () -> Unit,
    onToggleKind: (PublicationKind) -> Unit,
    onCycleMode: () -> Unit,
    onLayers: () -> Unit,
    onLocate: () -> Unit,
    onExpandRail: () -> Unit,
    onMe: () -> Unit,
    onPerson: (String) -> Unit,
) {
    Box(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Column(Modifier.align(Alignment.TopStart), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MeeshyGlassButton(label = stringResource(R.string.location_map_close), onClick = onClose) { size ->
                Icon(MeeshyIcons.ChevronDown, null, Modifier.size(size))
            }
            MapKindChips(enabled = publications.enabled, onToggle = onToggleKind)
            MapNotices(notices)
        }
        when {
            plan.rail.isEmpty() -> Unit
            plan.railExpanded -> MapPeopleRail(plan.rail, pins, onMe, onPerson, Modifier.align(Alignment.CenterStart))
            else -> MapRailHandle(plan.handle, pins, onExpandRail, Modifier.align(Alignment.CenterStart))
        }
        Column(Modifier.align(Alignment.CenterEnd), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            MeeshyGlassButton(
                label = stringResource(R.string.map_publications_mode_a11y, stringResource(modeRes(publications.mode))),
                onClick = onCycleMode,
            ) { size -> Icon(modeIcon(publications.mode), null, Modifier.size(size)) }
            MeeshyGlassButton(
                label = stringResource(R.string.location_map_layers),
                onClick = onLayers,
                kind = if (isLayered) MeeshyGlassButtonKind.Active else null,
            ) { size -> Icon(MeeshyIcons.Layers, null, Modifier.size(size)) }
            MeeshyGlassButton(
                label = stringResource(if (isLocationRefused) R.string.map_locate_refused else R.string.map_locate),
                onClick = onLocate,
            ) { size -> Icon(if (isLocationRefused) MeeshyIcons.LocationOff else MeeshyIcons.MyLocation, null, Modifier.size(size)) }
        }
    }
}

/**
 * LES BANNIÈRES D'ÉTAT, iso `UnifiedMapNoticeStack` (iOS) : elles disent et s'annoncent, la carte reste dessous, entière.
 * Ici, l'accès à ma position refusé ; la carte marche sans lui.
 */
@Composable
internal fun MapNotices(notices: List<UnifiedMapNotice>) {
    notices.forEach { notice ->
        when (notice) {
            UnifiedMapNotice.LOCATION_REFUSED -> MeeshyNote(
                text = stringResource(R.string.map_notice_location_refused),
                kind = MeeshyNoteKind.Info,
                lead = MeeshyNoteLead.Icon(MeeshyIcons.LocationOff),
                announces = true,
            )
        }
    }
}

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

/** LE RAIL, iso `UnifiedMapPeopleRail` : moi d'abord, puis chaque personne localisée ; la choisie est cerclée. */
@Composable
private fun MapPeopleRail(
    entries: List<LocationMapRailEntry>,
    pins: List<SharedLocationPin>,
    onMe: () -> Unit,
    onPerson: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val byId = pins.associateBy { it.userId }
    val railLabel = stringResource(R.string.map_rail_label)
    val maxHeight = (TAP_TARGET + 6.dp) * RAIL_VISIBLE_ENTRIES + 16.dp
    MeeshyGlass(modifier.semantics { contentDescription = railLabel }, shape = CircleShape) {
        LazyColumn(
            Modifier.heightIn(max = maxHeight).padding(vertical = 8.dp, horizontal = 4.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            items(entries, key = { it.id }) { entry ->
                if (entry.isMe) {
                    RailCell(label = stringResource(R.string.map_self_pin), isSelected = false, onTap = onMe) {
                        Icon(MeeshyIcons.MyLocation, null, Modifier.size(20.dp), tint = glassInk())
                    }
                } else {
                    val pin = byId[entry.id]
                    RailCell(
                        label = pin?.name ?: stringResource(R.string.circles_locations_someone),
                        isSelected = entry.isSelected,
                        onTap = { onPerson(entry.id) },
                    ) { RailAvatar(entry.id, pin?.initials ?: "?") }
                }
            }
        }
    }
}

/** LA POIGNÉE DU RAIL (vue P1), côté publications : le premier avatar et « +N » ; la toucher repasse côté amis. */
@Composable
private fun MapRailHandle(
    handle: LocationMapRailHandle,
    pins: List<SharedLocationPin>,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = stringResource(R.string.map_rail_handle)
    val lead = handle.leadId?.let { id -> pins.firstOrNull { it.userId == id } }
    MeeshyGlass(modifier, shape = CircleShape) {
        Column(
            Modifier
                .heightIn(min = TAP_TARGET)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onExpand)
                .semantics { contentDescription = label }
                .padding(vertical = 8.dp, horizontal = 4.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (lead != null) RailAvatar(lead.userId, lead.initials)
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

@Composable
private fun RailCell(label: String, isSelected: Boolean, onTap: () -> Unit, content: @Composable () -> Unit) {
    Box(
        Modifier
            .size(TAP_TARGET)
            .clip(CircleShape)
            .then(if (isSelected) Modifier.border(2.dp, MeeshyPalette.Indigo500, CircleShape) else Modifier)
            .clickable(role = Role.Button, onClick = onTap)
            .semantics {
                contentDescription = label
                selected = isSelected
            },
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** L'avatar d'une personne au rail, avec la présence SERVIE seulement (loi des cercles) : rien de servi, aucun point. */
@Composable
private fun RailAvatar(userId: String, initials: String) {
    val dot = meeshyPresenceDotColor(rememberPresence(userId))
    Box(Modifier.size(RAIL_AVATAR)) {
        Box(
            Modifier.size(RAIL_AVATAR).clip(CircleShape).background(MeeshyPalette.Indigo500),
            contentAlignment = Alignment.Center,
        ) {
            Text(initials, color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelMedium)
        }
        if (dot != null) {
            Box(
                Modifier.align(Alignment.BottomEnd).size(10.dp).clip(CircleShape).background(dot)
                    .border(1.5.dp, Color.White, CircleShape),
            )
        }
    }
}
