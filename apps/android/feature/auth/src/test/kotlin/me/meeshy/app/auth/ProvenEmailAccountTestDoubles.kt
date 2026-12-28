package me.meeshy.app.auth

import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeEnvelope
import me.meeshy.sdk.model.auth.LoginResponse
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.sync.SyncSeqTracker

/**
 * Un compte connecté dont l'adresse se prouve (#26652) : vrais dépôts, seul le réseau est doublé. `GET /auth/me` et
 * `POST /auth/verify-email` rendent les charges de la passerelle, lues par le décodeur de l'application ; la preuve
 * acceptée change ce que la lecture suivante du compte sert.
 */
internal class AccountProvingItsEmail {
    /** Combien de fois le compte a été lu. */
    var reads = 0
        private set

    /** Le réseau tombe : la lecture du compte échoue, la preuve passe encore. */
    var readsFail = false

    /** Le réseau traîne : la lecture du compte part, sa réponse n'arrive qu'une fois ce signal donné. */
    var readsAnswerOn: CompletableDeferred<Unit>? = null

    private var emailProven = false

    private val api = mockk<AuthApi>().also {
        coEvery { it.me() } coAnswers { read() }
        coEvery { it.resendVerification(any()) } returns ApiResponse(success = true)
        coEvery { it.verifyEmail(any()) } coAnswers { proven() }
        coEvery { it.logout(any(), any()) } returns ApiResponse(success = true)
    }
    private val tokens = InMemoryTokenStore(jwt = "jwt")
    val session = SessionRepository(api, tokens)
    val repository = AuthRepository(api, tokens, session, NoTeardown(), SyncSeqTracker())

    val servedAsProven: Boolean get() = session.currentUser.value?.emailVerifiedAt == PROVEN_AT

    private suspend fun read(): ApiResponse<MeEnvelope> {
        reads++
        readsAnswerOn?.await()
        if (readsFail) throw IOException("hors ligne")
        return MeeshyApi.json.decodeFromString(
            ApiResponse.serializer(MeEnvelope.serializer()),
            """{"success":true,"data":{"user":${account(emailProven)}}}""",
        )
    }

    private fun proven(): ApiResponse<LoginResponse> {
        emailProven = true
        return MeeshyApi.json.decodeFromString(
            ApiResponse.serializer(LoginResponse.serializer()),
            """
                {"success":true,"data":{"verified":true,"alreadyVerified":false,"verifiedAt":"$PROVEN_AT","passwordSet":false,
                "message":"ok","user":${account(proven = true)},"token":"proof-jwt","sessionToken":"proof-session",
                "session":{"id":"507f1f77bcf86cd799439012","isTrusted":false},"expiresIn":86400,"adoptWithinSeconds":600}}
            """.trimIndent(),
        )
    }

    private class NoTeardown : SessionTeardown {
        override suspend fun wipe() = Unit
    }

    private companion object {
        const val PROVEN_AT = "2026-12-27T10:00:00.000Z"

        fun account(proven: Boolean): String {
            val proof = if (proven) "\"$PROVEN_AT\"" else "null"
            val activation = if (proven) {
                """{"phase":"done","deadline":null,"missing":["phone"]}"""
            } else {
                """{"phase":"invite","deadline":"2027-01-21T00:00:00.000Z","missing":["email","phone"]}"""
            }
            return """
                {"id":"507f1f77bcf86cd799439011","username":"ana","email":"ana@example.org","firstName":"Ana",
                "lastName":"Doe","displayName":"Ana Doe","bio":null,"avatar":null,"banner":null,"phoneNumber":null,
                "role":"USER","isActive":true,"systemLanguage":"fr","regionalLanguage":"en",
                "customDestinationLanguage":null,"autoTranslateEnabled":true,"isOnline":true,
                "lastActiveAt":"2026-12-27T09:59:00.000Z","emailVerifiedAt":$proof,"phoneVerifiedAt":null,"timezone":null,
                "profileCompletionRate":40,"createdAt":"2026-12-15T00:00:00.000Z","updatedAt":"2026-12-15T00:00:00.000Z",
                "activation":$activation,"permissions":{},
                "profileDecor":{"avatarRing":null,"banner":null,"bannerFrame":null}}
            """.trimIndent()
        }
    }
}
