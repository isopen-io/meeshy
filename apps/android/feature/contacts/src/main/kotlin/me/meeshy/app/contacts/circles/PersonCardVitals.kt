package me.meeshy.app.contacts.circles

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.flowOf
import me.meeshy.app.contacts.lastSeenAge
import me.meeshy.app.contacts.lastSeenText
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.PresenceLabels
import me.meeshy.sdk.model.dailyactivity.DailyActivityPresentation
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.UnifiedMapCardVital
import me.meeshy.sdk.model.relation.UnifiedMapCardVitalTone
import me.meeshy.sdk.model.relation.UnifiedMapCardVitals
import me.meeshy.sdk.model.relation.UnifiedMapPinUnwell
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.callavailability.callAvailabilityClock
import me.meeshy.ui.component.callavailability.rememberCallAvailability
import me.meeshy.ui.component.dailyactivity.rememberDailyActivity
import me.meeshy.ui.component.unwell.rememberUnwell
import me.meeshy.ui.component.unwell.unwellClock
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/**
 * LA VIE SERVIE D'UNE PERSONNE (#25270), iso `UnifiedMapScreenModel.liveVitals` (iOS, #25267) : chaque source déjà servie
 * de l'app, réunie — malaise, dispo pour un appel, pas du jour, présence. Aucun relevé de plus, aucune requête ; absentes
 * (aperçus, témoins), rien n'est montré.
 */
@Composable
internal fun rememberCardVitals(userId: String): UnifiedMapCardVitals {
    val presenceStore = LocalPresenceStore.current
    val presenceFlow = remember(presenceStore, userId) { presenceStore?.entryOf(userId) ?: flowOf(null) }
    val presence by presenceFlow.collectAsStateWithLifecycle(initialValue = null)
    return UnifiedMapCardVitals(
        unwell = rememberUnwell(userId),
        callAvailability = rememberCallAvailability(userId),
        activity = rememberDailyActivity(userId),
        presence = presence,
    )
}

/** Un signal tel que la plaque le montre (glyphe + valeur courte) et tel que la voix le dit (la phrase entière). */
internal data class VitalWords(val glyph: ImageVector, val shown: String, val spoken: String, val tone: UnifiedMapCardVitalTone)

/** Les signaux à montrer, dans leur ordre, chacun avec ses mots ; un signal que la langue ne sait pas dire est tu. */
@Composable
internal fun vitalWords(vitals: List<UnifiedMapCardVital>, nowMillis: Long): List<VitalWords> =
    vitals.mapNotNull { vitalWordsOf(it, nowMillis) }

@Composable
private fun vitalWordsOf(vital: UnifiedMapCardVital, nowMillis: Long): VitalWords? = when (vital) {
    is UnifiedMapCardVital.Unwell -> unwellWords(vital)
    is UnifiedMapCardVital.CallAvailable -> callWords(vital)
    is UnifiedMapCardVital.Steps -> stepsWords(vital)
    is UnifiedMapCardVital.LastSeen -> lastSeenWords(vital, nowMillis)
}

@Composable
private fun unwellWords(vital: UnifiedMapCardVital.Unwell): VitalWords {
    val clock = unwellClock(vital.sinceMillis)
    return VitalWords(
        glyph = MeeshyIcons.Heart,
        shown = stringResource(R.string.unified_map_card_vital_unwell_since, clock),
        spoken = stringResource(UiR.string.unwell_since, clock),
        tone = vital.tone,
    )
}

@Composable
private fun callWords(vital: UnifiedMapCardVital.CallAvailable): VitalWords {
    val clock = callAvailabilityClock(vital.untilMillis)
    return VitalWords(
        glyph = MeeshyIcons.Call,
        shown = stringResource(R.string.unified_map_card_vital_call_until, clock),
        spoken = stringResource(UiR.string.call_availability_until, clock),
        tone = vital.tone,
    )
}

