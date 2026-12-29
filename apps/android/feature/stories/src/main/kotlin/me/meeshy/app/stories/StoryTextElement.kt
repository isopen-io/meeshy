package me.meeshy.app.stories

import me.meeshy.sdk.model.StoryKeyframe
import me.meeshy.sdk.model.StoryTextEffect
import me.meeshy.sdk.model.StoryTextObject
import me.meeshy.sdk.model.scene.SceneObjectScalePolicy
import me.meeshy.sdk.model.scene.StoryElementTiming
import me.meeshy.sdk.model.scene.StoryTextBackground
import me.meeshy.sdk.model.scene.StoryTextBidi
import me.meeshy.sdk.model.scene.StoryTextDirection
import me.meeshy.sdk.model.scene.StoryTextFade
import me.meeshy.sdk.model.scene.StoryTextLanguage
import me.meeshy.sdk.model.scene.StoryTextFrameShape
import me.meeshy.sdk.model.scene.StoryTextFrame
import me.meeshy.sdk.model.scene.StoryTextFace
import me.meeshy.sdk.model.scene.StoryTextGenericFamily
import me.meeshy.sdk.model.scene.StoryTextOutline
import me.meeshy.sdk.model.scene.StoryTextStyleCatalog
import me.meeshy.sdk.model.scene.StoryTextStyleKind

/**
 * The visual style of an on-canvas text element — the eighteen iOS `StoryTextStyle` cases, DERIVED from the shared
 * [StoryTextStyleCatalog] (the single source of truth: wire value, face, weight). The [wire] string is exactly what
 * the gateway expects on `StoryTextObject.textStyle`, so the UI never hardcodes the literal. The composer's picker
 * offers [composerOffered]; the other cases are read, kept and republished untouched.
 */
enum class StoryTextStyle(val kind: StoryTextStyleKind) {
    BOLD(StoryTextStyleKind.BOLD),
    NEON(StoryTextStyleKind.NEON),
    TYPEWRITER(StoryTextStyleKind.TYPEWRITER),
    HANDWRITING(StoryTextStyleKind.HANDWRITING),
    CLASSIC(StoryTextStyleKind.CLASSIC),
    CALLIGRAPHY(StoryTextStyleKind.CALLIGRAPHY),
    CARTOON(StoryTextStyleKind.CARTOON),
    FUTURISTIC(StoryTextStyleKind.FUTURISTIC),
    FANTASY(StoryTextStyleKind.FANTASY),
    CURVE(StoryTextStyleKind.CURVE),
    TAG(StoryTextStyleKind.TAG),
    ITALIC(StoryTextStyleKind.ITALIC),
    RETRO(StoryTextStyleKind.RETRO),
    ELEGANT(StoryTextStyleKind.ELEGANT),
    POSTER(StoryTextStyleKind.POSTER),
    BUBBLE(StoryTextStyleKind.BUBBLE),
    NOTE(StoryTextStyleKind.NOTE),
    BRUSH(StoryTextStyleKind.BRUSH),
    ;

    val wire: String get() = kind.wire

    companion object {
        /** The five styles the composer's picker offers (selector unchanged by the 18-style reader). */
        val composerOffered: List<StoryTextStyle> = listOf(BOLD, NEON, TYPEWRITER, HANDWRITING, CLASSIC)

        /** The style a wire `textStyle` names — absent or unknown reads as [BOLD], iOS `parsedTextStyle` parity. */
        fun fromWire(raw: String?): StoryTextStyle {
            val kind = StoryTextStyleCatalog.fromWire(raw)
            return entries.first { it.kind == kind }
        }
    }
}

/**
 * Horizontal alignment of a text element's lines — parity with the iOS
 * `textAlign` values. [wire] is the exact gateway string.
 */
enum class StoryTextAlign(val wire: String) {
    LEFT("left"),
    CENTER("center"),
    RIGHT("right"),
}

/**
 * The font family family-class a style renders in. Kept as a pure token (no Compose
 * type) so the style→typography decision is unit-testable on the JVM; the Composable
 * maps each token to the matching `FontFamily` at the glue layer.
 */
