package me.meeshy.sdk.net.api

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.model.relation.RelationRitualBody
import me.meeshy.sdk.model.relation.RelationRitualConsents
import me.meeshy.sdk.model.relation.RelationRitualPhase
import me.meeshy.sdk.model.relation.LocationAskBody
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckAnswerBody
import me.meeshy.sdk.model.relation.RelationCheckAskBody
import me.meeshy.sdk.model.relation.RelationCheckKind
import me.meeshy.sdk.model.relation.SharedLocationRequestBody
import me.meeshy.sdk.model.relation.SharedLocationRequestKind
import org.junit.Test

/** L'appel du niveau de lien, tel qu'il part — requête capturée derrière le vrai Retrofit. */
class RelationsApiRoutesTest {

    @Test
    fun `lire le niveau appelle relations userId et decode userId et effectiveLevel`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"64b7f0c2a1b2c3d4e5f60718","effectiveLevel":"CLOSE"}}""",
        )

        val served = http.serve(RelationsApi::class.java).byUserId("64b7f0c2a1b2c3d4e5f60718").data!!

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/64b7f0c2a1b2c3d4e5f60718")
        assertThat(served.userId).isEqualTo("64b7f0c2a1b2c3d4e5f60718")
        assertThat(served.effectiveLevel).isEqualTo("CLOSE")
    }

    @Test
    fun `un champ ajoute par le serveur ne casse pas la lecture`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"FRIEND","since":"2026-10-01"}}""",
        )

        assertThat(http.serve(RelationsApi::class.java).byUserId("u").data!!.effectiveLevel).isEqualTo("FRIEND")
    }

    @Test
    fun `le niveau des outils de cercle est lu quand il est servi, absent sinon (#16623)`() = runTest {
        val team = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"PUBLIC","accessLevel":"BLOOD"}}""",
        )
        val older = RecordingHttp(responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"FRIEND"}}""")

        assertThat(team.serve(RelationsApi::class.java).byUserId("u").data!!.accessLevel).isEqualTo("BLOOD")
        assertThat(older.serve(RelationsApi::class.java).byUserId("u").data!!.accessLevel).isNull()
    }

    @Test
    fun `mes cercles appellent relations et lisent chaque lien`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":[{"userId":"u","effectiveLevel":"FRIEND","grantedByMe":"FRIEND",
                "since":null,"progress":{"activeWeeks":2,"needed":4,"missing":[]},"eligibleFor":null}]}""",
        )

        val served = http.serve(RelationsApi::class.java).links().body()!!.data!!.single().toLink()

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/relations")
        assertThat(served.effectiveLevel).isEqualTo(RelationLevel.FRIEND)
        assertThat(served.progress.needed).isEqualTo(4)
    }

    @Test
    fun `mes cercles rejouent leur validateur et demandent les identites (#26653)`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":[{"userId":"u","effectiveLevel":"FRIEND","identity":{"username":"awa",
                "displayName":"Awa","avatar":null,"avatarRing":{"pack":"rings","item":"aurora","origin":"builtin"}}}]}""",
        )

        val link = http.serve(RelationsApi::class.java).links(ifNoneMatch = "\"e1\"", expand = "identity").body()!!.data!!.single()

        assertThat(http.only.header("If-None-Match")).isEqualTo("\"e1\"")
        assertThat(http.only.query).isEqualTo("expand=identity")
        assertThat(link.person()?.name).isEqualTo("Awa")
        assertThat(link.person()?.ring?.item).isEqualTo("aurora")
    }

    @Test
    fun `les etats de proches se lisent en une requete (#26659)`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"states":{"battery":{"items":[]},"sleep":{"items":[]}}}}""",
        )

        val served = http.serve(RelationsApi::class.java).states("battery,sleep").data!!.blocks()

        assertThat(http.only.path).isEqualTo("/api/v1/relations/states")
        assertThat(http.only.queryParameter("kinds")).isEqualTo("battery,sleep")
        assertThat(served.keys).containsExactly(RelativeStateKind.BATTERY, RelativeStateKind.SLEEP)
    }

    @Test
    fun `mes reglages pour une personne se lisent en une requete (#26646)`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u2","accessLevel":"CLOSE","domains":{"battery":{"shared":true}}}}""",
        )

        val served = http.serve(RelationsApi::class.java).groupedSettings("u2", "battery,sleep").data!!

        assertThat(http.only.path).isEqualTo("/api/v1/relations/u2/settings")
        assertThat(http.only.queryParameter("include")).isEqualTo("battery,sleep")
        assertThat(served.level()).isEqualTo(RelationLevel.CLOSE)
        assertThat(served.blocks()?.keys).containsExactly(PersonSettingsDomain.BATTERY)
    }

    @Test
    fun `la table des cercles appelle relations config`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"levels":[{"level":"CLOSE","labelKey":"relation.level.close","icon":"🔥",
                "labels":{"fr":"Proche","en":"Close","pt-BR":"Próximo"}}],"thresholds":{"close.activeWeeks":4},"features":{}}}""",
        )

        val config = http.serve(RelationsApi::class.java).config().data!!

        assertThat(http.only.path).isEqualTo("/api/v1/relations/config")
        assertThat(config.label(RelationLevel.CLOSE, "fr")).isEqualTo("Proche")
        assertThat(config.icon(RelationLevel.CLOSE)).isEqualTo("🔥")
        assertThat(config.label(RelationLevel.CLOSE, "pt")).isEqualTo("Próximo")
        assertThat(config.label(RelationLevel.BLOOD, "fr")).isNull()
    }

    @Test
    fun `ouvrir le rituel n'envoie ni jeton ni consentement`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"token":"t","holdWindowMs":15000}}""")

        val step = http.serve(RelationsApi::class.java)
            .ritual("u", RelationRitualBody(phase = RelationRitualPhase.START.wire)).data!!

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/u/ritual")
        assertThat(http.only.body).isEqualTo("""{"phase":"start"}""")
        assertThat(step.token).isEqualTo("t")
        assertThat(step.holdWindowMs).isEqualTo(15000L)
    }

    @Test
    fun `sceller envoie le jeton et les quatre consentements explicites`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"completed":true,"level":"BLOOD"}}""")
        val consents = RelationRitualConsents.ALL_REFUSED.copy(listeningTitle = true)

        http.serve(RelationsApi::class.java)
            .ritual("u", RelationRitualBody(phase = RelationRitualPhase.CONFIRM.wire, token = "t", consents = consents))

        assertThat(http.only.body).isEqualTo(
            """{"phase":"confirm","token":"t","consents":{"listeningTitle":true,"locationLive":false,"locationHistory":false,"locationProximity":false}}""",
        )
    }

    @Test
    fun `retrograder poste le niveau vise sur relations userId level et lit la vue du lien`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"FRIEND","grantedByMe":"FRIEND",
                "since":null,"progress":{"activeWeeks":0,"needed":4,"missing":[]},"eligibleFor":null}}""",
        )

        val served = http.serve(RelationsApi::class.java).lower("u", RelationLowerBody(level = RelationLevel.FRIEND.wire)).data!!

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/u/level")
        assertThat(http.only.body).isEqualTo("""{"level":"FRIEND"}""")
        assertThat(served.toLink().effectiveLevel).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `le verrou de remontee servi par relations userId se lit, et son absence ne casse rien`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"FRIEND","canRaise":false,
                "raiseBlockedUntil":"2026-12-01T00:00:00.000Z"}}""",
        )

        val served = http.serve(RelationsApi::class.java).byUserId("u").data!!

        assertThat(served.canRaise).isFalse()
        assertThat(served.raiseBlockedUntil).isEqualTo("2026-12-01T00:00:00.000Z")
        val legacy = RecordingHttp(responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"FRIEND"}}""")
        assertThat(legacy.serve(RelationsApi::class.java).byUserId("u").data!!.raiseBlockedUntil).isNull()
    }

    @Test
    fun `la sortie volontaire (#14684) se lit dans le niveau, et son absence ne casse rien`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"PUBLIC","autoExit":true,"autoExitAvailable":true}}""",
        )

        val served = http.serve(RelationsApi::class.java).byUserId("u").data!!

        assertThat(served.autoExit).isTrue()
        assertThat(served.autoExitAvailable).isTrue()
        val legacy = RecordingHttp(responseBody = """{"success":true,"data":{"userId":"u","effectiveLevel":"PUBLIC"}}""")
        assertThat(legacy.serve(RelationsApi::class.java).byUserId("u").data!!.autoExit).isNull()
        assertThat(legacy.serve(RelationsApi::class.java).byUserId("u").data!!.autoExitAvailable).isNull()
    }

    @Test
    fun `l'ecoute de mes liens appelle relations now-playing et lit la charge tronquee`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"items":[""" +
                """{"userId":"u1","category":"music","updatedAt":"2026-11-07T12:00:00.000Z","expiresAt":"2026-11-07T12:15:00.000Z"},""" +
                """{"userId":"u2","category":"video","title":"Un film","source":"Meeshy","updatedAt":"2026-11-07T12:00:00.000Z","expiresAt":"2026-11-07T12:15:00.000Z"}]}}""",
        )

        val served = http.serve(RelationsApi::class.java).nowPlaying().data!!

        assertThat(http.only.method).isEqualTo("GET")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/now-playing")
        assertThat(served.items.map { Triple(it.category, it.title, it.source) })
            .containsExactly(Triple("music", null, null), Triple("video", "Un film", "Meeshy")).inOrder()
    }

    @Test
    fun `redemander une position poste relations userId location request avec kind reask (#22646)`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"requestedAt":"2026-12-07T10:00:00.000Z"}}""")

        val served = http.serve(RelationsApi::class.java)
            .requestLocation("64b7f0c2a1b2c3d4e5f60718", SharedLocationRequestBody(SharedLocationRequestKind.REASK.wire))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/64b7f0c2a1b2c3d4e5f60718/location/request")
        assertThat(http.only.body).isEqualTo("""{"kind":"reask"}""")
        assertThat(served.data?.requestedAt).isEqualTo("2026-12-07T10:00:00.000Z")
    }

    @Test
    fun `Tu es ou poste relations userId location ask, sans position jointe tant qu'Android n'en joint pas (#23317)`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"askId":"0123456789abcdef0123456789abcdef","askedAt":"2026-12-11T10:00:00.000Z"}}""")

        val served = http.serve(RelationsApi::class.java).askLocation("64b7f0c2a1b2c3d4e5f60718", LocationAskBody())

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/64b7f0c2a1b2c3d4e5f60718/location/ask")
        assertThat(http.only.body).isEqualTo("{}")
        assertThat(served.data?.askId).isEqualTo("0123456789abcdef0123456789abcdef")
    }

    @Test
    fun `tu vas bien part en POST relations userId check ask avec le type wellbeing`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"askId":"0123456789abcdef0123456789abcdef","kind":"wellbeing","askedAt":"2026-12-21T10:00:00.000Z"}}""",
        )

        val served = http.serve(RelationsApi::class.java)
            .askCheck("64b7f0c2a1b2c3d4e5f60718", RelationCheckAskBody.of(RelationCheckKind.WELLBEING))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/64b7f0c2a1b2c3d4e5f60718/check/ask")
        assertThat(http.only.body).isEqualTo("""{"kind":"wellbeing"}""")
        assertThat(served.data?.askId).isEqualTo("0123456789abcdef0123456789abcdef")
    }

    @Test
    fun `dispo pour un appel part avec le type call`() = runTest {
        val http = RecordingHttp(responseBody = """{"success":true,"data":{"kind":"call"}}""")

        http.serve(RelationsApi::class.java).askCheck("u", RelationCheckAskBody.of(RelationCheckKind.CALL))

        assertThat(http.only.body).isEqualTo("""{"kind":"call"}""")
    }

    @Test
    fun `repondre part en POST relations checks askId answer avec la reponse servie au fil`() = runTest {
        val http = RecordingHttp(
            responseBody = """{"success":true,"data":{"kind":"call","answer":"not-now","answeredAt":"2026-12-21T10:01:00.000Z"}}""",
        )

        val served = http.serve(RelationsApi::class.java)
            .answerCheck("0123456789abcdef0123456789abcdef", RelationCheckAnswerBody.of(RelationCheckAnswer.NOT_NOW))

        assertThat(http.only.method).isEqualTo("POST")
        assertThat(http.only.path).isEqualTo("/api/v1/relations/checks/0123456789abcdef0123456789abcdef/answer")
        assertThat(http.only.body).isEqualTo("""{"answer":"not-now"}""")
        assertThat(served.data?.answer).isEqualTo("not-now")
    }
}
