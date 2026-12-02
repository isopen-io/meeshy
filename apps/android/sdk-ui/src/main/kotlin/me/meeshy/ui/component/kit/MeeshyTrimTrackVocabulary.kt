package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

/**
 * Les mots que la piste de coupe ne choisit pas : l'hôte les passe, déjà traduits. Le nom du groupe, des trois éléments
 * réglables et l'indication des poignées. Pendant iOS : `MeeshyTrimTrackNames`.
 */
@Immutable
public data class MeeshyTrimTrackNames(
    public val track: String,
    public val start: String,
    public val end: String,
    public val playhead: String,
    public val precisionHint: String,
)

/** La partie de la piste qu'un geste ou une commande tient. `rawValue` est celui des vecteurs partagés. */
public enum class MeeshyTrimTrackPart(public val rawValue: String) {
    Start("start"),
    End("end"),
    Playhead("playhead"),
    ;

    public companion object {
        public fun fromRawValue(rawValue: String): MeeshyTrimTrackPart = entries.first { it.rawValue == rawValue }
    }
}

/** Le style d'un temps que l'hôte formate : l'horloge du relevé, le millième de la précision, la phrase du lecteur d'écran. */
public enum class MeeshyTrimTrackTimeStyle { Clock, Precise, Spoken }

/**
 * Ce que la plage désigne : ce qu'on garde (l'extérieur est voilé), ou ce qu'on retire (l'intérieur est voilé, les poignées
 * prennent la couleur d'erreur).
 */
public enum class MeeshyTrimTrackSelection(public val rawValue: String) {
    Kept("kept"),
    Removed("removed"),
    ;

    public companion object {
        public fun fromRawValue(rawValue: String): MeeshyTrimTrackSelection = entries.first { it.rawValue == rawValue }
    }
}

/** La hauteur de la piste : l'onde seule, ou des vignettes avec l'onde dessous. */
public enum class MeeshyTrimTrackHeight { Regular, Tall }

/** Le réglage à la milliseconde : une loupe par appui long, ou rien. */
public enum class MeeshyTrimTrackPrecision { Loupe, None }

/** Le retour tactile : standard, ou aucun. */
public enum class MeeshyTrimTrackHaptic(public val rawValue: String) {
    Standard("standard"),
    None("none"),
    ;

    public companion object {
        public fun fromRawValue(rawValue: String): MeeshyTrimTrackHaptic = entries.first { it.rawValue == rawValue }
    }
}

/** Où une poignée s'est arrêtée : au plancher (durée minimale), au plafond (durée maximale) ou au bord de la source. */
public enum class MeeshyTrimTrackStop(public val rawValue: String) {
    Floor("floor"),
    Ceiling("ceiling"),
    Edge("edge"),
}

/** Le retour tactile que la piste demande : `Light` à la pose de la tête et à l'arrivée en butée, `Medium` à l'entrée en précision. */
public enum class MeeshyTrimTrackHapticKind(public val rawValue: String) {
    Light("light"),
    Medium("medium"),
    ;

    public companion object {
        public fun fromRawValue(rawValue: String): MeeshyTrimTrackHapticKind = entries.first { it.rawValue == rawValue }
    }
}

/**
 * Une commande au clavier : les flèches valent `step`, avec Maj 0,01 s ; Page préc. / suiv. une seconde ; Début / Fin les
 * butées. Le temps ne se met pas en miroir : → va toujours plus tard.
 */
public enum class MeeshyTrimTrackCommand(public val rawValue: String) {
    ArrowLeft("arrowLeft"),
    ArrowRight("arrowRight"),
    FineLeft("fineLeft"),
    FineRight("fineRight"),
    PageDown("pageDown"),
    PageUp("pageUp"),
    Home("home"),
    End("end"),
    ;

    public companion object {
        public fun fromRawValue(rawValue: String): MeeshyTrimTrackCommand = entries.first { it.rawValue == rawValue }
    }
}

/** Ce qu'un geste ou une commande demande, dans l'ordre : dire à l'hôte qu'on édite, poser la plage, poser la tête, jouer le tic. */
public sealed interface MeeshyTrimTrackEffect {
    public data class Editing(public val part: MeeshyTrimTrackPart, public val isEditing: Boolean) : MeeshyTrimTrackEffect

    public data class Range(public val range: ClosedFloatingPointRange<Double>) : MeeshyTrimTrackEffect

    public data class Seek(public val time: Double) : MeeshyTrimTrackEffect

    public data class Haptic(public val kind: MeeshyTrimTrackHapticKind) : MeeshyTrimTrackEffect
}

/** La plage et la tête ensemble : le résultat d'un ajustement. */
public data class MeeshyTrimTrackPosition(public val range: ClosedFloatingPointRange<Double>, public val playhead: Double)

/** Ce qu'un pas de glissé rend : les effets à jouer, et si la poignée est maintenant à une butée (pour ne tiquer qu'une fois par arrivée). */
public data class MeeshyTrimTrackStep(public val effects: List<MeeshyTrimTrackEffect>, public val isAtStop: Boolean)
