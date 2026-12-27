package me.meeshy.ui.sticker

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.integrations.KlipyFeed
import me.meeshy.sdk.integrations.KlipySearching
import me.meeshy.sdk.integrations.ProviderMediaResolving
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.kit.MeeshySegmentedTone
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Ce que l'hôte remet à la feuille pour servir la puce GIF** (#22993, miroir de `StickerGifShelf` d'iOS). Sans lui — pas de clé
 * servie à Android, ou une destination qui ne reçoit pas de référence — la puce n'existe pas. [onPick] envoie, et rend
 * `false` si rien n'est parti : l'envoi n'est alors pas signalé à KLIPY.
 */
@Immutable
public class StickerGifShelf(
    public val search: KlipySearching,
    public val media: ProviderMediaResolving,
    public val onPick: (ProviderMediaRef) -> Boolean,
) {
    public companion object {
        /** L'invite que les conditions de KLIPY imposent, mot pour mot, dans toutes les langues. */
        public const val SEARCH_PROMPT: String = "Search KLIPY"
    }
}

private const val SEARCH_PAUSE_MS = 300L
private val GifCellSize = 104.dp

/** La grille KLIPY : ses tendances ou la recherche [query], GIF ou stickers, dans l'ordre du fournisseur, et sa mention. */
@Composable
internal fun StickerGifPage(shelf: StickerGifShelf, query: String, accent: Color) {
    val feed = remember(shelf) { KlipyFeed(shelf.search) }
    val shown by feed.state.collectAsState()
    var kind by rememberSaveable { mutableStateOf(KlipyKind.GIFS) }
    val wanted = query.trim()
    val scope = rememberCoroutineScope()
    LaunchedEffect(feed, kind, wanted) {
        if (wanted.isNotEmpty()) delay(SEARCH_PAUSE_MS)
        feed.load(wanted, kind)
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(GifCellSize),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = MeeshySpacing.lg, end = MeeshySpacing.lg, top = MeeshySpacing.sm, bottom = MeeshySpacing.xxxl),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        wide("kind") { GifKindPicker(kind) { kind = it } }
        when (shown.phase) {
            KlipyFeed.Phase.IDLE, KlipyFeed.Phase.LOADING -> wide("loading") {
                Box(Modifier.fillMaxWidth().heightIn(min = 120.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = accent) }
            }
            KlipyFeed.Phase.EMPTY -> wide("empty") { GifStateLine(MeeshyIcons.Search, stringResource(R.string.sticker_gif_empty)) }
            KlipyFeed.Phase.FAILED -> wide("failed") { GifStateLine(MeeshyIcons.WifiOff, stringResource(R.string.sticker_gif_failed)) }
            KlipyFeed.Phase.LOADED -> items(shown.items.size, key = { "${shown.items[it].kind}:${shown.items[it].slug}" }, contentType = { "gif" }) { index ->
                val media = shown.items[index]
                if (index == shown.items.lastIndex) LaunchedEffect(media.slug) { feed.loadMore() }
                GifCell(media, shelf.media) {
                    scope.launch(start = CoroutineStart.UNDISPATCHED) { feed.pick(media, wanted, shelf.onPick) }
                }
            }
        }
        wide("poweredBy") {
            Text(
                text = stringResource(R.string.sticker_gif_powered_by),
                color = MeeshyTheme.tokens.textSecondary,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.sm),
            )
        }
    }
}

private fun LazyGridScope.wide(key: String, content: @Composable () -> Unit) =
    item(key = key, span = { GridItemSpan(maxLineSpan) }, contentType = key) { content() }

@Composable
private fun GifKindPicker(kind: KlipyKind, onChoose: (KlipyKind) -> Unit) = MeeshySegmented(
    label = stringResource(R.string.sticker_gif_kind_label),
    selected = kind,
    onSelect = onChoose,
    options = listOf(
        MeeshySegmentedOption(KlipyKind.GIFS, stringResource(R.string.sticker_gif_kind_gifs)),
        MeeshySegmentedOption(KlipyKind.STICKERS, stringResource(R.string.sticker_gif_kind_stickers)),
    ),
    modifier = Modifier.fillMaxWidth(),
    tone = MeeshySegmentedTone.Theme,
)

@Composable
private fun GifStateLine(glyph: ImageVector, text: String) = Column(
    modifier = Modifier.fillMaxWidth().padding(vertical = MeeshySpacing.xxxl),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
) {
    Icon(glyph, contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(24.dp))
    Text(text, color = MeeshyTheme.tokens.textSecondary, fontSize = 13.sp, textAlign = TextAlign.Center)
}

/** L'aperçu animé d'un média, à ses proportions, chargé du CDN de KLIPY et gardé en mémoire : la bulle envoyée s'en sert aussitôt. */
@Composable
private fun GifCell(media: KlipyMedia, resolver: ProviderMediaResolving, onPick: () -> Unit) {
    val name = media.title.ifEmpty { stringResource(R.string.sticker_gif_item) }
    var bytes by remember(media.slug, media.kind) { mutableStateOf<ByteArray?>(null) }
    LaunchedEffect(media.slug, media.kind) { bytes = resolver.preview(media) }
    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio((media.preview.width.toFloat() / media.preview.height).coerceIn(0.5f, 2f))
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .background(MeeshyTheme.tokens.inputBackground)
            .clickable(role = Role.Button, onClick = onPick)
            .semantics { contentDescription = name },
    ) {
        bytes?.let { loaded ->
            AsyncImage(
                model = providerMediaRequest(loaded, animates = !LocalReduceMotion.current),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}
