package me.meeshy.app.stories

import android.content.Context
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import coil.compose.AsyncImage
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.launch
import me.meeshy.feature.stories.R
import me.meeshy.sdk.integrations.KlipyProviding
import me.meeshy.sdk.model.sticker.MeeInstantCatalog
import me.meeshy.sdk.model.sticker.StickerUsageEntry
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.sticker.StickerLibraryStore
import me.meeshy.sdk.sticker.StickerPackStore
import me.meeshy.sdk.sticker.StickerUsageStore
import me.meeshy.sdk.sticker.SubjectLifting
import me.meeshy.ui.component.game.MeeFigure
import me.meeshy.ui.sticker.StickerCapabilities
import me.meeshy.ui.sticker.StickerConstruction
import me.meeshy.ui.sticker.StickerEmojiCategory
import me.meeshy.ui.sticker.StickerGifShelf
import me.meeshy.ui.sticker.StickerLibraryShelf
import me.meeshy.ui.sticker.StickerLibraryThumb
import me.meeshy.ui.sticker.StickerPackShopPage
import me.meeshy.ui.sticker.StickerPlacementDestination
import me.meeshy.ui.sticker.StickerSceneShelf
import me.meeshy.ui.sticker.StickerSheet
import me.meeshy.ui.sticker.StickerTemplateArtwork

@EntryPoint
@InstallIn(SingletonComponent::class)
interface StoryStickerSheetEntryPoint {
    fun stickerUsageStore(): StickerUsageStore
    fun sessionRepository(): SessionRepository
    fun stickerPackStore(): StickerPackStore
    fun stickerLibraryStore(): StickerLibraryStore
    fun subjectLifting(): SubjectLifting
    fun meeshyConfig(): MeeshyConfig
    fun klipy(): KlipyProviding
}

/** Ce que la feuille du compositeur et le « Faire un sticker » d'un média partagent : les magasins et les octets. */
internal class StoryStickerKit(val entryPoint: StoryStickerSheetEntryPoint, val images: StoryStickerImages)

@Composable
internal fun rememberStoryStickerKit(): StoryStickerKit {
    val context: Context = LocalContext.current
    val kit = remember(context) {
        val entryPoint = EntryPointAccessors.fromApplication(context.applicationContext, StoryStickerSheetEntryPoint::class.java)
        StoryStickerKit(entryPoint, StoryStickerImages(context.applicationContext, entryPoint.stickerLibraryStore(), entryPoint.subjectLifting()))
    }
    val accountId = kit.entryPoint.sessionRepository().currentUserId
    LaunchedEffect(accountId) { kit.entryPoint.stickerLibraryStore().adopt(accountId) }
    return kit
}

/**
 * La feuille de stickers du compositeur, avec TOUTES ses capacités (#13847), une seule vue à plat (#23116) : Mee, Meo,
 * Mee & Meo, les packs installés, Mes stickers, les Instants et leurs cadres, les Smileys et la Boutique. Un choix passe par
 * [StickerChoiceRoute] puis se pose sur la scène ; une capacité que l'appareil ne sert pas (détourage, presse-papiers
 * sans image) n'a pas de porte. Une scène y gagne un lien, une mention et la carte d'une publication ([rememberStorySceneShelf]) :
 * ils s'ouvrent au toucher, ce qu'un message ne fait pas. Glue : rien ne se décide ici.
 */
@Composable
internal fun StoryStickerSheetPanel(viewModel: StoryComposerViewModel, onDismiss: () -> Unit) {
    val kit = rememberStoryStickerKit()
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val imageModel: (String) -> Any? = { url -> url.takeIf { it.isNotBlank() }?.let { ComposerMediaAddress.of(it, viewModel.mediaBaseUrl) } }
    val capabilities = rememberStoryStickerCapabilities(kit, imageModel, scene = rememberStorySceneShelf(viewModel, onDismiss))
    val destination = remember(viewModel, kit) {
        StickerPlacementDestination { choice ->
            val route = StickerChoiceRoute.of(choice, kit.entryPoint.stickerPackStore().packs.value, Instant.now(), ZoneId.systemDefault(), locale)
            viewModel.onStickerRoute(route, kit.images, imageModel)
        }
    }
    StickerSheet(
        capabilities = capabilities,
        usage = kit.entryPoint.stickerUsageStore(),
        destination = destination,
        onDismiss = onDismiss,
        accountId = kit.entryPoint.sessionRepository().currentUserId,
    )
}