@Composable
private fun stepsWords(vital: UnifiedMapCardVital.Steps): VitalWords {
    val locale = LocalConfiguration.current.locales[0]
    val steps = remember(vital.count, locale) { DailyActivityPresentation.steps(vital.count, locale) }
    return VitalWords(
        glyph = MeeshyIcons.Walking,
        shown = stringResource(R.string.unified_map_card_vital_steps, steps),
        spoken = stringResource(UiR.string.daily_activity_today, steps),
        tone = vital.tone,
    )
}

/** « il y a 12 min » écrit, « Vu il y a 12 min » dit : les mots de la ligne d'ami. */
@Composable
private fun lastSeenWords(vital: UnifiedMapCardVital.LastSeen, nowMillis: Long): VitalWords? {
    val since = PresenceLabels.lastSeen(vital.atMillis, nowMillis)
    val shown = lastSeenAge(since)
    val spoken = lastSeenText(since)
    if (shown == null || spoken == null) return null
    return VitalWords(glyph = MeeshyIcons.Schedule, shown = shown, spoken = spoken, tone = vital.tone)
}

@Composable
private fun toneColor(tone: UnifiedMapCardVitalTone): Color = when (tone) {
    UnifiedMapCardVitalTone.ALERT -> MeeshyTheme.tokens.warning
    UnifiedMapCardVitalTone.SUCCESS -> MeeshyTheme.tokens.success
    UnifiedMapCardVitalTone.NEUTRAL -> MeeshyTheme.tokens.textSecondary
}

/**
 * LA LIGNE DES SIGNAUX DE LA PLAQUE (#25270), iso `vitalsLine` (iOS, #25267) : le malaise en tête et en couleur d'alerte,
 * puis la dispo pour un appel, les pas du jour et la dernière présence — chacun son glyphe et une valeur courte. Muette :
 * la voix de la fiche dit les phrases entières. Sans signal, la ligne ne se monte pas.
 */
@Composable
internal fun PersonCardVitalsLine(words: List<VitalWords>) {
    if (words.isEmpty()) return
    Row(
        modifier = Modifier.testTag(PersonCardTags.VITALS).clearAndSetSemantics {},
        horizontalArrangement = Arrangement.spacedBy(VITAL_GAP_DP.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        words.forEach { word ->
            val color = toneColor(word.tone)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(VITAL_GLYPH_GAP_DP.dp)) {
                Icon(word.glyph, contentDescription = null, tint = color, modifier = Modifier.size(VITAL_GLYPH_DP.dp))
                Text(
                    text = word.shown,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = color,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * LE MALAISE SUR L'ÉPINGLE (#25270), iso `LocationMapPinUnwellMark` (iOS, #25267) : au-dessus de l'avatar, le cœur d'alerte —
 * rien sans état servi, rien sous un cercle qui ne l'ouvre pas (Sang), rien passé l'expiration. Muet : la fiche le dit en entier.
 */
@Composable
internal fun LocationMapPinUnwellMark(userId: String, circle: SharedLocationCircle?, nowMillis: Long, modifier: Modifier = Modifier) {
    val state = rememberUnwell(userId)
    if (!UnifiedMapPinUnwell.shows(state, circle, nowMillis)) return
    Box(
        modifier
            .background(MeeshyTheme.tokens.warning, CircleShape)
            .padding(UNWELL_MARK_PADDING_DP.dp)
            .clearAndSetSemantics {}
            .testTag(PersonCardTags.PIN_UNWELL),
        contentAlignment = Alignment.Center,
    ) {
        Icon(MeeshyIcons.HeartFilled, contentDescription = null, tint = Color.White, modifier = Modifier.size(UNWELL_MARK_GLYPH_DP.dp))
    }
}

private const val VITAL_GAP_DP = 10
private const val VITAL_GLYPH_GAP_DP = 4
private const val VITAL_GLYPH_DP = 14
private const val UNWELL_MARK_PADDING_DP = 3
private const val UNWELL_MARK_GLYPH_DP = 12
