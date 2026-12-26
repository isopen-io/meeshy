package me.meeshy.app.contacts.circles

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.ProfileWhereStamp
import me.meeshy.sdk.model.relation.SharedLocationFix
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapCardVitals
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.sdk.model.relation.UnifiedMapPersonRemaining
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.kit.MeeshyActionColumns
import me.meeshy.ui.component.kit.MeeshyActionGrid
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyBadgeLeading
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor
import me.meeshy.ui.R as UiR

internal object PersonCardTags {
    const val HEADER = "map.card.header"
    const val AGE = "map.card.age"
    const val MORE = "map.card.more"
    const val DISTANCE = "map.card.distance"
    const val AUTHORIZE = "map.card.authorize"
    const val SIGNALS = "map.card.signals"
    const val ARRIVAL = "map.card.arrival"
    const val ACTIONS = "map.card.actions"
    const val SPOKEN = "map.card.spoken"
    const val ROW = "map.cards"
    const val SURFACE = "map.card.surface"
    const val VITALS = "map.card.vitals"
    const val PIN_UNWELL = "map.pin.unwell"

    fun more(item: PersonCardMore): String = "map.card.more.${item.name.lowercase()}"
}

private const val AVATAR_DP = UnifiedMapDensity.CARD_AVATAR_DP
private val TAP_TARGET = 48.dp

/**
 * LA FICHE D'UNE PERSONNE SUR LA CARTE (#22517, épurée #24046), iso `UnifiedMapPersonCard.swift` : qui (l'avatar du kit,
 * qui porte déjà le cercle) et ⋯ ; l'âge de sa position, seul ; la distance, qui lance l'itinéraire d'un toucher ; ce que
 * le lien montre (déplacement, temps de partage restant) ; puis les actions sous le pouce — Appeler · Écrire · Talkie ·
 * Bring. « Partager la mienne », « Tu vas bien ? » et « Dispo pour un appel ? » vivent derrière ⋯. Sous l'âge, ce qu'elle
 * vit ([vitals], #25270) : malaise, dispo pour un appel, pas du jour, dernière présence. Le cercle et la précision servie
 * restent dits au lecteur d'écran. Ce qui est fermé est absent. L'heure qui passe se relit sans réseau ([rememberNowMillis]).
 */
@Composable
@Suppress("LongParameterList")
internal fun PersonLocationCard(
    pin: SharedLocationPin,
    updatedAtMillis: Long?,
    own: GeoPoint?,
    actions: LocationMapActions,
    onDirections: (PersonDirections) -> Unit,
    onAuthorizeLocation: (() -> Unit)?,
    nowMillis: Long = rememberNowMillis(),
    vitals: UnifiedMapCardVitals = rememberCardVitals(pin.userId),
) {
    val fix = own?.let { SharedLocationFix.of(it.latitude, it.longitude) }
    val plan = PersonLocationSheetPlan.of(pin, updatedAtMillis, fix, nowMillis)
    val distance = PersonCardLayout.distance(plan.distanceMeters, pin.precision, canAuthorize = onAuthorizeLocation != null)
    val layout = PersonCardLayout.of(actions, distance)
    val tint = pin.circle?.level?.tint() ?: MeeshyPalette.Indigo500
    val directions = { onDirections(plan.directions) }
    Column(verticalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp)) {
        PersonCardHeader(pin, updatedAtMillis, layout.more, actions, nowMillis, vitals, onDirections = directions)
        PersonCardDistanceLine(distance = distance, tint = tint, onDirections = directions, onAuthorize = onAuthorizeLocation)
        PersonCardSignals(pin, plan, nowMillis, tint)
        PersonCardActions(layout.actions, actions, tint)
    }
}