/** Ce que la feuille gagne au-dessus d'une scène (#26804, #26805, #26806) : la lecture d'une adresse et le sélecteur de personnes du « ⋯ ». */
@Composable
private fun rememberStorySceneShelf(viewModel: StoryComposerViewModel, onDismiss: () -> Unit): StickerSceneShelf {
    val reader = rememberSceneLinkFactsReader()
    val dismiss by rememberUpdatedState(onDismiss)
    return remember(viewModel, reader) {
        StickerSceneShelf(facts = reader::read) {
            val state by viewModel.state.collectAsStateWithLifecycle()
            StoryMentionSheet(referenced = state.referenced, onCancel = { dismiss() }) { kept, people, mode ->
                viewModel.onReferencesEdited(kept, people, mode)
                dismiss()
            }
        }
    }
}

/**
 * TOUTES les capacités de la feuille (#13847) : Mee, Meo, Mee & Meo, les packs installés, Mes stickers, les cadres à mots
 * et d'heure, les Instants de Mee (#14345), les Smileys et la Boutique. La scène d'une story et le
 * composeur des conversations (#14334) montrent la même feuille, Instants compris (#22970, iOS `meeInstantsProvided` sur
 * les deux) ; seule la destination diffère, et [gif], que seule une
 * conversation sait envoyer (#22993), et [scene], que seule une scène sait ouvrir.
 */
@Composable
internal fun rememberStoryStickerCapabilities(
    kit: StoryStickerKit,
    imageModel: (String) -> Any?,
    gif: StickerGifShelf? = null,
    scene: StickerSceneShelf? = null,
): StickerCapabilities {
    val packStore = kit.entryPoint.stickerPackStore()
    val library = kit.entryPoint.stickerLibraryStore()
    val packs by packStore.packs.collectAsStateWithLifecycle()
    val catalogue by packStore.catalogue.collectAsStateWithLifecycle()
    val packState by packStore.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var packsAsked by remember(packStore) { mutableStateOf(false) }
    LaunchedEffect(packStore) {
        packStore.refresh()
        packsAsked = true
    }
    val openedAt = remember { Instant.now() }
    val shelf = rememberStickerLibraryShelf(kit, library)
    return StickerCapabilities(
        emojiCategories = StickerCategory.values().map { StickerEmojiCategory(it.name, it.label(), StickerCatalog.inCategory(it)) },
        emojiSearch = { query -> StickerCatalog.search(query) },
        installedPacks = packs,
        isReadingPacks = packs == null && !packsAsked,
        hasMee = true,
        packImage = imageModel,
        posesPacks = true,
        construction = StickerConstruction(library = shelf, openedAt = openedAt, instants = true),
        shop = {
            StickerShopReading(packStore::loadCatalogue)
            StickerPackShopPage(catalogue, packState, onToggle = { slug ->
                scope.launch { packStore.setInstalled(slug, !packStore.state.value.isInstalled(slug)) }
            }, imageModel = imageModel)
        },
        entryContent = { entry, modifier -> StickerEntryArt(entry, library, modifier) },
        gif = gif,
        scene = scene,
    )
}

/** Mes stickers : une photo détourée ou une image collée y a sa vignette et son anneau dès le choix (#26812). */
@Composable
private fun rememberStickerLibraryShelf(kit: StoryStickerKit, library: StickerLibraryStore): StickerLibraryShelf {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val items by library.items.collectAsStateWithLifecycle()
    val liftServed by produceState(false, kit) { value = kit.images.isLiftServed() }
    val canPaste by produceState(kit.images.clipboardHoldsImage(), kit) {
        val stop = kit.images.watchClipboard { value = kit.images.clipboardHoldsImage() }
        awaitDispose(stop)
    }
    val arriving = remember(kit) { mutableStateListOf<StickerLibraryThumb>() }
    fun keep(uri: Uri, work: suspend (Uri) -> StickerLiftOutcome?) {
        val thumb = StickerLibraryThumb(UUID.randomUUID().toString(), uri)
        arriving += thumb
        scope.launch {
            try {
                work(uri)?.let(context::sayLift)
            } finally {
                arriving -= thumb
            }
        }
    }
    val lift = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        uri?.let { keep(it, kit.images::liftIntoLibrary) }
    }
    val onPaste: () -> Unit = {
        val image = kit.images.clipboardImage()
        if (image == null) context.sayLift(StickerLiftOutcome.Unreadable)
        else keep(image) { uri -> StickerLiftOutcome.Unreadable.takeIf { kit.images.pasteIntoLibrary(uri) == null } }
    }
    val onLift: () -> Unit = { lift.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    return StickerLibraryShelf(
        items = items.map { StickerLibraryThumb(it.id, it.file) },
        onPaste = onPaste.takeIf { canPaste },
        onLift = onLift.takeIf { liftServed },
        arriving = arriving.toList(),
    )
}