enum class StoryTextFontFamily {
    SANS,
    SERIF,
    MONOSPACE,
    CURSIVE,
}

/**
 * The pure, Compose-agnostic typography of a [StoryTextStyle]: the weight, slant,
 * family-class, letter tracking, and whether the style carries a neon glow. This is
 * the single source of truth for how each style looks — the on-canvas Composable and
 * (later) the viewer reader both consume it, so the rendering decision is tested in
 * one place and never duplicated across surfaces.
 *
 * [fontWeight] is the standard 100..900 axis; [letterSpacingEm] is em-relative
 * tracking (never negative).
 */
data class StoryTextTypography(
    val fontWeight: Int,
    val italic: Boolean,
    val family: StoryTextFontFamily,
    val letterSpacingEm: Float,
    val glow: Boolean,
    val face: StoryTextFace = StoryTextFace.SYSTEM_SANS,
)

/** Maps a style to its [StoryTextTypography], straight from the shared catalog. */
fun StoryTextStyle.typography(): StoryTextTypography = StoryTextTypography(
    fontWeight = kind.fontWeight,
    italic = kind.italic,
    family = when (kind.generic) {
        StoryTextGenericFamily.SANS -> StoryTextFontFamily.SANS
        StoryTextGenericFamily.SERIF -> StoryTextFontFamily.SERIF
        StoryTextGenericFamily.MONOSPACE -> StoryTextFontFamily.MONOSPACE
        StoryTextGenericFamily.CURSIVE -> StoryTextFontFamily.CURSIVE
    },
    letterSpacingEm = kind.letterSpacingEm,
    glow = kind.glow,
    face = kind.face,
)

/**
 * The EFFECT this composer's style PRESET carries (#4870). A style is a FONT and nothing
 * else; what glows is the orthogonal [StoryTextEffect] axis. This composer has no effect
 * control yet, so its "neon" preset — which the canvas shows glowing ([StoryTextTypography.glow])
 * — publishes that glow on the axis, for the reader here, on the web and on iOS alike to see
 * what the author saw. Retire this preset the day the composer gets its own effect control.
 */
fun StoryTextStyle.presetEffect(): StoryTextEffect =
    if (typography().glow) StoryTextEffect.GLOW else StoryTextEffect.NONE

/**
 * Pure, immutable model of one on-canvas text element of a story slide. Position
 * ([x]/[y]) is normalised to the canvas `0f..1f` (centre = `0.5, 0.5`), exactly as
 * iOS's `StoryTextObject`/`StoryTextPosition`, so it is resolution-independent and
 * rides straight into the wire request. The constructor never throws on an
 * out-of-range coordinate — [normalised] (and every mutator that moves the element)
 * clamps to the canvas — so the deck reducer and the canvas Composable can stay glue
 * while the clamp lives in one unit-tested place.
 *
 * This mirrors the per-slide media reducer: an element belongs to exactly one slide
 * and there is a per-slide cap ([StorySlideDeck.MAX_TEXT_ELEMENTS_PER_SLIDE]).
 */
