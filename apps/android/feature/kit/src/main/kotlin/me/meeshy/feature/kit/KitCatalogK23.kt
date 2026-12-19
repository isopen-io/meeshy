package me.meeshy.feature.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.component.kit.LocalMeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.component.kit.MeeshySelectionHaloShape
import me.meeshy.ui.component.kit.MeeshySnapGuides
import me.meeshy.ui.component.kit.MeeshySnapHaptic
import me.meeshy.ui.component.kit.MeeshySnapLines
import me.meeshy.ui.component.kit.meeshySelectionHalo
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius

internal val entryK23: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K23",
    name = "MeeshySelectionFeedback",
    states = listOf(
        MeeshyKitCatalogState(id = "choisi-sticker", boardView = "O1", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "choisi-texte", boardView = "O14", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "choisi-media", boardView = "O15", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "glisse-centre", boardView = "O3", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "glisse-croix", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "glisse-libre", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "deux-doigts", boardView = "O11", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "contour-candidates", backdrop = MeeshyKitCatalogBackdrop.Dark),
        MeeshyKitCatalogState(id = "scene-claire", backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

@Composable
@Suppress("UNUSED_PARAMETER")
internal fun ContentK23(state: MeeshyKitCatalogState, isPressed: Boolean) {
    SelectionFeedbackSample(KitSelectionSetting.of(state.id))
}

internal enum class KitChosen { Sticker, Text, Media, Nothing }

/** Ce que l'hôte passerait au halo et aux repères pour un état du catalogue. */
@Immutable
internal data class KitSelectionSetting(
    val chosen: KitChosen,
    val engaged: MeeshySnapLines,
    val candidates: MeeshySnapLines,
    val showsBounds: Boolean,
    val isGesturing: Boolean,
    val objectScale: Float,
    val isLightScene: Boolean,
    val hasFingers: Boolean = false,
) {
    companion object {
        private val targets = listOf(0.18f, 0.25f, 0.5f, 0.75f, 0.82f)

        private fun make(
            chosen: KitChosen,
            engaged: MeeshySnapLines = MeeshySnapLines.None,
            candidates: MeeshySnapLines = MeeshySnapLines.None,
            bounds: Boolean = false,
            gesturing: Boolean = false,
            scale: Float = 1f,
            light: Boolean = false,
            fingers: Boolean = false,
        ) = KitSelectionSetting(chosen, engaged, candidates, bounds, gesturing, scale, light, fingers)

        fun of(stateId: String): KitSelectionSetting = when (stateId) {
            "choisi-texte" -> make(KitChosen.Text)
            "choisi-media" -> make(KitChosen.Media)
            "glisse-centre" -> make(KitChosen.Sticker, engaged = MeeshySnapLines(vertical = listOf(0.5f)), gesturing = true)
            "glisse-croix" -> make(
                KitChosen.Sticker,
                engaged = MeeshySnapLines(vertical = listOf(0.5f), horizontal = listOf(0.25f)),
                gesturing = true,
            )
            "glisse-libre" -> make(KitChosen.Sticker, gesturing = true)
            "deux-doigts" -> make(KitChosen.Sticker, gesturing = true, scale = 1.6f, fingers = true)
            "contour-candidates" -> make(
                KitChosen.Sticker,
                engaged = MeeshySnapLines(vertical = listOf(0.5f)),
                candidates = MeeshySnapLines(vertical = targets, horizontal = targets),
                bounds = true,
                gesturing = true,
            )
            "scene-claire" -> make(KitChosen.Sticker, engaged = MeeshySnapLines(vertical = listOf(0.5f)), gesturing = true, light = true)
            else -> make(KitChosen.Sticker)
        }
    }
}

private const val SAMPLE_TEXT: String = "Mee"
private val SceneWidth: Dp = 196.dp
private val SceneHeight: Dp = 348.dp

/**
 * L'échantillon d'un état : une scène 9:16 portant un sticker, un texte et un média, avec le halo sur l'objet choisi et les
 * repères par-dessus. Le contenu est déterministe, aucune image n'est embarquée. Les doigts de O11 sont une figure du
 * catalogue, jamais une API du kit.
 */
@Composable
private fun SelectionFeedbackSample(setting: KitSelectionSetting) {
    val tone = if (setting.isLightScene) MeeshyGlassTone.OnLight else MeeshyGlassTone.Deep
    val ground = if (setting.isLightScene) MeeshyMediaChromeColors.OnMedia else MeeshyPalette.Indigo950
    CompositionLocalProvider(LocalMeeshyGlassTone provides tone) {
        Box(Modifier.size(SceneWidth, SceneHeight).clip(RoundedCornerShape(MeeshyRadius.lg)).background(ground)) {
            SampleObjects(setting)
            MeeshySnapGuides(
                active = setting.isGesturing,
                engaged = setting.engaged,
                candidates = setting.candidates,
                showsBounds = setting.showsBounds,
                cornerRadius = MeeshyRadius.lg,
                haptic = MeeshySnapHaptic.None,
            )
            if (setting.hasFingers) Fingers()
        }
    }
}

@Composable
private fun SampleObjects(setting: KitSelectionSetting) {
    val isLight = setting.isLightScene
    Box(Modifier.fillMaxWidth().offset(y = 50.dp), contentAlignment = Alignment.TopCenter) {
        Text(
            text = SAMPLE_TEXT,
            style = TextStyle(
                fontFamily = FontFamily.Default,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 28.sp,
                color = if (isLight) MeeshyMediaChromeColors.MediaBackdrop else MeeshyMediaChromeColors.OnMedia,
            ),
            modifier = Modifier.meeshySelectionHalo(setting.chosen == KitChosen.Text),
        )
    }
    Box(Modifier.fillMaxWidth().offset(y = 248.dp), contentAlignment = Alignment.TopCenter) {
        Box(
            Modifier
                .size(96.dp, 64.dp)
                .meeshySelectionHalo(setting.chosen == KitChosen.Media, shape = MeeshySelectionHaloShape.Rounded(MeeshyRadius.md))
                .clip(RoundedCornerShape(MeeshyRadius.md))
                .background(Brush.linearGradient(listOf(MeeshyPalette.Indigo500, MeeshyPalette.Purple500))),
        )
    }
    Box(Modifier.fillMaxWidth().offset(y = 138.dp), contentAlignment = Alignment.TopCenter) {
        Box(
            Modifier
                .graphicsLayer(scaleX = setting.objectScale, scaleY = setting.objectScale)
                .meeshySelectionHalo(setting.chosen == KitChosen.Sticker, scale = setting.objectScale)
                .size(72.dp)
                .clip(CircleShape)
                .background(MeeshyPalette.Purple500),
            contentAlignment = Alignment.Center,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(10.dp, 13.dp).clip(CircleShape).background(MeeshyMediaChromeColors.OnMedia))
                Box(Modifier.size(10.dp, 13.dp).clip(CircleShape).background(MeeshyMediaChromeColors.OnMedia))
            }
        }
    }
}

@Composable
private fun Fingers() {
    Finger(x = 98.dp, y = 170.dp)
    Finger(x = 150.dp, y = 230.dp)
}

@Composable
private fun Finger(x: Dp, y: Dp) {
    val diameter = MeeshyControlSize.tapTarget
    Box(
        Modifier
            .offset(x - diameter / 2, y - diameter / 2)
            .size(diameter)
            .clip(CircleShape)
            .background(MeeshyMediaChromeColors.OnMedia.copy(alpha = 0.28f))
            .border(2.dp, MeeshyMediaChromeColors.OnMedia.copy(alpha = 0.8f), CircleShape),
    )
}
