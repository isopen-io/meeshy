package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.conversationinfo.ConversationTypeKind
import org.junit.Test

/**
 * Le défi de groupe de la semaine sur Android (#21074) : iso de `GameGroupChallengeTests` (SDK iOS, #21073), donc de
 * la loi d'affichage du web (`apps/web/src/lib/view/group-challenge.ts`, #21069).
 */
class GameGroupChallengeTest {

    private val messages = GroupChallengeOffer(key = "group-messages", partTarget = 20, commonTarget = 60)
    private val voice = GroupChallengeOffer(key = "group-voice", partTarget = 3, commonTarget = 9)

    private fun week(
        eligible: Boolean = true,
        proposals: List<GroupChallengeOffer> = listOf(messages, voice),
        chosen: GroupChallengeOffer? = null,
    ) = GroupChallengeWeek(weekKey = "2026-11-30", eligible = eligible, proposals = proposals, chosen = chosen)

    @Test
    fun `la semaine servie se lit, proposes et choisi nul`() {
        val read = GroupChallengeWeek.parse(
            """{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60},{"key":"group-voice","partTarget":3,"commonTarget":9}],"chosen":null}""",
        )
        assertThat(read).isEqualTo(week())
    }

    @Test
    fun `une proposition illisible est ecartee, la semaine reste lisible`() {
        val read = GroupChallengeWeek.parse(
            """{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60},{"key":"","partTarget":3,"commonTarget":9},{"key":"group-voice","partTarget":-1,"commonTarget":9},{"oups":1}],"chosen":null}""",
        )
        assertThat(read?.proposals).containsExactly(messages)
    }

    @Test
    fun `une semaine sans cle, sans drapeau ou au choix illisible est illisible`() {
        assertThat(GroupChallengeWeek.parse("""{"eligible":true,"proposals":[],"chosen":null}""")).isNull()
        assertThat(GroupChallengeWeek.parse("""{"weekKey":"2026-11-30","proposals":[],"chosen":null}""")).isNull()
        assertThat(GroupChallengeWeek.parse("""{"weekKey":"2026-11-30","eligible":true,"proposals":[],"chosen":{"key":7}}""")).isNull()
        assertThat(GroupChallengeWeek.parse("pas du json")).isNull()
        assertThat(GroupChallengeWeek.parse(null)).isNull()
    }

    @Test
    fun `sans tableau de propositions, la semaine se lit sans proposition`() {
        assertThat(GroupChallengeWeek.parse("""{"weekKey":"2026-11-30","eligible":false,"chosen":null}"""))
            .isEqualTo(week(eligible = false, proposals = emptyList()))
    }

    @Test
    fun `un serveur plus recent peut ajouter l'avancee sans rien casser`() {
        val read = GroupChallengeWeek.parse(
            """{"weekKey":"2026-11-30","eligible":false,"proposals":[],"chosen":{"key":"group-voice","partTarget":3,"commonTarget":9},"progress":{"total":4,"mine":1,"commonTarget":9,"done":false,"sign":null}}""",
        )
        assertThat(read?.chosen).isEqualTo(voice)
    }

