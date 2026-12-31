package me.meeshy.app.stories

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.feature.stories.R
import me.meeshy.sdk.link.LinkPreviewFetcher
import me.meeshy.sdk.link.LinkPreviewOutcome
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkPose
import me.meeshy.sdk.model.scene.SceneTypedLink
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards

/**
 * Ce que l'app apprend d'une adresse posée (#26804, #26806, iOS `SceneContentCardProvider.facts(about:)`) : la publication
 * d'un lien suivi, lue avec les droits de l'auteur de la scène, sinon le titre de la page, lu par la passerelle. Rien ne se
 * lève et rien ne s'attend sans fin : une adresse muette se pose avec son hôte seul.
 */
internal class SceneLinkFactsReader(
    private val cards: ContentLinkCards?,
    private val limitMillis: Long = READ_LIMIT_MILLIS,
    private val pageTitle: suspend (String) -> String?,
) {
    suspend fun read(link: SceneTypedLink): SceneLinkFacts = try {
        withTimeoutOrNull(limitMillis) { facts(link.url) } ?: SceneLinkFacts.None
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        SceneLinkFacts.None
    }

    private suspend fun facts(url: String): SceneLinkFacts {
        val target = SceneLinkPose.toResolve(url)
        if (target != null) {
            val state = cards?.states(target)?.firstOrNull { it != ContentLinkCardState.Loading }
            val card = (state as? ContentLinkCardState.Card)?.card ?: return SceneLinkFacts.None
            return SceneLinkFacts(publication = SceneContentRef(card.postId, card.type))
        }
        if (!SceneLinkPose.readsPage(url)) return SceneLinkFacts.None
        return SceneLinkFacts(title = pageTitle(url)?.trim()?.takeIf { it.isNotEmpty() })
    }

    private companion object {
        const val READ_LIMIT_MILLIS = 8_000L
    }
}

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface SceneLinkPageEntryPoint {
    fun linkPreviews(): LinkPreviewFetcher
}

/** La même instance d'une composition à l'autre ; hors application Hilt (aperçus, tests), aucun titre ne se lit. */
@Composable
internal fun rememberSceneLinkFactsReader(): SceneLinkFactsReader {
    val context = LocalContext.current.applicationContext
    val cards = LocalContentLinkCards.current
    return remember(context, cards) {
        val pages = runCatching { EntryPointAccessors.fromApplication(context, SceneLinkPageEntryPoint::class.java).linkPreviews() }.getOrNull()
        SceneLinkFactsReader(cards) { url -> (pages?.fetch(url) as? LinkPreviewOutcome.Resolved)?.metadata?.title }
    }
}

/** Un texte devenu lien se dit à qui ne voit pas la scène, puis se complète de ce que son adresse a à dire. */
@Composable
internal fun BornLinksEffect(viewModel: StoryComposerViewModel) {
    val reader by rememberUpdatedState(rememberSceneLinkFactsReader())
    val sentence by rememberUpdatedState(stringResource(R.string.story_text_became_link))
    val view = LocalView.current
    LaunchedEffect(viewModel) {
        viewModel.bornLinks.collect { born ->
            view.announceForAccessibility(sentence)
            launch { viewModel.onBornLinkRead(born, reader.read(born.link)) }
        }
    }
}
