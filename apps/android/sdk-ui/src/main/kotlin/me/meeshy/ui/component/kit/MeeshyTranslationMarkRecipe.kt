package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable

/**
 * Les densités (K51) : le glyphe seul devant un aperçu, la ligne sous un texte, la légende de verre sur un média, et
 * l'action, réduite au glyphe et à son verbe, là où la place manque (le pied d'une bulle, d'un commentaire).
 */
public enum class MeeshyTranslationMarkDensity { Icon, Line, Legend, Action }

/** Les trois modes : la traduction est servie, l'original est servi, ou l'annonce d'avant l'envoi. */
public enum class MeeshyTranslationMarkMode { Translated, Original, Announce }

/**
 * Ce qui arrive à la version que le geste promet (#26426) : elle est à un geste, en route ([Pending.progress] : 0..1 quand
 * le moteur la mesure), elle attend le réseau, elle a échoué et se retente, ou elle n'aboutira pas.
 */
@Immutable
public sealed interface MeeshyTranslationMarkStatus {
    public data object Ready : MeeshyTranslationMarkStatus

    @Immutable
    public data class Pending(val progress: Float? = null) : MeeshyTranslationMarkStatus
    public data object Waiting : MeeshyTranslationMarkStatus
    public data object Failed : MeeshyTranslationMarkStatus
    public data object Unavailable : MeeshyTranslationMarkStatus
}

/** Le signe devant le verbe ; [Ring] est l'anneau du kit (K09). */
public enum class MeeshyTranslationMarkGlyph { Translate, Ring, Offline, Retry, Blocked }

/** L'encre d'un signe ou d'un verbe : la teinte de l'hôte, l'encre atténuée, l'encre entière du texte, celle d'un échec. */
public enum class MeeshyTranslationMarkInk { Accent, Muted, Full, Failure }

@Immutable
public data class MeeshyTranslationMarkValues(
    val glyphSizeDp: Float,
    val textSizeSp: Float,
    val mentionWeight: Int,
    val toggleWeight: Int,
    val separatorSpacingDp: Float,
    val tapTargetDp: Float,
    val showsMention: Boolean,
    val showsToggle: Boolean,
    val showsSeparator: Boolean,
    val wrapsToggle: Boolean,
    val glyph: MeeshyTranslationMarkGlyph,
    /** Le petit signe posé contre un drapeau, où aucun verbe ne l'explique ; `null` : le drapeau suffit. */
    val flagSign: MeeshyTranslationMarkGlyph?,
    val glyphInk: MeeshyTranslationMarkInk,
    val toggleInk: MeeshyTranslationMarkInk,
    /** Ce que l'anneau montre : la part mesurée ; `null`, il tourne. Sous mouvement réduit, sans mesure, un arc fixe. */
    val ringFraction: Float?,
    val toggleScale: Float,
    val toggleInkOpacity: Float,
    val acceptsToggle: Boolean,
    val crossfadeMillis: Int,
) {
    val glyphIsMuted: Boolean get() = glyphInk == MeeshyTranslationMarkInk.Muted
}

/**
 * **La recette de K51 en VALEURS** : mesures, graisses, bascule, fondu. Aucune couleur, aucun état : l'hôte remet
 * `isShowingOriginal`, la marque annonce ce que l'hôte rend et ne résout rien. Miroir de `MeeshyTranslationMarkRecipe` (iOS).
 */
public object MeeshyTranslationMarkRecipe {
    /** En deçà de cette largeur, le point s'en va et la bascule passe sous la mention. */
    public const val NARROW_WIDTH_DP: Float = 320f
    public const val PRESSED_SCALE: Float = 0.94f
    public const val PRESSED_INK_OPACITY: Float = 0.62f

    /** Le drapeau qui tient lieu de verbe (#26779) et le petit signe posé contre lui. */
    public const val FLAG_SIZE_SP: Float = 16f
    public const val FLAG_SIGN_SIZE_DP: Float = 12f
    private const val CROSSFADE_MILLIS: Int = 200

