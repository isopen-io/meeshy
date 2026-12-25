package me.meeshy.ui.sticker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Storefront
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.sticker.MeeIntent
import me.meeshy.sdk.model.sticker.StickerFlatChip
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le mot d'une puce de la vue Stickers à plat, les mots d'iOS. */
@Composable
internal fun stickerChipTitle(chip: StickerFlatChip): String = stringResource(
    when (chip) {
        StickerFlatChip.FAVORITES -> R.string.sticker_sheet_tab_favorites
        StickerFlatChip.RECENTS -> R.string.sticker_sheet_tab_recents
        StickerFlatChip.NORMAL -> R.string.sticker_flat_chip_normal
        StickerFlatChip.INSTANT -> R.string.sticker_flat_chip_instant
        StickerFlatChip.DUO -> R.string.sticker_flat_chip_duo
        StickerFlatChip.GIF -> R.string.sticker_flat_chip_gif
        StickerFlatChip.SMILEYS -> R.string.sticker_sheet_tab_smileys
    },
)

/** La seule rangée de choix de la vue (#23116). Aucune puce n'est choisie quand on cherche partout ou qu'on est à la Boutique. */
@Composable
internal fun StickerFlatChips(offered: List<StickerFlatChip>, selected: StickerFlatChip?, onSelect: (StickerFlatChip) -> Unit) {
    val chips = offered.map { MeeshyChip(id = it, title = stickerChipTitle(it)) }
    MeeshyChipRow(
        chips = chips,
        selection = setOfNotNull(selected),
        label = stringResource(R.string.sticker_flat_chips_label),
        onChange = { _, tapped -> onSelect(tapped) },
        surface = MeeshyChipRowSurface.Theme,
        inset = MeeshySpacing.lg,
    )
}

/** Le filtre de catégorie : un menu, la catégorie choisie dans son titre, à l'accent de l'hôte. */
@Composable
internal fun StickerCategoryMenu(categories: List<MeeIntent>, current: MeeIntent?, accent: Color, onChoose: (MeeIntent?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val all = stringResource(R.string.sticker_flat_filter_all)
    val label = stringResource(R.string.sticker_flat_filter_label)
    val shown = current?.let { stringResource(meeIntentTitle(it)) } ?: all
    val choose: (MeeIntent?) -> Unit = {
        open = false
        onChoose(it)
    }
    Box {
        TextButton(
            onClick = { open = true },
            modifier = Modifier.heightIn(min = 48.dp).semantics {
                contentDescription = label
                stateDescription = shown
            },
        ) {
            Text(shown, color = accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Icon(MeeshyIcons.ChevronDown, contentDescription = null, tint = accent, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text(all) }, onClick = { choose(null) })
            categories.forEach { intent ->
                DropdownMenuItem(text = { Text(stringResource(meeIntentTitle(intent))) }, onClick = { choose(intent) })
            }
        }
    }
}

/** « Plus de stickers » : une ligne simple au bout de la liste, qui ouvre la Boutique. */
@Composable
internal fun StickerShopRow(accent: Color, onOpen: () -> Unit) {
    TextButton(onClick = onOpen, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Icon(Icons.Filled.Storefront, contentDescription = null, tint = accent, modifier = Modifier.size(18.dp))
        Text(
            text = stringResource(R.string.sticker_flat_shop_more),
            color = accent,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f).padding(start = MeeshySpacing.sm),
        )
    }
}

/** L'en-tête de la Boutique ouverte depuis la liste : elle se referme d'où on l'a ouverte. */
@Composable
internal fun StickerShopHeader(onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.sm), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack, modifier = Modifier.size(48.dp)) {
            Icon(MeeshyIcons.Back, contentDescription = stringResource(R.string.fullscreen_back), tint = MeeshyTheme.tokens.textSecondary)
        }
        Text(
            stringResource(R.string.sticker_sheet_tab_shop),
            color = MeeshyTheme.tokens.textPrimary,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
internal fun StickerSearchField(
    query: String,
    onQueryChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    prompt: String = stringResource(R.string.sticker_flat_search_prompt),
) {
    val clear = stringResource(R.string.sticker_sheet_search_clear)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .background(MeeshyTheme.tokens.inputBackground)
            .heightIn(min = 48.dp)
            .padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Icon(Icons.Filled.Search, contentDescription = null, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(18.dp))
        BasicTextField(
            value = query,
            onValueChange = onQueryChange,
            singleLine = true,
            textStyle = TextStyle(color = MeeshyTheme.tokens.textPrimary, fontSize = 14.sp),
            cursorBrush = SolidColor(MeeshyPalette.Indigo500),
            modifier = Modifier.weight(1f),
            decorationBox = { inner ->
                if (query.isEmpty()) Text(prompt, color = MeeshyTheme.tokens.textMuted, fontSize = 14.sp)
                inner()
            },
        )
        if (query.isNotEmpty()) {
            IconButton(onClick = { onQueryChange("") }) {
                Icon(Icons.Filled.Close, contentDescription = clear, tint = MeeshyTheme.tokens.textMuted, modifier = Modifier.size(18.dp))
            }
        }
    }
}