@Composable
@Suppress("LongParameterList")
private fun PersonCardHeader(
    pin: SharedLocationPin,
    updatedAtMillis: Long?,
    more: List<PersonCardMore>,
    actions: LocationMapActions,
    nowMillis: Long,
    vitals: UnifiedMapCardVitals,
    onDirections: () -> Unit,
) {
    val name = pin.name ?: stringResource(R.string.circles_locations_someone)
    val spokenActions = personCardSpokenActions(more, actions, onDirections)
    val lived = vitalWords(vitals.shown(pin.circle?.level, nowMillis), nowMillis)
    val spoken = (listOf(personSaid(pin, updatedAtMillis, nowMillis)) + lived.map { it.spoken }).joinToString(", ")
    val age = positionAge(updatedAtMillis, nowMillis)
    Row(
        modifier = Modifier.fillMaxWidth().testTag(PersonCardTags.HEADER),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp),
    ) {
        MeeshyAvatar(
            name = name,
            context = AvatarContext.Custom(AVATAR_DP.toFloat()),
            containerColor = hexColor(DynamicColorGenerator.colorForName(pin.userId)),
            presence = rememberPresence(pin.userId),
            imageUrl = pin.avatarUrl,
            userId = pin.userId,
            decorRing = pin.ring,
        )
        Column(
            Modifier
                .weight(1f)
                .testTag(PersonCardTags.SPOKEN)
                .semantics(mergeDescendants = true) {
                    contentDescription = spoken
                    customActions = spokenActions
                },
        ) {
            Text(
                text = name,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            age?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.bodySmall,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag(PersonCardTags.AGE),
                )
            }
            PersonCardVitalsLine(lived)
        }
        if (more.isNotEmpty()) MoreMenu(more, actions, onDirections)
    }
}

/**
 * Les actions de la fiche en actions d'accessibilité (#22683, iso `spokenActions`) : Appeler et Écrire, Itinéraire (toujours,
 * que la ligne de distance soit là ou non), puis ce que ⋯ porte. Talkie se tient et Bring se confirme : ils restent des tuiles.
 */
@Composable
private fun personCardSpokenActions(more: List<PersonCardMore>, actions: LocationMapActions, onDirections: () -> Unit): List<CustomAccessibilityAction> {
    val call = stringResource(R.string.location_map_call)
    val write = stringResource(R.string.location_map_write)
    val directions = stringResource(R.string.location_map_directions)
    val menu = more.map { item -> item to stringResource(moreTitleRes(item)) }
    return listOfNotNull(
        actions.onCall?.let { onCall -> CustomAccessibilityAction(call) { onCall(); true } },
        actions.onWrite?.let { onWrite -> CustomAccessibilityAction(write) { onWrite(); true } },
        CustomAccessibilityAction(directions) { onDirections(); true },
    ) + menu.mapNotNull { (item, title) ->
        val run = when (item) {
            PersonCardMore.DIRECTIONS -> return@mapNotNull null
            PersonCardMore.SHARE_MINE -> actions.onShareMine ?: return@mapNotNull null
            PersonCardMore.ASK_EXTEND -> actions.onAskExtend?.takeIf { !actions.hasAskedExtend } ?: return@mapNotNull null
            PersonCardMore.ASK_WELLBEING -> actions.onAskWellbeing ?: return@mapNotNull null
            PersonCardMore.ASK_CALL -> actions.onAskCall ?: return@mapNotNull null
        }
        CustomAccessibilityAction(title) { run(); true }
    }
}

/**
 * L'ÂGE de la position servie, seul (#24046) : « à l'instant », « il y a 11 min », puis « à 14:05 » — les mots de l'épingle
 * hors ligne ([locationStampText]). Une position servie sans heure ne dit aucun âge.
 */
@Composable
internal fun positionAge(updatedAtMillis: Long?, nowMillis: Long): String? {
    val stamp = updatedAtMillis?.let { ProfileWhereStamp.of(it, nowMillis) } ?: return null
    return locationStampText(stamp)
}

/** « À pied · Au quartier près · il y a 2 min » : ce que la VOIX garde — le mouvement, la précision servie, puis l'âge. */
@Composable
internal fun whereAndWhen(pin: SharedLocationPin, updatedAtMillis: Long?, nowMillis: Long): String {
    val where = withMotion(pin, nowMillis, stringResource(precisionWordRes(pin.precision)))
    val arrival = pin.shownArrival(nowMillis)?.let { arrivalText(it) }
    return listOfNotNull(where, positionAge(updatedAtMillis, nowMillis), arrival).joinToString(" · ")
}

