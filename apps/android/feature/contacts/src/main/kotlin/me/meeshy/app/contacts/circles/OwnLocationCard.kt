package me.meeshy.app.contacts.circles

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.avatar.avatarDecoratedSpill
import me.meeshy.ui.component.kit.MeeshyActionColumns
import me.meeshy.ui.component.kit.MeeshyActionGrid
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyMapPinKind
import me.meeshy.ui.component.kit.MeeshyMapPinRecipe
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

private const val CARD_MAX_WIDTH_DP = 560
private val CARD_AVATAR_DP = UnifiedMapDensity.CARD_AVATAR_DP.toFloat()
private const val HANDLE_AVATAR_DP = 28f
private const val BADGE_FILL_ALPHA = 0.62f
private val BADGE_GAP = 22.dp

/**
 * MON épingle, iso `LocationMapPinsLayer` (iOS #22230) : mon avatar COMPLET — photo, couleur du nom, et mon humeur en bas à
 * droite quand mon statut en porte une (rien sinon, comme pour un ami) —, vivante quand quelqu'un me voit ; sans compte connu,
 * le glyphe « à moi ». Ma batterie, lue sur l'appareil, se pose SOUS l'épingle (#22199), et sous ce que mon contour y peint.
 */
@Composable
internal fun OwnPin(face: OwnMapFace?, battery: OwnPinBattery?, isLive: Boolean, isSelected: Boolean, onOpen: () -> Unit) {
    val label = stringResource(R.string.map_self_pin)
    Box(contentAlignment = Alignment.Center) {
        if (face == null) {
            MeeshyMapPin(label = label, kind = MeeshyMapPinKind.Own, isSelected = isSelected, onPress = onOpen) {
                Icon(MeeshyIcons.PersonFilled, null, Modifier.size(18.dp), tint = Color.White)
            }
        } else {
            MeeshyMapPin(
                label = label,
                isLive = isLive,
                isSelected = isSelected,
                onPress = onOpen,
                dress = { OwnAvatar(face, MeeshyMapPinRecipe.faceDp(isSelected)) },
            ) {}
        }
        battery?.let {
            val spill = avatarDecoratedSpill(rememberAvatarRing(face?.ring), MeeshyMapPinRecipe.faceDp(isSelected).dp)
            OwnBatteryBadge(it, Modifier.align(Alignment.BottomCenter).offset(y = BADGE_GAP + spill))
        }
    }
}

@Composable
private fun OwnAvatar(face: OwnMapFace, sizeDp: Float) {
    MeeshyAvatar(
        name = face.name,
        context = AvatarContext.Custom(sizeDp),
        containerColor = hexColor(DynamicColorGenerator.colorForName(face.name)),
        imageUrl = face.avatarUrl,
        userId = face.userId,
        moodEmoji = face.moodEmoji,
        decorRing = face.ring,
    )
}

