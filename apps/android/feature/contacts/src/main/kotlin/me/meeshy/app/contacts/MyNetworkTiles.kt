package me.meeshy.app.contacts

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import me.meeshy.feature.contacts.R
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Les trois portes « Mon réseau » de la vue Amis (#21588) : mes amis, mes cercles, mon carnet. Chacune ouvre un écran
 * complet réemployé ; l'hôte (`:app`) décide de la route. Sur Android, le carnet du téléphone n'a pas encore d'écran à
 * lui : la planche fait ouvrir « Mes amis » à la tuile Carnet.
 */
enum class MyNetworkTile { Friends, Circles, Phonebook }

/** Les tuiles, en tête de la liste, sous « Tout » seulement (loi 3) : un titre de groupe puis trois portes égales. */
@Composable
internal fun MyNetworkTiles(onOpen: (MyNetworkTile) -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg).testTag(MyNetworkTags.GROUP),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        Text(
            text = stringResource(R.string.contacts_network_title),
            fontSize = MeeshyFontSize.label,
            fontWeight = FontWeight.SemiBold,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.semantics { heading() },
        )
        Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            MyNetworkTile.entries.forEach { tile ->
                NetworkTile(tile = tile, onClick = { onOpen(tile) }, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun NetworkTile(tile: MyNetworkTile, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val label = stringResource(tile.labelRes)
    MeeshyGlass(
        modifier = modifier
            .heightIn(min = MeeshyControlSize.minTouchTarget)
            .clickable(role = Role.Button, onClick = onClick)
            .testTag(MyNetworkTags.tile(tile)),
        shape = RoundedCornerShape(MeeshyRadius.lg),
        tone = MeeshyGlassTone.Theme,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(vertical = MeeshySpacing.md, horizontal = MeeshySpacing.xs),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        ) {
            Icon(
                imageVector = tile.icon,
                contentDescription = null,
                tint = MeeshyPalette.Indigo500,
                modifier = Modifier.size(MeeshyIconSize.lg),
            )
            Text(
                text = label,
                fontSize = MeeshyFontSize.small,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@get:StringRes
private val MyNetworkTile.labelRes: Int
    get() = when (this) {
        MyNetworkTile.Friends -> R.string.contacts_tab_friends
        MyNetworkTile.Circles -> R.string.contacts_tab_circles
        MyNetworkTile.Phonebook -> R.string.contacts_network_phonebook
    }

private val MyNetworkTile.icon: ImageVector
    get() = when (this) {
        MyNetworkTile.Friends -> MeeshyIcons.Group
        MyNetworkTile.Circles -> MeeshyIcons.Groups
        MyNetworkTile.Phonebook -> MeeshyIcons.Dictionary
    }

/** Les étiquettes de test des tuiles « Mon réseau ». */
internal object MyNetworkTags {
    const val GROUP: String = "my-network-tiles"

    fun tile(tile: MyNetworkTile): String = "my-network-tile-${tile.name.lowercase()}"
}
