package me.meeshy.ui.component.sharing

import androidx.compose.runtime.Composable
import me.meeshy.ui.component.battery.BatterySharingSwitch
import me.meeshy.ui.component.callavailability.CallAvailabilitySelfSection
import me.meeshy.ui.component.dailyactivity.DailyActivitySelfSection
import me.meeshy.ui.component.fall.FallSelfNotice
import me.meeshy.ui.component.inactivity.InactivityDelaySetting
import me.meeshy.ui.component.localtime.LocalTimeSharingSwitch
import me.meeshy.ui.component.motion.MotionSharingSection
import me.meeshy.ui.component.phonecall.PhoneCallSharingSwitch
import me.meeshy.ui.component.phonereachability.PhoneReachabilitySharingSwitch
import me.meeshy.ui.component.sleep.SleepSharingSection
import me.meeshy.ui.component.unwell.UnwellSelfSection

/**
 * CE QUI PART AVEC MA POSITION (#21574, iso `UnifiedMapLocationSettingsSheet` d'iOS, #21561) : les réglages que je
 * partage avec mes proches, dans l'ordre de mon profil. UNE source, montée par mon profil et par la roue de ma fiche sur
 * la carte : aucun des deux ne les redessine. Chaque section lit sa propre passerelle et se tait sans elle.
 */
@Composable
fun OwnSharingSettings() {
    // Partager ma batterie, pour tous (#14147) : la coupure globale, côté émetteur.
    BatterySharingSwitch()
    // Prévenir mes Proches si mon téléphone est injoignable (#18737).
    PhoneReachabilitySharingSwitch()
    // Vérification d'inactivité (#18738) : 6 h / 12 h / 24 h / Désactivée.
    InactivityDelaySetting()
    // Montrer à mes Sangs que je suis en appel (#18753), collecte comprise.
    PhoneCallSharingSwitch()
    // Partager mon heure locale avec mes Amis (#18739).
    LocalTimeSharingSwitch()
    // Partager mon sommeil (#18740) : l'accord global, jamais coché d'avance, et la correction à la main.
    SleepSharingSection()
    // Partager mon mode de déplacement (#18742) : ce qui part, à qui, comment l'arrêter.
    MotionSharingSection()
    // Prévenir mes Sangs si je ne me sens pas bien (#18749) : le geste en un tap, et l'accord global.
    UnwellSelfSection()
    // Partager mes pas du jour (#18750) : l'accord global jamais coché d'avance.
    DailyActivitySelfSection()
    // Dispo pour un appel (#18743) : « 1 heure » ou « Ce soir » en un tap, puis « Plus dispo » ; le geste vaut accord.
    CallAvailabilitySelfSection()
    // Détection de chute (#18748) : elle n'existe pas sur Android, et la ligne le dit.
    FallSelfNotice()
}
