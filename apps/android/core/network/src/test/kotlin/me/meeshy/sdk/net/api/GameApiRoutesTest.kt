package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.game.GamePrivacyRequest
import me.meeshy.sdk.model.game.GameWriteRequest
import me.meeshy.sdk.model.game.LeagueConsentRequest
import me.meeshy.sdk.model.game.ShowcaseVisibility
import me.meeshy.sdk.model.game.ShowcaseVisibilityRequest
import org.junit.Test

/** Les routes du jeu (pages et écritures), telles qu'elles partent — requête capturée derrière le vrai Retrofit. */
class GameApiRoutesTest {

    private fun game(http: RecordingHttp) = http.serve(GameApi::class.java)

    @Test
    fun `les trois lectures appellent leur route sans corps`() = runTest {
        val http = RecordingHttp()
        val api = game(http)

        api.leagueWeek()
        api.leagueFriends()
        api.settings()

        assertThat(http.requests.map { it.method to it.path }).containsExactly(
            "GET" to "/api/v1/me/game/league/week",
            "GET" to "/api/v1/me/game/league/friends",
            "GET" to "/api/v1/me/game/privacy",
        ).inOrder()
    }

    @Test
    fun `le consentement poste l identifiant d intention et le choix`() = runTest {
        val http = RecordingHttp()

        game(http).setLeagueConsent(LeagueConsentRequest(requestId = "req-12345678", consent = true))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/league/consent")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678","consent":true}""")
    }

    @Test
    fun `masquer le jeu met un seul interrupteur et laisse l autre absent`() = runTest {
        val http = RecordingHttp()

        game(http).setPrivacy(GamePrivacyRequest(requestId = "req-12345678", gameHidden = true))

        assertThat(http.only.method).isEqualTo("PUT")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/privacy")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678","gameHidden":true}""")
    }

    @Test
    fun `fermer les visibilites met les quatre facettes a moi seul`() = runTest {
        val http = RecordingHttp()
        val me = ShowcaseVisibility.Me

        game(http).setVisibility(ShowcaseVisibilityRequest(requestId = "req-12345678", showcase = me, rank = me, treasury = me, atlas = me))

        assertThat(http.only.method).isEqualTo("PUT")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/visibility")
        assertThat(http.only.body)
            .isEqualTo("""{"requestId":"req-12345678","showcase":"me","rank":"me","treasury":"me","atlas":"me"}""")
    }

    @Test
    fun `changer un acte poste l identifiant d intention sur la mission nommee`() = runTest {
        val http = RecordingHttp()

        game(http).rerollMission("m-17", GameWriteRequest("req-12345678"))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/missions/m-17/reroll")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678"}""")
    }

    @Test
    fun `un identifiant de mission avec une barre ne sort jamais de son segment`() = runTest {
        val http = RecordingHttp()

        game(http).rerollMission("a/b", GameWriteRequest("req-12345678"))

        assertThat(http.only.path).isEqualTo("/api/v1/me/game/missions/a%2Fb/reroll")
    }

    @Test
    fun `les cinq gestes sans parametre postent leur seul identifiant d intention`() = runTest {
        val http = RecordingHttp()
        val api = game(http)
        val body = GameWriteRequest("req-12345678")

        api.claimChest(body)
        api.buyFlameFreeze(body)
        api.relightFlame(body)
        api.buySeasonSeal(body)
        api.passPrestige(body)

        assertThat(http.requests.map { it.method to it.path }).containsExactly(
            "POST" to "/api/v1/me/game/chest/claim",
            "POST" to "/api/v1/me/game/flame/freezes",
            "POST" to "/api/v1/me/game/flame/relight",
            "POST" to "/api/v1/me/game/season/seal",
            "POST" to "/api/v1/me/game/prestige",
        ).inOrder()
        assertThat(http.requests.map { it.body }.toSet()).containsExactly("""{"requestId":"req-12345678"}""")
    }

    @Test
    fun `marquer le guide vu envoie les cles et leur identifiant`() = runTest {
        val http = RecordingHttp()

        game(http).markGuideSeen(me.meeshy.sdk.model.game.GuideSeenRequest("req-12345678", listOf("onboarding.welcome")))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/guide/seen")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678","keys":["onboarding.welcome"]}""")
    }

    @Test
    fun `reclamer une halte nomme son numero dans le chemin`() = runTest {
        val http = RecordingHttp()

        game(http).claimSeasonStep(12, GameWriteRequest("req-12345678"))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/season/steps/12/claim")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678"}""")
    }

    @Test
    fun `ranger la vitrine met l ordre et son identifiant`() = runTest {
        val http = RecordingHttp()

        game(http).setShowcaseOrder(me.meeshy.sdk.model.game.ShowcaseOrderRequest("req-12345678", listOf("a", "b")))

        assertThat(http.only.method).isEqualTo("PUT")
        assertThat(http.only.path).isEqualTo("/api/v1/me/game/showcase/order")
        assertThat(http.only.body).isEqualTo("""{"requestId":"req-12345678","order":["a","b"]}""")
    }

    @Test
    fun `le nom de joute se met et l alliance s invite puis s accepte et s abandonne sur le duo nomme`() = runTest {
        val http = RecordingHttp()
        val api = game(http)

        api.setLeaguePseudonym(me.meeshy.sdk.model.game.LeaguePseudonymRequest("req-12345678", "Aube_7"))
        api.inviteToDuo(me.meeshy.sdk.model.game.DuoInviteRequest("req-12345678", "u1"))
        api.acceptDuo("duo1", GameWriteRequest("req-12345678"))
        api.abandonDuo("duo1", GameWriteRequest("req-12345678"))

        assertThat(http.requests.map { it.method to it.path }).containsExactly(
            "PUT" to "/api/v1/me/game/league/pseudonym",
            "POST" to "/api/v1/me/game/duo/invite",
            "POST" to "/api/v1/me/game/duo/duo1/accept",
            "POST" to "/api/v1/me/game/duo/duo1/abandon",
        ).inOrder()
        assertThat(http.requests[0].body).isEqualTo("""{"requestId":"req-12345678","pseudonym":"Aube_7"}""")
        assertThat(http.requests[1].body).isEqualTo("""{"requestId":"req-12345678","friendId":"u1"}""")
    }

    @Test
    fun `les nouvelles lectures et ecritures partent vers leur route avec leur corps`() = runTest {
        val http = RecordingHttp()
        val api = game(http)

        api.userShowcase("u1")
        api.seasonArchive(3)
        api.leagueWeekArchive("2026-10-26")
        api.setFrameAtmosphere(me.meeshy.sdk.model.game.FrameAtmosphereRequest("req-12345678", "aurora"))
        api.setPhotoInvitations(me.meeshy.sdk.model.game.PhotoInvitationsRequest("req-12345678", "major"))
        api.markPhotoMomentsPresented(me.meeshy.sdk.model.game.PhotoMomentsRequest("req-12345678", listOf("s1")))
        api.markPhotoMomentsKept(me.meeshy.sdk.model.game.PhotoMomentsRequest("req-12345678", listOf("s1", "s2")))

        assertThat(http.requests.map { it.method to it.path }).containsExactly(
            "GET" to "/api/v1/users/u1/game/showcase",
            "GET" to "/api/v1/me/game/seasons/3",
            "GET" to "/api/v1/me/game/league/weeks/2026-10-26",
            "PUT" to "/api/v1/me/game/frames/atmosphere",
            "PUT" to "/api/v1/me/game/photo-moments/invitations",
            "POST" to "/api/v1/me/game/photo-moments/presented",
            "POST" to "/api/v1/me/game/photo-moments/kept",
        ).inOrder()
        assertThat(http.requests[3].body).isEqualTo("""{"requestId":"req-12345678","atmosphere":"aurora"}""")
        assertThat(http.requests[4].body).isEqualTo("""{"requestId":"req-12345678","invitations":"major"}""")
        assertThat(http.requests[5].body).isEqualTo("""{"requestId":"req-12345678","stepIds":["s1"]}""")
        assertThat(http.requests[6].body).isEqualTo("""{"requestId":"req-12345678","stepIds":["s1","s2"]}""")
    }

    @Test
    fun `le defi de groupe lit la semaine d une conversation et poste le choix avec son intention`() = runTest {
        val http = RecordingHttp()
        val api = game(http)

        api.groupChallengeWeek("6650a1b2c3d4e5f601234567")
        api.chooseGroupChallenge(
            "6650a1b2c3d4e5f601234567",
            me.meeshy.sdk.model.game.GroupChallengeChooseRequest("req-12345678", "group-voice"),
        )

        assertThat(http.requests.map { it.method to it.path }).containsExactly(
            "GET" to "/api/v1/me/game/group-challenges/6650a1b2c3d4e5f601234567",
            "POST" to "/api/v1/me/game/group-challenges/6650a1b2c3d4e5f601234567/choose",
        ).inOrder()
        assertThat(http.requests[1].body).isEqualTo("""{"requestId":"req-12345678","templateKey":"group-voice"}""")
    }

    @Test
    fun `le calendrier rejoue l ETag et le 304 se rend sans corps`() = runTest {
        val http = RecordingHttp(status = 304, responseBody = "")
        val api = game(http)

        val response = api.seasonCalendar(ifNoneMatch = "W/\"abc\"")

        assertThat(http.only.path).isEqualTo("/api/v1/me/game/seasons/calendar")
        assertThat(http.only.header("If-None-Match")).isEqualTo("W/\"abc\"")
        assertThat(response.code()).isEqualTo(304)
        assertThat(response.body()).isNull()
    }

    @Test
    fun `le calendrier sans ETag n envoie pas l en-tete`() = runTest {
        val http = RecordingHttp()

        game(http).seasonCalendar()

        assertThat(http.only.header("If-None-Match")).isNull()
    }

    @Test
    fun `le corps brut d un refus 409 se lit sur la reponse d une ecriture`() = runTest {
        val http = RecordingHttp(status = 409, responseBody = """{"success":false,"code":"LEAGUE_LOCKED"}""")

        val response = game(http).setFrameAtmosphere(me.meeshy.sdk.model.game.FrameAtmosphereRequest("req-12345678", "aurora"))

        assertThat(response.code()).isEqualTo(409)
        assertThat(response.errorBody()?.string()).contains("LEAGUE_LOCKED")
    }
}