data class StoryTextElement(
    val id: String,
    val text: String = "",
    val style: StoryTextStyle = StoryTextStyle.BOLD,
    val color: String = DEFAULT_COLOR,
    val align: StoryTextAlign = StoryTextAlign.CENTER,
    val size: StoryTextSize = StoryTextSize.DEFAULT,
    val background: StoryTextBackground = StoryTextBackground.None,
    val outline: StoryTextOutline = StoryTextOutline(),
    /** Forme, marge et liseré de la boîte (#13561) — les champs `frame*` d'iOS. */
    val frame: StoryTextFrame = StoryTextFrame(),
    /** La langue dans laquelle l'auteur ÉCRIT (#13534) ; `null` : la langue de la publication. */
    val sourceLanguage: String? = null,
    val fade: StoryTextFade = StoryTextFade(),
    val timing: StoryElementTiming = StoryElementTiming(),
    val x: Float = CENTER,
    val y: Float = CENTER,
    val scale: Float = DEFAULT_SCALE,
    val rotationDeg: Float = DEFAULT_ROTATION,
    /** La personne qu'une pastille de mention ÉPINGLÉE nomme (#13846) ; `null` : un texte ordinaire. */
    val referenceUserId: String? = null,
    /** Son rang dans l'ordre UNIQUE de la scène (#13852, le `zIndex` d'iOS) : le plus haut se peint au-dessus. */
    val zIndex: Int = 0,
    /** Ses images clés (#14271, iOS `StoryTextObject.keyframes`) : temps relatif à son départ, pose figée à cet instant. */
    val keyframes: List<StoryKeyframe> = emptyList(),
    /** L'effet que ce texte porte à la place de celui de son style (#26805) ; `null` : celui du style ([presetEffect]). */
    val effect: StoryTextEffect? = null,
) {
    /** L'effet PEINT et publié : ce que l'auteur voit est ce qui part. */
    val shownEffect: StoryTextEffect get() = effect ?: style.presetEffect()

    /** True once the element carries content worth publishing (non-blank text). */
    val isPublishable: Boolean get() = text.isNotBlank()

    /**
     * The base writing direction this element lays out in, derived from its [text] the way
     * iOS derives it at render time — no direction field rides the wire, so every client
     * re-derives it identically via [StoryTextBidi]. An Arabic/Hebrew caption resolves
     * right-to-left; Latin, neutral, or empty text left-to-right. Consumed by the canvas
     * Composable to set the paragraph layout direction; no stored field, so [toTextObject]
     * is unaffected.
     */
    val baseDirection: StoryTextDirection get() = StoryTextBidi.resolveBaseDirection(text)

    /**
     * The glyph size, in pixels, this element is laid out at on a scene [canvasWidthPx]
     * wide — BEFORE its own [scale], which the scene applies as a layer transform. Same
     * law as the reader ([StoryTextMetrics]), so what the author sees is what is read.
     */
    /** The glyph outline stroke in pixels on a scene [canvasWidthPx] wide, before [scale] — the reader's law (#12324). */
    fun previewOutlinePx(canvasWidthPx: Float): Float =
        StoryTextMetrics.designPx(outline.width.toDouble(), 1.0, canvasWidthPx)


    fun previewFontPx(canvasWidthPx: Float): Float =
        StoryTextMetrics.fontPx(size.designSize.toDouble(), 1.0, canvasWidthPx)

    /**
     * A copy with every continuous field pulled back into its legal range: [x]/[y]
     * clamped into the canvas `0f..1f`, [scale] kept as written when finite and positive
     * ([servedScale] — no ceiling, #14298), and [rotationDeg] wrapped into `(-180, 180]`.
     * Total even on a non-finite input (`NaN`/∞ collapse to the field's neutral value),
     * so the deck reducer and the canvas Composable can stay glue.
     */
    fun normalised(): StoryTextElement = copy(
        x = clampCoord(x),
        y = clampCoord(y),
        scale = servedScale(scale),
        rotationDeg = normaliseRotation(rotationDeg),
    )

    /**
     * Applies one incremental pinch/rotate gesture: multiplies [scale] by the
     * gesture's [scaleBy] factor — no ceiling, and never below the scale at which its
     * glyphs are 5 design pixels high ([SceneObjectScalePolicy], #14298) — and adds
     * [rotateByDeg] to [rotationDeg] (wrapped into `(-180, 180]`), leaving the position,
     * text, and style untouched. A degenerate factor (`scaleBy <= 0`, `NaN`) leaves the
     * scale where it is.
     */
    fun transformed(scaleBy: Float, rotateByDeg: Float): StoryTextElement = copy(
        scale = SceneObjectScalePolicy.settled(scale, scaleBy, smallestSideDesignPx = size.designSize.toDouble()),
        rotationDeg = normaliseRotation(rotationDeg + rotateByDeg),
    )

    /**
     * Translates the element by the normalised deltas [dx]/[dy] (canvas fractions),
     * clamping the result back into `0f..1f` so the element can never be dragged off
     * its own canvas. The Composable converts drag pixels to fractions (a trivial
     * `px / size`); the clamp — the only real rule — lives here.
     */
    fun nudged(dx: Float, dy: Float): StoryTextElement =
        copy(x = clampCoord(x + dx), y = clampCoord(y + dy))

    /**
     * Maps to the create-story wire object. [sourceLanguage] is the publisher's
     * resolved content language (Prisme) so the gateway can seed translations.
     * Only the fields this composer slice owns are set; the rest take the model's
     * gateway-parity defaults.
     */
    fun toTextObject(sourceLanguage: String): StoryTextObject = StoryTextObject(
        id = id,
        text = text,
        x = x.toDouble(),
        y = y.toDouble(),
        scale = scale.toDouble(),
        rotation = rotationDeg.toDouble(),
        fontSize = size.designSize.toDouble(),
        textStyle = style.wire,
        textColor = color,
        textAlign = align.wire,
        backgroundStyle = background.toStyleWire(),
        borderColor = outline.color?.takeIf { outline.width > StoryTextOutline.NONE_WIDTH },
        borderWidth = outline.width.takeIf { it > StoryTextOutline.NONE_WIDTH }?.toDouble(),
        frameShape = frame.shape.wire.takeIf { frame.shape != StoryTextFrameShape.ROUNDED },
        framePaddingScale = frame.paddingScale.takeIf { it != StoryTextFrame.DEFAULT_PADDING }?.toDouble(),
        frameBorderWidth = frame.borderWidth.takeIf { it > 0f }?.toDouble(),
        frameBorderColor = frame.borderColor?.takeIf { frame.borderWidth > 0f },
        textEffect = shownEffect.wireOrNull,
        fadeIn = fade.inSeconds.takeIf { it > StoryTextFade.NONE_SECONDS }?.toDouble(),
        fadeOut = fade.outSeconds.takeIf { it > StoryTextFade.NONE_SECONDS }?.toDouble(),
        startTime = timing.startSeconds.takeIf { it > StoryElementTiming.NONE_SECONDS }?.toDouble(),
        duration = timing.durationSeconds.takeIf { it > StoryElementTiming.NONE_SECONDS }?.toDouble(),
        sourceLanguage = StoryTextLanguage.normalised(this.sourceLanguage) ?: sourceLanguage,
        referenceUserId = referenceUserId,
        zIndex = zIndex,
        keyframes = keyframes.takeIf { it.isNotEmpty() },
    )

    companion object {
        /** Normalised canvas centre — where a fresh element is born. */
        const val CENTER: Float = 0.5f

        /** Default text colour — white, hex without the leading `#` (gateway parity). */
        const val DEFAULT_COLOR: String = "FFFFFF"

        /** At-rest scale — the element renders at its intrinsic size. */
        const val DEFAULT_SCALE: Float = 1f

        /** At-rest rotation — upright. */
        const val DEFAULT_ROTATION: Float = 0f

        /** Clamps a normalised coordinate into the visible canvas `0f..1f`. */
        fun clampCoord(value: Float): Float = value.coerceIn(0f, 1f)

        /**
         * A written scale factor as every reader renders it: kept when finite and
         * positive, however large or small; zero, negative or non-finite collapses to
         * [DEFAULT_SCALE] rather than poisoning the element.
         */
        fun servedScale(value: Float): Float = SceneObjectScalePolicy.served(value)

        /**
         * Wraps a rotation in degrees into the canonical half-open turn `(-180, 180]`,
         * so any number of accumulated full turns reduces to one signed angle and
         * `+180`/`-180` resolve to the same `180`. A non-finite input collapses to
         * [DEFAULT_ROTATION].
         */
        fun normaliseRotation(deg: Float): Float {
            if (!deg.isFinite()) return DEFAULT_ROTATION
            var wrapped = deg % 360f
            if (wrapped <= -180f) wrapped += 360f
            if (wrapped > 180f) wrapped -= 360f
            return wrapped
        }
    }
}
