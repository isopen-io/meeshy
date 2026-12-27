package me.meeshy.ui.sticker

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.sticker.MeeInstantCatalog
import me.meeshy.sdk.model.sticker.MeeInstantKind
import me.meeshy.sdk.model.sticker.MeeSlot
import me.meeshy.sdk.model.sticker.StickerShelfItem
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Les Instants de Mee et Meo (#14345, iOS `StickerPickerView.meeInstantSections`) : Messages, Moments, Lieux,
 * Météo. Chaque case montre ce qui partira — le film fixe et les mots [typed] posés dessus — et son choix porte ces
 * emplacements au format du fil.
 */
internal fun LazyGridScope.meeInstantSections(typed: Map<MeeSlot, String>) {
    item(key = "instants:header", span = { GridItemSpan(maxLineSpan) }, contentType = "header") {
        Column {
            StickerPageHeader(stringResource(R.string.sticker_sheet_instants_title))
            Text(stringResource(R.string.sticker_sheet_instants_hint), color = MeeshyTheme.tokens.textMuted, fontSize = 12.sp)
        }
    }
    MeeInstantCatalog.sections.forEach { section ->
        item(key = "instants:${section.kind.raw}", span = { GridItemSpan(maxLineSpan) }, contentType = "header") {
            StickerPageHeader(instantKindTitle(section.kind))
        }
        items(section.instants.size, key = { "instant:${section.instants[it].id}" }, contentType = { "instant" }) { index ->
            StickerShelfCell(StickerShelfItem.Instant(section.instants[index]), typed = typed)
        }
    }
}

@Composable
private fun instantKindTitle(kind: MeeInstantKind): String = stringResource(
    when (kind) {
        MeeInstantKind.MESSAGE -> R.string.sticker_sheet_instants_message
        MeeInstantKind.MOMENT -> R.string.sticker_sheet_instants_moment
        MeeInstantKind.LIEU -> R.string.sticker_sheet_instants_lieu
        MeeInstantKind.METEO -> R.string.sticker_sheet_instants_meteo
    },
)