    @Test
    fun `on ne demande la semaine qu'a un membre inscrit, jeu visible, dans un groupe`() {
        assertThat(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.GROUP, signedIn = true, gameHidden = false)).isTrue()
        assertThat(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.PUBLIC, signedIn = true, gameHidden = false)).isTrue()
        assertWithMessage("un tête-à-tête n'en a pas")
            .that(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.DIRECT, signedIn = true, gameHidden = false)).isFalse()
        assertThat(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.COMMUNITY, signedIn = true, gameHidden = false)).isFalse()
        assertWithMessage("« Jeu masqué » le tait")
            .that(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.GROUP, signedIn = true, gameHidden = true)).isFalse()
        assertThat(GameGroupChallengeLaw.mayAsk(ConversationTypeKind.GROUP, signedIn = false, gameHidden = false)).isFalse()
        assertWithMessage("une fiche dont le genre n'est pas encore lu ne demande rien")
            .that(GameGroupChallengeLaw.mayAsk(null, signedIn = true, gameHidden = false)).isFalse()
    }

    @Test
    fun `rien tant qu'aucune semaine n'est lue, ni pour un groupe ineligible ou sans proposition`() {
        assertThat(GameGroupChallengeLaw.view(null)).isEqualTo(GroupChallengeView.Hidden)
        assertThat(GameGroupChallengeLaw.view(week(eligible = false))).isEqualTo(GroupChallengeView.Hidden)
        assertThat(GameGroupChallengeLaw.view(week(proposals = emptyList()))).isEqualTo(GroupChallengeView.Hidden)
    }

    @Test
    fun `le groupe n'a pas choisi, ses defis proposes et il a choisi, ce defi, meme passe sous trois membres`() {
        assertThat(GameGroupChallengeLaw.view(week())).isEqualTo(GroupChallengeView.Choose(listOf(messages, voice)))
        assertThat(GameGroupChallengeLaw.view(week(eligible = false, proposals = emptyList(), chosen = voice)))
            .isEqualTo(GroupChallengeView.Chosen(voice))
    }

    @Test
    fun `le choix applique avant la reponse prend les cibles servies et une cle hors des proposes ne change rien`() {
        assertThat(GameGroupChallengeLaw.withChosen(week(), "group-voice").chosen).isEqualTo(voice)
        assertThat(GameGroupChallengeLaw.withChosen(week(), "group-unknown").chosen).isNull()
        assertThat(GameGroupChallengeLaw.withChosen(week(chosen = messages), "group-unknown").chosen).isEqualTo(messages)
    }

    @Test
    fun `les defis et les refus connus sont ceux du contrat partage`() {
        assertThat(GameGroupChallengeLaw.NAMED_TEMPLATES)
            .containsExactly("group-messages", "group-voice", "group-reactions", "group-prism").inOrder()
        assertThat(GroupChallengeRefusal.entries.map { it.wire })
            .containsExactly("not-member", "not-a-group", "already-chosen", "not-offered").inOrder()
        assertThat(GameGroupChallengeLaw.namedTemplate("group-prism")).isEqualTo("group-prism")
        assertThat(GameGroupChallengeLaw.namedTemplate("group-dance")).isNull()
    }

    @Test
    fun `un refus du defi dit sa raison et un autre echec n'en est pas un`() {
        fun body(code: String, reason: String) = """{"success":false,"error":"x","code":"$code","reason":"$reason"}"""
        assertThat(GroupChallengeChoiceFailure.of(409, body("GROUP_CHALLENGE_NOT_ALLOWED", "already-chosen")))
            .isEqualTo(GroupChallengeChoiceFailure.Refused(GroupChallengeRefusal.ALREADY_CHOSEN))
        assertThat(GroupChallengeChoiceFailure.of(409, body("GROUP_CHALLENGE_NOT_ALLOWED", "too-late")))
            .isEqualTo(GroupChallengeChoiceFailure.Refused(null))
        assertThat(GroupChallengeChoiceFailure.of(409, body("FLAME_GOAL_NOT_ALLOWED", "no-flame")))
            .isEqualTo(GroupChallengeChoiceFailure.Other)
        assertWithMessage("un 500 n'est pas un refus, même s'il porte le code")
            .that(GroupChallengeChoiceFailure.of(500, body("GROUP_CHALLENGE_NOT_ALLOWED", "not-member")))
            .isEqualTo(GroupChallengeChoiceFailure.Other)
        assertThat(GroupChallengeChoiceFailure.of(409, "illisible")).isEqualTo(GroupChallengeChoiceFailure.Other)
    }

    @Test
    fun `la raison se lit aussi sous details, ou un serveur plus ancien la rangeait`() {
        val nested = """{"success":false,"code":"GROUP_CHALLENGE_NOT_ALLOWED","details":{"reason":"not-a-group"}}"""
        assertThat(GroupChallengeChoiceFailure.of(409, nested))
            .isEqualTo(GroupChallengeChoiceFailure.Refused(GroupChallengeRefusal.NOT_A_GROUP))
    }
}