@Composable
private fun MoreMenu(more: List<PersonCardMore>, actions: LocationMapActions, onDirections: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    val label = stringResource(UiR.string.viewer_more)
    Box(Modifier.sizeIn(minWidth = TAP_TARGET, minHeight = TAP_TARGET), contentAlignment = Alignment.Center) {
        MeeshyGlassButton(
            icon = MeeshyIcons.MoreHorizontal,
            label = label,
            onClick = { open = true },
            modifier = Modifier.testTag(PersonCardTags.MORE),
            size = MeeshyGlassButtonSize.S36,
            tone = MeeshyGlassTone.Theme,
            glyphTint = MeeshyTheme.tokens.textSecondary,
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            more.forEach { item ->
                val onClick = when (item) {
                    PersonCardMore.DIRECTIONS -> onDirections
                    PersonCardMore.SHARE_MINE -> actions.onShareMine ?: return@forEach
                    PersonCardMore.ASK_EXTEND -> actions.onAskExtend ?: return@forEach
                    PersonCardMore.ASK_WELLBEING -> actions.onAskWellbeing ?: return@forEach
                    PersonCardMore.ASK_CALL -> actions.onAskCall ?: return@forEach
                }
                val asked = item == PersonCardMore.ASK_EXTEND && actions.hasAskedExtend
                DropdownMenuItem(
                    text = { Text(stringResource(if (asked) R.string.map_rail_asked else moreTitleRes(item))) },
                    enabled = !asked,
                    leadingIcon = { Icon(moreIcon(item), contentDescription = null) },
                    onClick = {
                        open = false
                        onClick()
                    },
                    modifier = Modifier.testTag(PersonCardTags.more(item)),
                )
            }
        }
    }
}

/**
 * « (itinéraire) 2,4 km » (#24046) : la distance nue, et la ligne entière est le bouton qui lance l'itinéraire. La voix dit
 * « Itinéraire, environ 3 km de moi » : ce que l'icône montre et ce que le chiffre arrondit.
 */
@Composable
private fun PersonCardDistanceLine(distance: PersonCardDistance, tint: Color, onDirections: () -> Unit, onAuthorize: (() -> Unit)?) {
    when (distance) {
        is PersonCardDistance.Known -> {
            val shown = formatShortDistance(distance.meters, distance.isApproximate, LocalConfiguration.current.locales[0])
            val spoken = "${stringResource(R.string.location_map_directions)}, ${personDistanceSaid(distance)}"
            Row(
                modifier = Modifier
                    .sizeIn(minWidth = TAP_TARGET, minHeight = TAP_TARGET)
                    .clickable(role = Role.Button, onClick = onDirections)
                    .semantics { contentDescription = spoken }
                    .testTag(PersonCardTags.DISTANCE),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(MeeshyIcons.Directions, contentDescription = null, modifier = Modifier.size(16.dp), tint = tint)
                Text(text = shown, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = tint)
            }
        }
        PersonCardDistance.Invite -> Row(
            modifier = Modifier
                .sizeIn(minHeight = TAP_TARGET)
                .clickable(role = Role.Button, onClick = { onAuthorize?.invoke() })
                .testTag(PersonCardTags.AUTHORIZE),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(MeeshyIcons.LocationOff, contentDescription = null, modifier = Modifier.size(16.dp), tint = tint)
            Text(
                text = stringResource(R.string.location_map_authorize_distance),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = tint,
            )
        }
        PersonCardDistance.Unknown -> Unit
    }
}

/**
 * Ce que le lien montre : le déplacement (servi et frais), puis le temps de partage restant (#22681, iso `remaining(now:)`),
 * en alerte sous 15 % ; un partage échu ou sans échéance ne dit aucun temps. Sans rien à dire, la rangée ne se monte pas
 * (#24074) : elle ne laisse aucun vide entre la distance et les actions.
 */