/** La Boutique se lit quand son onglet se montre, jamais à l'ouverture du panneau : l'étagère n'en a pas besoin (#26655). */
@Composable
internal fun StickerShopReading(load: suspend () -> Unit) {
    LaunchedEffect(Unit) { load() }
}

/** Le dessin d'une entrée non-emoji des Favoris et des Récents : un film de Mee, un gabarit, une vignette de Mes stickers. */
@Composable
private fun StickerEntryArt(entry: StickerUsageEntry, library: StickerLibraryStore, modifier: Modifier) {
    Box(modifier.size(ENTRY_SIDE), contentAlignment = Alignment.Center) {
        when (entry.kind) {
            StickerUsageEntry.Kind.MEE -> MeeFigure(filmId = entry.value, side = ENTRY_SIDE, animates = false)
            StickerUsageEntry.Kind.TEMPLATE -> StickerTemplateArtwork(entry.value, emptyMap(), body = 6.dp)
            StickerUsageEntry.Kind.LIBRARY -> library.file(entry.value)?.let { AsyncImage(model = it, contentDescription = null) }
            StickerUsageEntry.Kind.EMOJI -> Unit
        }
    }
}

private val ENTRY_SIDE = 40.dp

/** Pose sur la scène ce que la feuille a choisi ; les stickers image (Mee, pack, Mes stickers, Instant) passent d'abord par leurs octets. */
internal fun StoryComposerViewModel.onStickerRoute(route: StickerChoiceRoute?, images: StoryStickerImages, imageModel: (String) -> Any?) {
    when (route) {
        null -> Unit
        is StickerChoiceRoute.Glyph -> onAddSticker(route.emoji)
        is StickerChoiceRoute.Template -> onAddTemplateSticker(route.templateId, route.slots)
        is StickerChoiceRoute.MeeImage -> viewModelScope.launch { images.meePose(route.stickerId, route.emoji)?.let(::onAddImageSticker) }
        is StickerChoiceRoute.PackImage -> (imageModel(route.fileUrl) as? String)?.let { onAddImageSticker(images.packPose(it, route.emoji)) }
        is StickerChoiceRoute.LibraryImage -> images.libraryPose(route.itemId)?.let(::onAddImageSticker)
        is StickerChoiceRoute.InstantImage -> viewModelScope.launch { onAddInstantSticker(route, images) }
    }
}

/** Un Instant se pose en image fixe avec ses mots ; un film illisible se pose en son emoji, comme iOS (#22970). */
private suspend fun StoryComposerViewModel.onAddInstantSticker(route: StickerChoiceRoute.InstantImage, images: StoryStickerImages) {
    val pose = images.instantPose(route.instantId, route.slots)
    if (pose != null) return onAddImageSticker(pose)
    MeeInstantCatalog.byId(route.instantId)?.let { onAddSticker(it.emoji) }
}

/** Dit l'issue d'un détourage, d'un mot : gardé dans Mes stickers, aucun sujet, image illisible. */
internal fun Context.sayLift(outcome: StickerLiftOutcome) {
    val message = when (outcome) {
        is StickerLiftOutcome.Saved -> R.string.story_sticker_lift_saved
        StickerLiftOutcome.NoSubject -> R.string.story_sticker_lift_no_subject
        StickerLiftOutcome.Unreadable -> R.string.story_sticker_lift_unreadable
    }
    Toast.makeText(this, getString(message), Toast.LENGTH_SHORT).show()
}
