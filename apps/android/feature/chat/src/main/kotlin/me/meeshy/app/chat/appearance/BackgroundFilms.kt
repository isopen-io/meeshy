package me.meeshy.app.chat.appearance

import androidx.compose.runtime.Stable
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.mapLatest
import me.meeshy.sdk.attachment.AttachmentAddress
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.MediaDownloadPolicyEngine
import me.meeshy.sdk.model.MediaDownloadPreferences
import me.meeshy.sdk.model.MediaKind
import me.meeshy.sdk.model.NetworkCondition
import me.meeshy.sdk.util.resolveMediaUrl

/** Ce qu'une vidéo de fond a à montrer : son image fixe, son film une fois sur l'appareil, ou rien, la pièce a disparu. */
internal sealed interface BackgroundFilm {
    data object Still : BackgroundFilm
    data class Ready(val address: String) : BackgroundFilm
    data object Gone : BackgroundFilm
}

/** D'où vient le film d'un fond (#26356) : la couture que la couche vidéo consomme, remplaçable par un double en test. */
@Stable
internal interface BackgroundFilms {
    /** L'économie de données du système vaut pour le réseau du moment : rien ne se télécharge, rien ne tourne. */
    val dataSaver: Flow<Boolean>

    fun film(attachmentId: String, source: BackgroundPhotoSource): Flow<BackgroundFilm>

    /** La pièce a disparu, m'est refusée ou demande une clé. Une vignette absente ne suffit pas à le dire. */
    suspend fun isGone(attachmentId: String): Boolean
}

/** Le cache média de l'appareil, vu d'un fond. */
internal interface BackgroundFilmCache {
    suspend fun isOnDevice(address: String): Boolean

    /** Range la vidéo d'[address] sous [identity], qui n'échoit pas ; `false` : elle n'est pas là en entier. */
    suspend fun fetch(address: String, identity: String): Boolean
}

/**
 * Déjà sur l'appareil, le film se lit aussitôt, hors ligne compris ; sinon il se télécharge quand le réglage des vidéos
 * l'admet sur ce réseau. L'adresse d'une pièce échoit : elle se redemande à la passerelle, qui rejoue l'appartenance. Une
 * panne n'est pas un verdict, l'image fixe reste et un nouveau réseau retente ; ce qui est déjà arrivé n'est pas repris.
 */
internal class BackgroundFilmLoader(
    private val cache: BackgroundFilmCache,
    private val address: suspend (attachmentId: String) -> AttachmentAddress,
    private val condition: Flow<NetworkCondition>,
    private val preferences: Flow<MediaDownloadPreferences>,
    override val dataSaver: Flow<Boolean>,
    private val apiBaseUrl: String,
) : BackgroundFilms {

    private data class Admission(val condition: NetworkCondition, val downloads: Boolean)

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun film(attachmentId: String, source: BackgroundPhotoSource): Flow<BackgroundFilm> = flow {
        val identity = source.identityUrl
        val known = source.fullUrl.takeUnless { source.authenticated }
        val kept = listOfNotNull(identity, known).firstOrNull { cache.isOnDevice(it) }
        when {
            kept != null -> emit(BackgroundFilm.Ready(kept))
            identity != null -> emit(
                admissions().mapLatest { if (it.downloads) fetched(attachmentId, identity) else null }.filterNotNull().first(),
            )
        }
    }

    override suspend fun isGone(attachmentId: String): Boolean = address(attachmentId) == AttachmentAddress.Gone

    private fun admissions(): Flow<Admission> = combine(condition, preferences, dataSaver) { condition, preferences, saver ->
        Admission(condition, !saver && MediaDownloadPolicyEngine.shouldAutoDownload(MediaKind.VIDEO, condition, preferences))
    }.distinctUntilChanged()

    private suspend fun fetched(attachmentId: String, identity: String): BackgroundFilm? =
        when (val answer = address(attachmentId)) {
            is AttachmentAddress.Fresh ->
                BackgroundFilm.Ready(identity).takeIf { cache.fetch(resolveMediaUrl(answer.url, apiBaseUrl), identity) }
            AttachmentAddress.Gone -> BackgroundFilm.Gone
            AttachmentAddress.Unavailable -> null
        }
}