    @Suppress("LongParameterList")
    public fun resolve(
        density: MeeshyTranslationMarkDensity,
        mode: MeeshyTranslationMarkMode,
        hasToggle: Boolean,
        isPressed: Boolean,
        status: MeeshyTranslationMarkStatus,
        widthDp: Float,
        reduceMotion: Boolean,
    ): MeeshyTranslationMarkValues {
        val showsToggle = hasToggle && mode != MeeshyTranslationMarkMode.Announce && density != MeeshyTranslationMarkDensity.Icon
        val isAction = density == MeeshyTranslationMarkDensity.Action
        val wraps = showsToggle && !isAction && widthDp < NARROW_WIDTH_DP
        val look = lookOf(status, mutesRestingGlyph = mode == MeeshyTranslationMarkMode.Original && !isAction)
        return MeeshyTranslationMarkValues(
            glyphSizeDp = 16f,
            textSizeSp = if (mode == MeeshyTranslationMarkMode.Announce) 13f else 12.5f,
            mentionWeight = 400,
            toggleWeight = 700,
            separatorSpacingDp = 7f,
            tapTargetDp = 44f,
            showsMention = density != MeeshyTranslationMarkDensity.Icon && !isAction,
            showsToggle = showsToggle,
            showsSeparator = showsToggle && !isAction && !wraps,
            wrapsToggle = wraps,
            glyph = look.glyph,
            flagSign = flagSignOf(status),
            glyphInk = look.glyphInk,
            toggleInk = look.toggleInk,
            ringFraction = ringFraction(status, reduceMotion),
            toggleScale = if (showsToggle && isPressed) PRESSED_SCALE else 1f,
            toggleInkOpacity = if (showsToggle && isPressed) PRESSED_INK_OPACITY else 1f,
            acceptsToggle = showsToggle && look.acceptsTap,
            crossfadeMillis = if (reduceMotion) 0 else CROSSFADE_MILLIS,
        )
    }

    private class Look(
        val glyph: MeeshyTranslationMarkGlyph,
        val glyphInk: MeeshyTranslationMarkInk,
        val toggleInk: MeeshyTranslationMarkInk,
        val acceptsTap: Boolean,
    )

    /** Un état change de signe et d'encre ; il ne s'efface jamais à demi, ce qui se lirait « indisponible ». */
    private fun lookOf(status: MeeshyTranslationMarkStatus, mutesRestingGlyph: Boolean): Look = when (status) {
        MeeshyTranslationMarkStatus.Ready -> Look(
            MeeshyTranslationMarkGlyph.Translate,
            if (mutesRestingGlyph) MeeshyTranslationMarkInk.Muted else MeeshyTranslationMarkInk.Accent,
            MeeshyTranslationMarkInk.Accent, acceptsTap = true,
        )
        is MeeshyTranslationMarkStatus.Pending ->
            Look(MeeshyTranslationMarkGlyph.Ring, MeeshyTranslationMarkInk.Accent, MeeshyTranslationMarkInk.Full, acceptsTap = false)
        MeeshyTranslationMarkStatus.Waiting ->
            Look(MeeshyTranslationMarkGlyph.Offline, MeeshyTranslationMarkInk.Full, MeeshyTranslationMarkInk.Full, acceptsTap = false)
        MeeshyTranslationMarkStatus.Failed ->
            Look(MeeshyTranslationMarkGlyph.Retry, MeeshyTranslationMarkInk.Failure, MeeshyTranslationMarkInk.Failure, acceptsTap = true)
        MeeshyTranslationMarkStatus.Unavailable ->
            Look(MeeshyTranslationMarkGlyph.Translate, MeeshyTranslationMarkInk.Muted, MeeshyTranslationMarkInk.Full, acceptsTap = true)
    }

