package me.meeshy.app.chat

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerPanelHeightLaw
import me.meeshy.ui.component.EmojiFullPicker
import me.meeshy.ui.component.EmojiPanelPicker
import me.meeshy.ui.component.composer.ComposerPanelPageSearch

/** Les emojis sous la barre (260 dp) quand le panneau d'ajout n'existe pas, en modification ; sinon l'onglet Emoji les porte (#26281). */
@Composable
internal fun ComposerEmojiPanel(accentColor: Color, onSelect: (String) -> Unit) {
    EmojiFullPicker(
        onSelect = onSelect,
        accentColor = accentColor,
        modifier = Modifier.fillMaxWidth().height(ComposerPanelHeightLaw.EMOJI_PANEL_HEIGHT_DP.dp),
    )
}

/** L'onglet Emoji du panneau d'ajout : toute sa hauteur, cherché par le champ du panneau (#26246). */
@Composable
internal fun ComposerEmojiPage(search: ComposerPanelPageSearch, accentColor: Color, onSelect: (String) -> Unit) {
    EmojiPanelPicker(search = search, onSelect = onSelect, accentColor = accentColor, modifier = Modifier.fillMaxSize())
}
