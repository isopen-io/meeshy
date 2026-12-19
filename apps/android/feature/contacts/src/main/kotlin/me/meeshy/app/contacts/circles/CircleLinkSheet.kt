package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.CirclePerson
import me.meeshy.sdk.model.relation.CirclePersonSetting
import me.meeshy.sdk.model.relation.CircleProgressSummary
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.RelationReceptionSetting
import me.meeshy.sdk.model.relation.RelationsConfig
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.battery.BatteryPersonSection
import me.meeshy.ui.component.battery.BatteryPersonSurface
import me.meeshy.ui.component.fall.FallPersonSection
import me.meeshy.ui.component.fall.FallPersonSurface
import me.meeshy.ui.component.inactivity.InactivityPersonSection
import me.meeshy.ui.component.inactivity.InactivityPersonSurface
import me.meeshy.ui.component.phonecall.PhoneCallPersonSection
import me.meeshy.ui.component.phonecall.PhoneCallPersonSurface
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSection
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSurface
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.component.circles.levelIcon
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.circles.summaryText
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.sleep.SleepPersonSection
import me.meeshy.ui.component.sleep.SleepPersonSurface
import me.meeshy.ui.component.motion.MotionPersonSection
import me.meeshy.ui.component.motion.MotionPersonSurface
import me.meeshy.ui.component.blooddistance.BloodDistancePersonLine
import me.meeshy.ui.component.unwell.UnwellPersonSection
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSection
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSurface
import me.meeshy.ui.component.unwell.UnwellPersonSurface
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSection
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSurface
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * Les réglages PAR PERSONNE — blocage du Bring, talkie, écoute, position, selon ce que le cercle ouvre
 * ([CirclePersonSetting]) — arrivent chacun avec son lot du jalon 2 (`PUT /relations/:userId/settings`, #14229).
 * « Bloquer ses Bring » (#16617), « Couper son talkie » (#16675) et « Ce que j'écoute » (#16836) sont ACTIFS
 * ([CircleReceptionBlockToggle]). Tant qu'un réglage n'est pas
 * livré, la fiche le MONTRE désactivé et DIT pourquoi :
 * ni cachés (on chercherait où ils sont), ni simulés (un interrupteur sans effet est un mensonge). Miroir du drapeau iOS
 * `circle_person_settings`, fermé.
 */
internal const val CIRCLE_PERSON_SETTINGS_ENABLED = false

/** La fiche d'un lien (#13938) — iso `CircleLinkSheet.swift` : la personne, son niveau, ce qui manque, ses réglages. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CircleLinkSheet(
    link: RelationLink,
    person: CirclePerson?,
    config: RelationsConfig?,
    onDismiss: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    val name = person?.name?.takeIf { it.isNotBlank() } ?: "?"
    val level = link.effectiveLevel
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = tokens.backgroundPrimary,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(
                modifier = Modifier.semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MeeshyAvatar(
                    name = name,
                    size = 56.dp,
                    containerColor = hexColor(DynamicColorGenerator.colorForName(link.userId)),
                    presence = rememberPresence(link.userId),
                    imageUrl = person?.avatarUrl,
                )
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(text = name, style = MaterialTheme.typography.titleMedium, color = tokens.textPrimary)
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(text = levelIcon(level, config), modifier = Modifier.clearAndSetSemantics {})
                        Text(
                            text = levelTitle(level, config),
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = level.tint(),
                        )
                    }
                }
            }
            summaryText(CircleProgressSummary.of(link), config)?.let {
                Text(text = it, style = MaterialTheme.typography.bodyMedium, color = tokens.textSecondary)
            }
            Text(
                text = stringResource(R.string.circles_sheet_settings_title),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            val settings = CirclePersonSetting.offered(level)
            if (settings.isEmpty()) {
                Text(
                    text = stringResource(R.string.circles_sheet_settings_none),
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.textMuted,
                )
            } else {
                if (!CIRCLE_PERSON_SETTINGS_ENABLED && settings.any { it.personSwitch == null }) {
                    Text(
                        text = stringResource(R.string.circles_sheet_settings_unavailable),
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.textMuted,
                    )
                }
                settings.forEach { setting ->
                    val personSwitch = setting.personSwitch
                    if (personSwitch != null) {
                        CircleReceptionBlockToggle(
                            userId = link.userId,
                            personSwitch = personSwitch,
                            title = stringResource(setting.titleRes()),
                            detail = setting.detailRes()?.let { stringResource(it) },
                        )
                    } else {
                        SettingRow(stringResource(setting.titleRes()))
                    }
                }
            }
            // La batterie (#14147) : ce que je partage à cette personne, et son état quand elle est en épisode.
            BatteryPersonSection(
                userId = link.userId,
                name = name,
                surface = BatteryPersonSurface.PERSON_FICHE,
            )
            // Le téléphone injoignable (#18737) : son état, et « Prévenir X si mon téléphone est injoignable ».
            PhoneReachabilityPersonSection(
                userId = link.userId,
                name = name,
                surface = PhoneReachabilityPersonSurface.PERSON_FICHE,
            )
            // La chute détectée (#18748) : son épisode, et « Prévenir X si ma montre détecte une chute ».
            FallPersonSection(
                userId = link.userId,
                name = name,
                surface = FallPersonSurface.PERSON_FICHE,
            )
            // La vérification d'inactivité (#18738) : son alerte, et « Prévenir X si je ne réponds pas ».
            InactivityPersonSection(
                userId = link.userId,
                name = name,
                surface = InactivityPersonSurface.PERSON_FICHE,
            )
            // En appel (#18753) : son état, et « Montrer à X que je suis en appel ».
            PhoneCallPersonSection(
                userId = link.userId,
                name = name,
                surface = PhoneCallPersonSurface.PERSON_FICHE,
            )
            // Son sommeil (#18740) : son état, et « Partager mon sommeil avec X », jamais pré-coché.
            SleepPersonSection(
                userId = link.userId,
                name = name,
                surface = SleepPersonSurface.PERSON_FICHE,
            )
            // Son malaise (#18749) : son état, et « Prévenir X si je ne me sens pas bien » au Sang, coché sous l'accord global.
            UnwellPersonSection(
                userId = link.userId,
                name = name,
                surface = UnwellPersonSurface.PERSON_FICHE,
            )
            // Dispo pour un appel (#18743) : son statut, et « Lui montrer quand je suis dispo pour un appel » dès Ami, coché par défaut.
            CallAvailabilityPersonSection(
                userId = link.userId,
                name = name,
                surface = CallAvailabilityPersonSurface.PERSON_FICHE,
            )
            // Ses pas du jour (#18750) : son état, et « Partager mes pas du jour avec X » au Sang, coché sous l'accord global.
            DailyActivityPersonSection(
                userId = link.userId,
                name = name,
                surface = DailyActivityPersonSurface.PERSON_FICHE,
            )
            // Son mode de déplacement (#18742) : son état, et « Partager mon mode de déplacement avec X » au Sang, jamais pré-coché.
            MotionPersonSection(
                userId = link.userId,
                name = name,
                surface = MotionPersonSurface.PERSON_FICHE,
            )
            // Sa distance (#18752) : « à 3,2 km » quand nos deux positions se partagent ; aucun réglage propre.
            BloodDistancePersonLine(userId = link.userId, name = name)
            Spacer(Modifier.heightIn(min = 16.dp))
        }
    }
}

private fun CirclePersonSetting.titleRes(): Int = when (this) {
    CirclePersonSetting.BLOCK_BRING -> RelationReceptionSetting.BRING.titleRes()
    CirclePersonSetting.TALKIE -> RelationReceptionSetting.TALKIE.titleRes()
    CirclePersonSetting.TOGETHER -> RelationReceptionSetting.TOGETHER.titleRes()
    CirclePersonSetting.LISTENING -> R.string.circles_settings_listening
    CirclePersonSetting.LIVE_LOCATION -> R.string.circles_settings_location
}

private fun CirclePersonSetting.detailRes(): Int? = reception?.detailRes()

@Composable
private fun SettingRow(title: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.bodyLarge,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.weight(1f),
        )
        Switch(checked = false, onCheckedChange = null, enabled = CIRCLE_PERSON_SETTINGS_ENABLED)
    }
}
