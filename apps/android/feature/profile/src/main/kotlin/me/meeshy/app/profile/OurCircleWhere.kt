package me.meeshy.app.profile

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.app.contacts.circles.LocationMapDialog
import me.meeshy.app.contacts.circles.SharedLocationsMapViewModel
import me.meeshy.app.contacts.circles.motionIcon
import me.meeshy.app.contacts.circles.motionRes
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.relation.LinkWhere
import me.meeshy.sdk.model.relation.LinkWhereMotion
import me.meeshy.ui.component.motion.glyph
import me.meeshy.ui.component.motion.motionSinceText
import me.meeshy.ui.component.motion.rememberMotion
import me.meeshy.ui.theme.MeeshySpacing

internal const val OUR_CIRCLE_WHERE_TAG = "our.circle.where"

private val MINI_MAP_HEIGHT = 148.dp
private const val MOTION_TICK_MS = 15_000L

/**
 * La mini-carte de « Notre cercle » (#23522, iso #23520, web #23521) : où est la personne, et comment elle se déplace.
 * Elle relit les magasins déjà tenus, cache d'abord : les positions partagées ([SharedLocationsMapViewModel], le même que
 * « Où il est ») et le mode des Sangs ([rememberMotion]). Le toucher ouvre la carte posée sur la personne.
 */
@Composable
internal fun OurCircleWhereSection(
    userId: String,
    displayName: String,
    mapModel: SharedLocationsMapViewModel = hiltViewModel(),
) {
    val pins by mapModel.pins.collectAsStateWithLifecycle()
    val updatedAt by mapModel.updatedAt.collectAsStateWithLifecycle()
    LaunchedEffect(userId) { mapModel.ensure(userId) }
    val blood = rememberMotion(userId)
    val now by rememberMotionClock()
    val where = LinkWhere.of(pins.firstOrNull { it.userId == userId }, updatedAt[userId], blood, now)
    var isOpen by rememberSaveable(userId) { mutableStateOf(false) }
    OurCircleWhereContent(where = where, displayName = displayName, onOpen = { isOpen = true })
    if (isOpen) LocationMapDialog(focusUserId = userId, displayName = displayName, onClose = { isOpen = false })
}

/** La section elle-même : ABSENTE sans position servie, jamais vide ni grisée. */
@Composable
internal fun OurCircleWhereContent(where: LinkWhere?, displayName: String, onOpen: () -> Unit) {
    val served = where ?: return
    Column(
        modifier = Modifier.fillMaxWidth().testTag(OUR_CIRCLE_WHERE_TAG),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        SectionHeading(stringResource(R.string.fiche_section_where))
        ProfileWhereHero(
            title = displayName,
            point = served.point,
            atMillis = served.atMillis,
            onTap = onOpen,
            motion = served.motion?.let { whereMotionLabel(it) },
            height = MINI_MAP_HEIGHT,
        )
    }
}

@Composable
private fun whereMotionLabel(motion: LinkWhereMotion): ProfileWhereMotionLabel? = when (motion) {
    is LinkWhereMotion.Blood -> ProfileWhereMotionLabel(motion.state.mode.glyph(), motionSinceText(motion.state))
    is LinkWhereMotion.Shared -> sharedMotionLabel(motion)
}

@Composable
private fun sharedMotionLabel(motion: LinkWhereMotion.Shared): ProfileWhereMotionLabel? {
    val icon = motionIcon(motion.motion) ?: return null
    val word = motionRes(motion.motion) ?: return null
    return ProfileWhereMotionLabel(icon, stringResource(word))
}

/** L'horloge de la section : le déplacement d'un partage cesse d'être dit cinq minutes après sa position. */
@Composable
private fun rememberMotionClock(): State<Long> = produceState(initialValue = System.currentTimeMillis()) {
    while (true) {
        delay(MOTION_TICK_MS)
        value = System.currentTimeMillis()
    }
}
