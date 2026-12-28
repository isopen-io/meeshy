package me.meeshy.app.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.ui.component.composer.ComposerPanelPageSearch
import me.meeshy.ui.component.composer.LocalComposerPanelPageSearch

/** Les noms montrés du Kernel, repliés pour la recherche, en mémoire : une seule fois par lecture de la bibliothèque. */
internal class KernelNames(val listed: List<KernelEntry>, private val shown: KernelShownNames) {
    private val folded: Map<String, String> by lazy { listed.associate { it.id to haystack(it) } }

    fun found(entries: List<KernelEntry>, query: ComposerPanelQuery): List<KernelEntry> =
        entries.filter { query.matches(folded[it.id] ?: haystack(it)) }

    private fun haystack(entry: KernelEntry): String = ComposerPanelQuery.haystack(shown.of(entry.manifest))
}

/** La recherche du panneau tant qu'elle a un texte (iOS `KernelSearch`) : par le NOM, sur l'appareil, jamais envoyée. */
internal class KernelSearch(
    private val query: ComposerPanelQuery,
    private val names: KernelNames,
    private val host: ComposerPanelPageSearch,
    private val isReading: Boolean,
    private val filterName: String,
) {
    val isEverywhere: Boolean = host.isEverywhere()

    fun found(entries: List<KernelEntry> = names.listed): List<KernelEntry> = names.found(entries, query)

    @Composable
    fun Nothing() {
        host.nothing(ComposerPanelSearchOutcome.of(isSearching = true, inFilter = 0, isReading = isReading) { found().size }, filterName)
    }
}

/** Ce que l'accueil cherche ; `null` sans texte, ou hors du panneau. Quitter l'accueil efface le texte et retire le champ. */
@Composable
internal fun rememberKernelSearch(library: KernelLibraryState, readable: Set<KernelCategory>, filterName: String): KernelSearch? {
    val host = LocalComposerPanelPageSearch.current ?: return null
    val shown = rememberKernelShownNames()
    val names = remember(library.entries, shown) { KernelNames(KernelCategory.entries.flatMap { library.entries[it].orEmpty() }, shown) }
    val isSearchable = names.listed.isNotEmpty()
    LaunchedEffect(host, isSearchable) { host.onSearchable(isSearchable) }
    DisposableEffect(host) {
        onDispose {
            host.onWrite("")
            host.onSearchable(false)
        }
    }
    val query = ComposerPanelQuery(host.text())
    if (query.isEmpty || !isSearchable) return null
    return KernelSearch(query, names, host, isReading = readable.any { library.entries[it] == null }, filterName = filterName)
}
