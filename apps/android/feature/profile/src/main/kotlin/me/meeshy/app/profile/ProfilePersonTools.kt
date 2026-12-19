package me.meeshy.app.profile

import androidx.compose.runtime.Composable
import me.meeshy.ui.component.battery.BatteryPersonSection
import me.meeshy.ui.component.battery.BatteryPersonSurface
import me.meeshy.ui.component.blooddistance.BloodDistancePersonLine
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSection
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSurface
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSection
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSurface
import me.meeshy.ui.component.fall.FallPersonSection
import me.meeshy.ui.component.fall.FallPersonSurface
import me.meeshy.ui.component.inactivity.InactivityPersonSection
import me.meeshy.ui.component.inactivity.InactivityPersonSurface
import me.meeshy.ui.component.localtime.LocalTimePersonLine
import me.meeshy.ui.component.motion.MotionPersonSection
import me.meeshy.ui.component.motion.MotionPersonSurface
import me.meeshy.ui.component.phonecall.PhoneCallPersonSection
import me.meeshy.ui.component.phonecall.PhoneCallPersonSurface
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSection
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSurface
import me.meeshy.ui.component.sleep.SleepPersonSection
import me.meeshy.ui.component.sleep.SleepPersonSurface
import me.meeshy.ui.component.unwell.UnwellPersonSection
import me.meeshy.ui.component.unwell.UnwellPersonSurface

/** Un outil de la personne sur sa fiche : un état qu'elle partage, et le plus souvent l'interrupteur qui le partage. */
internal enum class ProfilePersonTool {
    FALL,
    UNWELL,
    DAILY_ACTIVITY,
    INACTIVITY,
    PHONE_CALL,
    CALL_AVAILABILITY,
    LOCAL_TIME,
    SLEEP,
    MOTION,
    BLOOD_DISTANCE,
    BATTERY,
    PHONE_REACHABILITY,
}

/**
 * La face de chaque outil (#21930), iso iOS : la Vitrine ne lit que les épisodes en direct, chacun muet hors épisode ;
 * la face Actions porte tous les outils dans l'ordre de `ProfilePhoneSection` (`ProfileActionsPartContent.swift`).
 * Les interrupteurs de partage n'empilent plus leurs lignes en tête de la Vitrine.
 */
internal object ProfilePersonTools {
    val VITRINE: List<ProfilePersonTool> = listOf(ProfilePersonTool.BATTERY, ProfilePersonTool.PHONE_REACHABILITY)
    val ACTIONS: List<ProfilePersonTool> = ProfilePersonTool.entries.toList()
}

/** Le rendu d'un outil ; chacun se tait de lui-même hors épisode servi et hors lien qui l'ouvre. */
@Composable
internal fun ProfilePersonToolSection(tool: ProfilePersonTool, userId: String, name: String) {
    when (tool) {
        ProfilePersonTool.FALL -> FallPersonSection(userId = userId, name = name, surface = FallPersonSurface.PROFILE)
        ProfilePersonTool.UNWELL -> UnwellPersonSection(userId = userId, name = name, surface = UnwellPersonSurface.PROFILE)
        ProfilePersonTool.DAILY_ACTIVITY ->
            DailyActivityPersonSection(userId = userId, name = name, surface = DailyActivityPersonSurface.PROFILE)
        ProfilePersonTool.INACTIVITY ->
            InactivityPersonSection(userId = userId, name = name, surface = InactivityPersonSurface.PROFILE)
        ProfilePersonTool.PHONE_CALL -> PhoneCallPersonSection(userId = userId, name = name, surface = PhoneCallPersonSurface.PROFILE)
        ProfilePersonTool.CALL_AVAILABILITY ->
            CallAvailabilityPersonSection(userId = userId, name = name, surface = CallAvailabilityPersonSurface.PROFILE)
        ProfilePersonTool.LOCAL_TIME -> LocalTimePersonLine(userId = userId)
        ProfilePersonTool.SLEEP -> SleepPersonSection(userId = userId, name = name, surface = SleepPersonSurface.PROFILE)
        ProfilePersonTool.MOTION -> MotionPersonSection(userId = userId, name = name, surface = MotionPersonSurface.PROFILE)
        ProfilePersonTool.BLOOD_DISTANCE -> BloodDistancePersonLine(userId = userId, name = name)
        ProfilePersonTool.BATTERY -> BatteryPersonSection(userId = userId, name = name, surface = BatteryPersonSurface.PROFILE)
        ProfilePersonTool.PHONE_REACHABILITY ->
            PhoneReachabilityPersonSection(userId = userId, name = name, surface = PhoneReachabilityPersonSurface.PROFILE)
    }
}
