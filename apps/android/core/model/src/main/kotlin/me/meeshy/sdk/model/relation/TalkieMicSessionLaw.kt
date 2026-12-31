package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.call.CallAudioRouteKind

/**
 * Mon micro et les voix reçues, en même temps (#20583) — miroir de `TalkieMicSessionLaw` (iOS). Sur une sortie que le
 * micro du téléphone entend (haut-parleur, écouteur), la voix reçue se tait tant que mon micro talkie est ouvert, sans
 * quoi il la renverrait à son expéditeur ; son onde continue de se voir, et elle se réentend dès que le micro se ferme.
 */
public object TalkieMicSessionLaw {
    /** [output] : la sortie qui joue la voix ; `null`, route inconnue ou en cours de changement, compte comme le haut-parleur. */
    public fun incomingAudible(micOpen: Boolean, output: CallAudioRouteKind?): Boolean =
        !micOpen || output?.isExternal == true
}