/** La pastille de MA batterie, iso `UnifiedMapSelfBatteryBadge` : sombre et arrondie, la pile puis le pourcentage. */
@Composable
private fun OwnBatteryBadge(battery: OwnPinBattery, modifier: Modifier = Modifier) {
    val percent = "${battery.level} %"
    val spoken = stringResource(R.string.map_self_battery_level, percent)
    Row(
        modifier = modifier
            .background(Color.Black.copy(alpha = BADGE_FILL_ALPHA), CircleShape)
            .padding(horizontal = 6.dp, vertical = 2.dp)
            .clearAndSetSemantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        BatteryPile(battery)
        Text(percent, color = Color.White, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

/** La pile : contour blanc, remplie à son niveau dans la teinte de son état. */
@Composable
private fun BatteryPile(battery: OwnPinBattery) {
    val fill = batteryTint(battery.tone)
    Canvas(Modifier.size(width = 20.dp, height = 10.dp)) {
        val stroke = size.height * 0.14f
        val nub = size.width * 0.08f
        val body = Size(size.width - nub - stroke, size.height - stroke)
        val origin = Offset(stroke / 2, stroke / 2)
        val radius = CornerRadius(size.height * 0.28f)
        drawRoundRect(Color.White.copy(alpha = 0.9f), origin, body, radius, style = Stroke(width = stroke))
        drawRect(Color.White.copy(alpha = 0.9f), Offset(size.width - nub, size.height * 0.3f), Size(nub, size.height * 0.4f))
        val inset = stroke * 1.5f
        val width = (body.width - 2 * inset).coerceAtLeast(0f) * battery.fill
        if (width > 0f) drawRoundRect(fill, Offset(inset + stroke / 2, inset + stroke / 2), Size(width, body.height - 2 * inset), radius)
    }
}

private fun batteryTint(tone: OwnBatteryTone): Color = when (tone) {
    OwnBatteryTone.CHARGING -> MeeshyPalette.Success
    OwnBatteryTone.CRITICAL -> MeeshyPalette.Error
    OwnBatteryTone.LOW -> MeeshyPalette.Warning
    OwnBatteryTone.NORMAL -> Color.White
}

/** Ce que la VOIX dit de la ligne sous « Ma position », dans les sept langues : la phrase entière. */
@Composable
internal fun ownStatusText(status: OwnCardStatus): String = when (status) {
    OwnCardStatus.Nobody -> stringResource(R.string.map_self_status_nobody_spoken)
    is OwnCardStatus.SeenBy -> pluralStringResource(R.plurals.map_self_status_seen_by, status.count, status.count)
    is OwnCardStatus.Access -> stringResource(
        when (status.access) {
            OwnMapAccess.LOCATING -> R.string.map_self_locating
            OwnMapAccess.ASKABLE -> R.string.map_self_askable
            OwnMapAccess.REFUSED, OwnMapAccess.LOCATED -> R.string.map_self_refused
        },
    )
}

/** Ce que la ligne MONTRE (#24046) : « Personne », le nombre de ceux qui me voient, ou la phrase de l'accès. */
@Composable
internal fun ownStatusShown(status: OwnCardStatus): String = when (status) {
    OwnCardStatus.Nobody -> stringResource(R.string.map_self_status_nobody)
    is OwnCardStatus.SeenBy -> String.format(LocalConfiguration.current.locales[0], "%d", status.count)
    is OwnCardStatus.Access -> ownStatusText(status)
}

/** L'icône qui porte le sens à la place des mots : l'œil barré (personne ne me voit), l'œil (N me voient) ; l'accès n'en a pas. */
internal fun ownStatusGlyph(status: OwnCardStatus): ImageVector? = when (status) {
    OwnCardStatus.Nobody -> MeeshyIcons.EyeOff
    is OwnCardStatus.SeenBy -> MeeshyIcons.Eye
    is OwnCardStatus.Access -> null
}

/** « (œil barré) Personne », « (œil) 3 » : la ligne d'état en icône et mot simple ; l'hôte en dit la phrase à la voix. */
@Composable
private fun OwnStatusLine(status: OwnCardStatus, style: TextStyle, color: Color, maxLines: Int) {
    Row(
        modifier = Modifier.testTag(OWN_STATUS_TAG),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        ownStatusGlyph(status)?.let { Icon(it, contentDescription = null, modifier = Modifier.size(14.dp), tint = color) }
        Text(ownStatusShown(status), style = style, color = color, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
    }
}

internal const val OWN_STATUS_TAG = "map.self.status"

/** Ce que ma carte sait faire : l'hôte fournit chaque geste. */
internal class OwnCardActions(
    val onShare: () -> Unit,
    val onStopAll: () -> Unit,
    val onSettings: () -> Unit,
    val onEnable: () -> Unit,
    val onViewer: (String) -> Unit,
    val onFold: () -> Unit,
)

/**
 * MA CARTE DE CONFIGURATION, iso `UnifiedMapSelfCard` (iOS #22230) : un panneau de verre clair, arrondi, décollé des bords,
 * posé d'office en bas de la carte. En tête mon avatar, « Ma position » et la ligne d'état ; puis, si quelqu'un me voit, qui
 * et jusqu'à quand ; puis la rangée d'actions du kit (K32 dense, #26590). Elle se replie par son chevron ou d'un glissé vers le
 * bas.
 */
@Composable
internal fun OwnLocationCard(
    face: OwnMapFace?,
    status: OwnCardStatus,
    access: OwnMapAccess,
    sharing: OwnLocationSharingState,
    actions: OwnCardActions,
    modifier: Modifier = Modifier,
) {
    val title = stringResource(R.string.map_self_title)
    val spoken = "$title, ${ownStatusText(status)}"
    MeeshyGlass(
        modifier
            .widthIn(max = CARD_MAX_WIDTH_DP.dp)
            .fillMaxWidth()
            .unifiedMapPull(downward = true, onCommit = actions.onFold),
        shape = RoundedCornerShape(24.dp),
        tone = MeeshyGlassTone.Theme,
    ) {
        Column(
            Modifier.padding(UnifiedMapDensity.CARD_PADDING_DP.dp),
            verticalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(UnifiedMapDensity.CARD_SPACING_DP.dp),
            ) {
                face?.let { OwnAvatar(it, CARD_AVATAR_DP) }
                Column(
                    Modifier.weight(1f).semantics(mergeDescendants = true) {
                        heading()
                        contentDescription = spoken
                    },
                ) {
                    Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary, maxLines = 1)
                    OwnStatusLine(status, MaterialTheme.typography.bodySmall, MeeshyPalette.Indigo500, maxLines = 2)
                }
                MeeshyGlassButton(label = stringResource(R.string.map_self_fold), onClick = actions.onFold, size = MeeshyGlassButtonSize.S36) { size ->
                    Icon(MeeshyIcons.ChevronDown, null, Modifier.size(size))
                }
            }
            sharing.viewers.forEachIndexed { index, viewer ->
                ViewerRow(viewer, showsDivider = index < sharing.viewers.lastIndex, onPress = { actions.onViewer(viewer.userId) })
            }
            val shared = sharing.viewers.isNotEmpty()
            val shareTitle = stringResource(if (shared) R.string.map_self_manage else R.string.map_self_share)
            val stopTitle = stringResource(R.string.map_self_stop_all)
            val settingsTitle = stringResource(R.string.map_self_settings_action)
            val enableTitle = stringResource(R.string.map_self_enable)
            MeeshyActionGrid(
                actions = listOfNotNull<@Composable (MeeshyLabeledActionSize) -> Unit>(
                    { size ->
                        MeeshyLabeledAction(shareTitle, MeeshyIcons.LocationFilled, onClick = actions.onShare, size = size, glyphTint = MeeshyPalette.Indigo500)
                    },
                    if (shared) {
                        { size ->
                            MeeshyLabeledAction(stopTitle, MeeshyIcons.StopCircle, onClick = actions.onStopAll, size = size, glyphTint = MeeshyPalette.Error)
                        }
                    } else {
                        null
                    },
                    { size ->
                        MeeshyLabeledAction(settingsTitle, MeeshyIcons.SettingsFilled, onClick = actions.onSettings, size = size, glyphTint = MeeshyPalette.Indigo500)
                    },
                    if (access.offersToEnable) {
                        { size ->
                            MeeshyLabeledAction(enableTitle, MeeshyIcons.MyLocation, onClick = actions.onEnable, size = size, glyphTint = MeeshyPalette.Indigo500)
                        }
                    } else {
                        null
                    },
                ),
                columns = MeeshyActionColumns.Row,
                size = MAP_CARD_ACTION_SIZE,
            )
        }
    }
}

/**
 * MA CARTE REPLIÉE, iso `UnifiedMapSelfHandle` (iOS #22230) : une poignée — mon avatar, « Ma position », ce qu'elle dit — qui
 * la rouvre d'un toucher ou d'un glissé vers le haut. Elle ne couvre rien de plus que sa hauteur. Elle ne redit pas le
 * compte de ceux qui me voient (#24074) : la capsule « qui me voit », montrée en même temps qu'elle, le porte ; elle n'écrit
 * que « Personne » ou pourquoi ma position manque. La voix garde la phrase entière.
 */
@Composable
internal fun OwnLocationHandle(face: OwnMapFace?, status: OwnCardStatus, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val title = stringResource(R.string.map_self_title)
    val line = ownStatusText(status)
    val hint = stringResource(R.string.map_self_open)
    MeeshyGlass(
        modifier
            .heightIn(min = UnifiedMapDensity.TARGET_DP.dp)
            .clickable(role = Role.Button, onClickLabel = hint, onClick = onOpen)
            .unifiedMapPull(downward = false, onCommit = onOpen)
            .clearAndSetSemantics { contentDescription = "$title, $line" },
        shape = CircleShape,
        tone = MeeshyGlassTone.Theme,
    ) {
        Row(
            Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            face?.let { OwnAvatar(it, HANDLE_AVATAR_DP) }
            Column {
                Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary, maxLines = 1)
                if (status !is OwnCardStatus.SeenBy) {
                    OwnStatusLine(status, MaterialTheme.typography.labelSmall, MeeshyTheme.tokens.textSecondary, maxLines = 1)
                }
            }
            Icon(MeeshyIcons.ChevronUp, null, Modifier.size(16.dp), tint = MeeshyTheme.tokens.textSecondary)
        }
    }
}
