package me.meeshy.feature.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import me.meeshy.ui.component.kit.MeeshyContextAlignment
import me.meeshy.ui.component.kit.MeeshyContextChip
import me.meeshy.ui.component.kit.MeeshyContextHaptic
import me.meeshy.ui.component.kit.MeeshyContextReferenceItem
import me.meeshy.ui.component.kit.MeeshyContextReferenceLine
import me.meeshy.ui.component.kit.MeeshyContextSoundLine
import me.meeshy.ui.component.kit.MeeshyContextSurface
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyKitCatalogBackdrop
import me.meeshy.ui.component.kit.MeeshyKitCatalogEntry
import me.meeshy.ui.component.kit.MeeshyKitCatalogState
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing

private const val STATE_SON = "son"
private const val STATE_SON_VOCAL = "son-vocal"
private const val STATE_REFERENCES = "references"
private const val STATE_REFERENCES_LIEU = "references-lieu"
private const val STATE_REFERENCES_DEBORD = "references-debord"
private const val STATE_PUCE = "puce"
private const val STATE_PUCE_CLAIRE = "puce-claire"
private const val STATE_PUCE_HORS_SCENE = "puce-hors-scene"
private const val STATE_PUCE_CHRONO = "puce-chrono"
private const val STATE_PUCE_DISQUE = "puce-disque"
private const val STATE_THEME = "theme"

/** Les états de K24, ceux d'iOS (`MeeshyKitCatalog+K24.swift`) : son, références, puces et le thème. */
internal val entryK24: MeeshyKitCatalogEntry = MeeshyKitCatalogEntry(
    key = "K24",
    name = "MeeshyContextLines",
    states = listOf(
        MeeshyKitCatalogState(id = STATE_SON, boardView = "R2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_SON_VOCAL, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_REFERENCES, boardView = "R2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_REFERENCES_LIEU, boardView = "A18", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_REFERENCES_DEBORD, backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_PUCE, boardView = "R2", backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_PUCE_CLAIRE, boardView = "R13", backdrop = MeeshyKitCatalogBackdrop.Light, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_PUCE_HORS_SCENE, boardView = "I4", backdrop = MeeshyKitCatalogBackdrop.Dark, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_PUCE_CHRONO, boardView = "A9", backdrop = MeeshyKitCatalogBackdrop.Media),
        MeeshyKitCatalogState(id = STATE_PUCE_DISQUE, backdrop = MeeshyKitCatalogBackdrop.Media, isTouchable = true),
        MeeshyKitCatalogState(id = STATE_THEME, backdrop = MeeshyKitCatalogBackdrop.Light),
    ),
)

/** Contenu de démonstration fixe, sans appel réseau ni type du composer (fiche K24 § 8). */
private val sampleLevels: List<Float> = listOf(0.2f, 0.7f, 0.4f, 0.9f, 0.5f, 0.3f, 0.8f, 0.6f, 0.45f, 0.75f)

private val sampleReferences: List<MeeshyContextReferenceItem> = listOf(
    MeeshyContextReferenceItem(text = "#dakar", spokenLabel = "Hashtags : dakar", action = {}),
    MeeshyContextReferenceItem(text = "Avec @karim", spokenLabel = "Avec karim", action = {}),
)

/** L'échantillon d'un état K24 : le vrai composant, posé sur le fond de son état. */
@Composable
internal fun ContentK24(state: MeeshyKitCatalogState, isPressed: Boolean) {
    when (state.id) {
        STATE_SON -> Column(modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.sm)) {
            MeeshyContextSoundLine(
                label = "Son de fond, Afro Sunset, Awa, 15 secondes",
                modifier = Modifier.padding(bottom = MeeshySpacing.sm),
                title = "Afro Sunset · Awa",
                levels = sampleLevels,
                detail = "0:15",
                systemImage = MeeshyIcons.MusicNote,
                action = {},
            )
        }
        STATE_SON_VOCAL -> MeeshyContextSoundLine(
            label = "Message vocal, 12 secondes",
            levels = sampleLevels,
            detail = "0:12",
        )
        STATE_REFERENCES -> MeeshyContextReferenceLine(label = "Références", references = sampleReferences)
        STATE_REFERENCES_LIEU -> MeeshyContextReferenceLine(
            label = "Références",
            references = listOf(
                MeeshyContextReferenceItem(text = "Plage de Ngor", spokenLabel = "Lieu : Plage de Ngor", systemImage = MeeshyIcons.Location),
                MeeshyContextReferenceItem(text = "#dakar", spokenLabel = "Hashtags : dakar"),
            ),
        )
        STATE_REFERENCES_DEBORD -> Column(modifier = Modifier.width(240.dp)) {
            MeeshyContextReferenceLine(
                label = "Références",
                references = sampleReferences + MeeshyContextReferenceItem(
                    text = "#ngor #soleil #vacances",
                    spokenLabel = "Hashtags : ngor, soleil, vacances",
                ),
            )
        }
        STATE_PUCE -> MeeshyContextChip(
            label = "Audience",
            title = "Amis",
            systemImage = MeeshyIcons.Groups,
            tone = MeeshyGlassTone.Deep,
            isPressed = if (isPressed) true else null,
            action = {},
        )
        STATE_PUCE_CLAIRE -> MeeshyContextChip(
            label = "Audience",
            title = "Amis",
            systemImage = MeeshyIcons.Groups,
            tone = MeeshyGlassTone.OnLight,
            isPressed = if (isPressed) true else null,
            action = {},
        )
        STATE_PUCE_HORS_SCENE -> MeeshyContextChip(
            label = "Audience",
            title = "Amis",
            systemImage = MeeshyIcons.Groups,
            tone = MeeshyGlassTone.Plain,
            isPressed = if (isPressed) true else null,
            action = {},
        )
        STATE_PUCE_CHRONO -> MeeshyContextChip(
            label = "Durée de la capture",
            title = "",
            systemImage = null,
            detail = "0:04",
            tone = MeeshyGlassTone.Deep,
            updatesFrequently = true,
            leading = { Box(Modifier.size(MeeshyIconSize.xxs).background(MeeshyPalette.ErrorStrong, CircleShape)) },
        )
        STATE_PUCE_DISQUE -> Row(modifier = Modifier.width(MeeshyControlSize.tapTarget)) {
            MeeshyContextChip(
                label = "Audience",
                title = "Amis proches et famille",
                systemImage = MeeshyIcons.Groups,
                tone = MeeshyGlassTone.Deep,
                isPressed = if (isPressed) true else null,
                action = {},
            )
        }
        STATE_THEME -> Column(modifier = Modifier.padding(MeeshySpacing.sm)) {
            MeeshyContextSoundLine(
                label = "Son de fond, Afro Sunset, Awa",
                title = "Afro Sunset · Awa",
                surface = MeeshyContextSurface.Theme,
                action = {},
                haptic = MeeshyContextHaptic.None,
            )
            MeeshyContextChip(label = "Audience", title = "Amis", systemImage = MeeshyIcons.Groups, tone = MeeshyGlassTone.Theme, action = {})
            MeeshyContextReferenceLine(label = "Références", references = sampleReferences, alignment = MeeshyContextAlignment.Leading)
        }
    }
}
