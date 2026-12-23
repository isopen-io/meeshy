package me.meeshy.sdk.model.appearance

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement

/*
 * La PROFONDEUR d'un fond (#25915, #25918) — MIROIR du bloc `depth` de `packages/shared/types/appearance-design.ts` : un
 * dégradé peint à la place de l'aplat (`backdrop`) et jusqu'à deux couches sous la forme du fond, chacune suivant le
 * défilement du fil à SA dérive (la tuile suit à 0,25 ; plus la dérive est faible, plus la couche paraît lointaine).
 *
 * Facultative et ADDITIVE, donc lue TOLÉRANTE à chaque étage : un bloc illisible ou hors contrat coûte la profondeur,
 * jamais le fond ; un dégradé illisible ne coûte que lui ; une couche illisible ne coûte qu'elle. Rendu de référence :
 * `designToSvg` (`packages/shared/utils/appearance-svg.ts`).
 */

/** Où un modèle se peint, et l'encre la plus dense qu'un motif y supporte (miroir de `PATTERN_CAP`). */
enum class AppearanceDesignSurface(val maxPatternOpacity: Double) {
    /** Sous un fil de messages : un motif reste DISCRET (§ 6, lisibilité). */
    WALLPAPER(0.12),

    /** En bannière de profil : aucun texte de fil ne la lit, elle doit se voir (#11165). */
    BANNER(0.32),
}

/** Une couche de profondeur : une tuile comme celle d'un motif, plus sa [drift] — la fraction du défilement qu'elle suit. */
@Serializable
data class AppearanceDepthLayer(
    val width: Double,
    val height: Double,
    val scale: Double,
    val rotation: Double,
    val paths: List<AppearanceDesignStroke>,
    val drift: Double,
) {
    init {
        AppearanceDesignTile(width, height, scale, rotation, paths)
        require(drift in 0.0..AppearanceDepth.MAX_DRIFT) { "dérive hors bornes" }
        require(inkOpacity <= AppearanceDesignSurface.BANNER.maxPatternOpacity) { "couche trop encrée" }
    }

    /** La tuile de la couche : les mêmes bornes que celle d'un motif, qu'elle vérifie à la construction. */
    val tile: AppearanceDesignTile get() = AppearanceDesignTile(width, height, scale, rotation, paths)

    /** L'encre de la couche : celle de son trait le plus dense (miroir de `tileInkOpacity`). */
    val inkOpacity: Double get() = paths.maxOfOrNull { it.opacity } ?: 0.0
}

@Serializable
data class AppearanceDepth(
    @Serializable(with = LossyDepthBackdropSerializer::class)
    val backdrop: AppearanceDesignGradient? = null,
    @Serializable(with = AppearanceDepthLayerListSerializer::class)
    val layers: List<AppearanceDepthLayer> = emptyList(),
) {
    init {
        require(layers.size <= MAX_LAYERS) { "trop de couches" }
        require(layers.sumOf { layer -> layer.paths.sumOf { it.d.length } } <= MAX_PATH_LENGTH) { "chemins de profondeur trop longs" }
    }

    /** Les couches que [surface] supporte : une couche trop encrée pour elle tombe SEULE. */
    fun within(surface: AppearanceDesignSurface): AppearanceDepth =
        copy(layers = layers.filter { it.inkOpacity <= surface.maxPatternOpacity })

    companion object {
        const val MAX_LAYERS = 2
        const val MAX_DRIFT = 0.5

        /** Le budget de chemins des couches, à part de celui de la tuile (miroir de `maxDepthPathLength`). */
        const val MAX_PATH_LENGTH = 24_000
    }
}

/**
 * Le dégradé peint sous la forme : celui de la profondeur, jamais sous un fond qui EST un dégradé (il n'y aurait qu'une
 * source de trop). `null` ⇒ l'aplat de la palette.
 */
val AppearanceDesign.backdrop: AppearanceDesignGradient?
    get() = depth?.backdrop?.takeUnless { style == AppearanceDesignStyle.GRADIENT }

/**
 * Ce modèle tel que [surface] le peint : la profondeur ramenée à son plafond d'encre, et son dégradé retiré sous un fond
 * dégradé. Sans profondeur, le modèle lui-même.
 */
fun AppearanceDesign.servedOn(surface: AppearanceDesignSurface): AppearanceDesign {
    val declared = depth ?: return this
    val kept = declared.within(surface).copy(backdrop = backdrop)
    return if (kept == declared) this else copy(depth = kept)
}

/** Un pack tel que [surface] le peint : chacun de ses modèles par [servedOn]. */
fun AppearanceDesignPack.servedOn(surface: AppearanceDesignSurface): AppearanceDesignPack =
    copy(designs = designs.map { it.servedOn(surface) })

/** Le bloc de profondeur d'un modèle : illisible ⇒ `null`, le modèle garde sa forme. */
object LossyAppearanceDepthSerializer : KSerializer<AppearanceDepth?> by LossyNullableSerializer(AppearanceDepth.serializer())

/** Le dégradé de fond d'une profondeur : illisible ⇒ `null`, les couches restent. */
object LossyDepthBackdropSerializer : KSerializer<AppearanceDesignGradient?> by LossyNullableSerializer(AppearanceDesignGradient.serializer())

/**
 * Les couches d'une profondeur : une couche illisible tombe SEULE ; au-delà de [AppearanceDepth.MAX_LAYERS] DÉCLARÉES, la
 * liste est un abus et la lecture du bloc échoue — la profondeur entière se tait, jamais le fond.
 */
object AppearanceDepthLayerListSerializer : KSerializer<List<AppearanceDepthLayer>> {

    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): List<AppearanceDepthLayer> {
        val input = decoder as? JsonDecoder ?: throw SerializationException("lecture JSON uniquement")
        val array = input.decodeJsonElement() as? JsonArray ?: throw SerializationException("couches illisibles")
        if (array.size > AppearanceDepth.MAX_LAYERS) throw SerializationException("trop de couches")
        return input.json.decodeLossyList(array, AppearanceDepthLayer.serializer())
    }

    override fun serialize(encoder: Encoder, value: List<AppearanceDepthLayer>) {
        encoder.encodeSerializableValue(ListSerializer(AppearanceDepthLayer.serializer()), value)
    }
}
