package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Les mots que la frise ne choisit pas : l'hôte les passe, déjà traduits. Le groupe, la règle réglable, les six pas d'une
 * piste, les deux poignées au clavier, le zoom nommé et l'invite muette (`null` ⇒ aucune invite). Miroir de
 * `MeeshyTimelineFriseNames` (iOS).
 */
@Immutable
public data class MeeshyTimelineFriseNames(
    val frise: String,
    val playhead: String,
    val earlier: String,
    val later: String,
    val entryEarlier: String,
    val entryLater: String,
    val exitEarlier: String,
    val exitLater: String,
    val start: String,
    val end: String,
    val zoomIn: String,
    val zoomOut: String,
    val zoomHint: String? = null,
)

/** Une image clé d'une piste, à son temps ABSOLU dans la scène. */
@Immutable
public data class MeeshyTimelineFriseKey(val id: String, val time: Double)

/** La hauteur dessinée d'une barre dans sa rangée de 48 dp : 34, ou 40 pour des vignettes. */
public enum class MeeshyTimelineFriseTrackHeight { Regular, Tall }

/**
 * Une piste : un objet de la scène et sa fenêtre d'apparition. Le contenu de sa barre, sa teinte et ses mots sont à
 * l'hôte ; [detail] complète la valeur lue par le lecteur d'écran (« 3 images clés », « verrouillée »).
 */
@Immutable
public data class MeeshyTimelineFriseTrack(
    val id: String,
    val name: String,
    val icon: ImageVector,
    val range: ClosedRange<Double>,
    val height: MeeshyTimelineFriseTrackHeight = MeeshyTimelineFriseTrackHeight.Regular,
    val isLocked: Boolean = false,
    val keyframes: List<MeeshyTimelineFriseKey> = emptyList(),
    val detail: String? = null,
)

/** Ce qu'un doigt, une commande ou le lecteur d'écran tient : la tête (sur la règle), la barre entière, ou l'une de ses poignées. */
public enum class MeeshyTimelineFrisePart { Playhead, Move, Start, End }

/** Le style d'un temps que l'hôte formate : un libellé de la règle, l'instant d'une accroche, la phrase du lecteur d'écran. */
public enum class MeeshyTimelineFriseTimeStyle { Ruler, Snap, Spoken }

public enum class MeeshyTimelineFriseSnapping { Standard, None }

public enum class MeeshyTimelineFriseHaptic { Standard, None }

/** Les six pas nommés d'une piste au lecteur d'écran, chacun de `step`. */
public enum class MeeshyTimelineFriseNudge {
    Earlier,
    Later,
    EntryEarlier,
    EntryLater,
    ExitEarlier,
    ExitLater,
    ;

    /** La partie que le pas déplace. */
    public val part: MeeshyTimelineFrisePart
        get() = when (this) {
            Earlier, Later -> MeeshyTimelineFrisePart.Move
            EntryEarlier, EntryLater -> MeeshyTimelineFrisePart.Start
            ExitEarlier, ExitLater -> MeeshyTimelineFrisePart.End
        }

    public val isLater: Boolean get() = this == Later || this == EntryLater || this == ExitLater

    public fun name(names: MeeshyTimelineFriseNames): String = when (this) {
        Earlier -> names.earlier
        Later -> names.later
        EntryEarlier -> names.entryEarlier
        EntryLater -> names.entryLater
        ExitEarlier -> names.exitEarlier
        ExitLater -> names.exitLater
    }
}

/**
 * Une commande au clavier : ← → valent `step`, Maj + ← → 0,1 s, Début et Fin les butées, Entrée ou Espace choisit, `+` `−`
 * `0` zooment. Le temps ne se met pas en miroir : → va toujours plus tard.
 */
public enum class MeeshyTimelineFriseCommand {
    ArrowLeft,
    ArrowRight,
    FineLeft,
    FineRight,
    Home,
    End,
    Choose,
    ZoomIn,
    ZoomOut,
    ZoomReset,
}

/** Le retour tactile que la frise demande : un seul, léger. */
public enum class MeeshyTimelineFriseHapticKind { Light }

/** Ce qu'un geste ou une commande demande, dans l'ordre où la vue le joue. */
public sealed interface MeeshyTimelineFriseEffect {
    public data class Editing(val part: MeeshyTimelineFrisePart, val isEditing: Boolean) : MeeshyTimelineFriseEffect

    public data class Select(val id: String, val time: Double?) : MeeshyTimelineFriseEffect

    public data class Seek(val time: Double) : MeeshyTimelineFriseEffect

    public data class Commit(val id: String, val range: ClosedRange<Double>, val part: MeeshyTimelineFrisePart) : MeeshyTimelineFriseEffect

    public data class Keyframe(val id: String, val key: String) : MeeshyTimelineFriseEffect

    public data class Announce(val id: String, val range: ClosedRange<Double>) : MeeshyTimelineFriseEffect

    public data class Haptic(val kind: MeeshyTimelineFriseHapticKind) : MeeshyTimelineFriseEffect
}

/** Un glissé aimanté : la fenêtre, et l'instant où le bord qui bouge s'est accroché (`null`, libre). */
@Immutable
public data class MeeshyTimelineFriseDrag(val range: ClosedRange<Double>, val snappedTime: Double?) {
    public val isSnapped: Boolean get() = snappedTime != null
}