@Composable
private fun PersonCardSignals(pin: SharedLocationPin, plan: PersonLocationSheetPlan, nowMillis: Long, tint: Color) {
    val motion = pin.drawnMotion(nowMillis)
    val icon = motion?.let(::motionIcon)
    val word = motionWord(pin, nowMillis)
    val moving = if (icon != null && word != null) icon to word else null
    val window = UnifiedMapPersonRemaining.of(pin.deadlineMillis, nowMillis)
    val arrival = pin.shownArrival(nowMillis)
    if (moving == null && window == null && arrival == null) return
    Row(
        modifier = Modifier.fillMaxWidth().testTag(PersonCardTags.SIGNALS),
        horizontalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        moving?.let { (glyph, said) ->
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(said),
                leading = MeeshyBadgeLeading.Icon(glyph),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S22,
            )
        }
        window?.let {
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(remainingText(it)),
                leading = MeeshyBadgeLeading.Icon(MeeshyIcons.Timer),
                surface = MeeshyBadgeSurface.Outline,
                kind = if (plan.isUrgent) MeeshyBadgeKind.Warn else MeeshyBadgeKind.Neutral,
                tint = if (plan.isUrgent) null else tint,
                size = MeeshyBadgeSize.S22,
            )
        }
        arrival?.let {
            MeeshyBadge(
                content = MeeshyBadgeContent.Label(arrivalShortText(it)),
                leading = MeeshyBadgeLeading.Icon(MeeshyIcons.Directions),
                surface = MeeshyBadgeSurface.Outline,
                tint = tint,
                size = MeeshyBadgeSize.S22,
                modifier = Modifier.testTag(PersonCardTags.ARRIVAL),
            )
        }
    }
}

/**
 * Les actions sous le pouce, par le KIT (#26590, iso #26589) : l'action libellée K32 dans sa grille DENSE, en rangée — toutes
 * sur une ligne tant qu'elles tiennent, disque de 36 dp. Appeler et Écrire sont composés ici ; Talkie et Bring sont les tuiles
 * de l'hôte, qui reçoivent la taille de la grille.
 */
@Composable
private fun PersonCardActions(order: List<PersonCardAction>, actions: LocationMapActions, tint: Color) {
    if (order.isEmpty()) return
    val call = stringResource(R.string.location_map_call)
    val write = stringResource(R.string.location_map_write)
    val tiles = buildList<PersonCardTile> {
        order.forEach { action ->
            when (action) {
                PersonCardAction.CALL -> actions.onCall?.let { onCall ->
                    add { size -> MeeshyLabeledAction(call, MeeshyIcons.Call, onClick = onCall, size = size, glyphTint = tint) }
                }
                PersonCardAction.WRITE -> actions.onWrite?.let { onWrite ->
                    add { size -> MeeshyLabeledAction(write, MeeshyIcons.Chat, onClick = onWrite, size = size, glyphTint = tint) }
                }
                PersonCardAction.TALKIE -> actions.talkie?.let { tile -> add(tile) }
                PersonCardAction.BRING -> actions.bring?.let { tile -> add(tile) }
            }
        }
    }
    MeeshyActionGrid(
        actions = tiles,
        modifier = Modifier.testTag(PersonCardTags.ACTIONS),
        columns = MeeshyActionColumns.Row,
        size = MAP_CARD_ACTION_SIZE,
    )
}

private fun precisionWordRes(precision: SharedLocationPrecision): Int = when (precision) {
    SharedLocationPrecision.EXACT -> R.string.circles_locations_precision_exact
    SharedLocationPrecision.NEIGHBORHOOD -> R.string.circles_locations_precision_neighborhood
    SharedLocationPrecision.CITY -> R.string.circles_locations_precision_city
}

private fun moreTitleRes(item: PersonCardMore): Int = when (item) {
    PersonCardMore.DIRECTIONS -> R.string.location_map_directions
    PersonCardMore.SHARE_MINE -> R.string.location_map_share_mine
    PersonCardMore.ASK_EXTEND -> R.string.location_map_ask_extend
    PersonCardMore.ASK_WELLBEING -> R.string.relation_check_wellbeing_action
    PersonCardMore.ASK_CALL -> R.string.relation_check_call_action
}

private fun moreIcon(item: PersonCardMore) = when (item) {
    PersonCardMore.DIRECTIONS -> MeeshyIcons.Directions
    PersonCardMore.SHARE_MINE -> MeeshyIcons.Location
    PersonCardMore.ASK_EXTEND -> MeeshyIcons.Hourglass
    PersonCardMore.ASK_WELLBEING -> MeeshyIcons.Heart
    PersonCardMore.ASK_CALL -> MeeshyIcons.Call
}