    /** Sans verbe, une langue indisponible ne peut pas garder le glyphe du repos : elle a son signe. */
    private fun flagSignOf(status: MeeshyTranslationMarkStatus): MeeshyTranslationMarkGlyph? = when (status) {
        MeeshyTranslationMarkStatus.Ready -> null
        is MeeshyTranslationMarkStatus.Pending -> MeeshyTranslationMarkGlyph.Ring
        MeeshyTranslationMarkStatus.Waiting -> MeeshyTranslationMarkGlyph.Offline
        MeeshyTranslationMarkStatus.Failed -> MeeshyTranslationMarkGlyph.Retry
        MeeshyTranslationMarkStatus.Unavailable -> MeeshyTranslationMarkGlyph.Blocked
    }

    private fun ringFraction(status: MeeshyTranslationMarkStatus, reduceMotion: Boolean): Float? = when {
        status !is MeeshyTranslationMarkStatus.Pending -> null
        else -> status.progress ?: MeeshyProgressRingRecipe.SWEEP_FRACTION.takeIf { reduceMotion }
    }

    /** Le mode se déduit du booléen de l'hôte ; `Announce` se passe explicitement. */
    public fun resolveMode(explicit: MeeshyTranslationMarkMode?, isShowingOriginal: Boolean): MeeshyTranslationMarkMode =
        explicit ?: if (isShowingOriginal) MeeshyTranslationMarkMode.Original else MeeshyTranslationMarkMode.Translated
}

/**
 * Les mots dits : le nom de langue est donné, déjà accordé, par l'hôte ; la marque ne le recompose jamais. Les gabarits
 * (« Traduit de %s ») viennent des ressources, passés par le composable.
 */
public class MeeshyTranslationMarkWords(
    private val translated: String,
    private val translatedFrom: (String) -> String,
    private val original: String,
    private val originalFrom: (String) -> String,
    private val showTranslation: String,
    private val showOriginal: String,
    private val valueOriginal: String,
    private val valueTranslated: String,
    private val seeIn: (String) -> String,
    /** « Traduction en cours… » */
    public val pending: String,
    /** « Transcription… » : ce qui se dit dans un vocal s'écrit d'abord. */
    public val transcribing: String,
    /** « Traduction de la voix… » : la voix traduite se fabrique en dernier. */
    public val voicing: String,
    /** « En attente du réseau » */
    public val waiting: String,
    /** « Réessayer » */
    public val retry: String,
    private val unavailableIn: (String) -> String,
    private val listenIn: (String) -> String,
    /** « Écouter l'original » : sous un vocal, le geste rend une voix (#26429). */
    public val listenOriginal: String,
) {
    /** « Écouter en français » : le verbe d'une voix traduite. */
    public fun listen(languageName: String): String = listenIn(languageName)

    /** « Indisponible en français ». */
    public fun unavailable(languageName: String): String = unavailableIn(languageName)

    /** « Voir en français » : le verbe quand la langue proposée est connue. */
    public fun see(languageName: String): String = seeIn(languageName)

    /** « Traduit de l'italien » / « Original en italien » ; sans langue : « Traduit » / « Original ». */
    public fun mention(mode: MeeshyTranslationMarkMode, languageName: String?): String {
        val name = languageName.orEmpty()
        return when {
            mode == MeeshyTranslationMarkMode.Original -> if (name.isEmpty()) original else originalFrom(name)
            name.isEmpty() -> translated
            else -> translatedFrom(name)
        }
    }

    /** Le verbe de la bascule : l'original quand la traduction est servie, et inversement. */
    public fun toggle(mode: MeeshyTranslationMarkMode): String =
        if (mode == MeeshyTranslationMarkMode.Original) showTranslation else showOriginal

    /** La valeur du bouton : ce qui est affiché en ce moment. */
    public fun toggleValue(mode: MeeshyTranslationMarkMode): String =
        if (mode == MeeshyTranslationMarkMode.Original) valueOriginal else valueTranslated
}
