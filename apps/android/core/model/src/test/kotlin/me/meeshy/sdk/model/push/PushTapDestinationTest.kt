package me.meeshy.sdk.model.push

import me.meeshy.sdk.model.StoryViewerInitialAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.GameTarget
import me.meeshy.sdk.model.game.pages.GamePage
import me.meeshy.sdk.model.game.progression.ProgressionConcept
import org.junit.Test

class PushTapDestinationTest {

    private fun resolve(payload: PushPayload, route: String? = null) = PushTapDestination.resolve(payload, route)

    @Test
    fun `un message ouvre sa conversation et surligne le message`() {
        val destination = resolve(PushPayload(type = "new_message", conversationId = "c1", messageId = "m1"))

        assertThat(destination).isEqualTo(PushTapDestination.Conversation("c1", "m1"))
    }

    @Test
    fun `le type en capitales heritees se lit comme le type courant`() {
        assertThat(resolve(PushPayload(type = "NEW_MESSAGE", conversationId = "c1")))
            .isEqualTo(PushTapDestination.Conversation("c1", null))
    }

    @Test
    fun `une mention hors conversation ouvre le post`() {
        assertThat(resolve(PushPayload(type = "user_mentioned", postId = "p1")))
            .isEqualTo(PushTapDestination.Post("p1"))
    }

    @Test
    fun `une charge sans type mais avec conversation garde l ancien chemin`() {
        assertThat(resolve(PushPayload(conversationId = "c1")))
            .isEqualTo(PushTapDestination.Conversation("c1", null))
    }

    @Test
    fun `un commentaire sur un post ouvre le post`() {
        assertThat(resolve(PushPayload(type = "post_comment", postId = "p1", commentId = "k1")))
            .isEqualTo(PushTapDestination.Post("p1"))
    }

    @Test
    fun `un commentaire sur un reel ouvre le reel malgre le nom historique du type`() {
        assertThat(resolve(PushPayload(type = "story_thread_reply", postId = "p1", postType = "REEL")))
            .isEqualTo(PushTapDestination.Reel("p1"))
    }

    @Test
    fun `contentType designe le reel quand postType est absent`() {
        assertThat(resolve(PushPayload(type = "friend_new_post", postId = "p1", contentType = "REEL")))
            .isEqualTo(PushTapDestination.Reel("p1"))
        assertThat(PushPayload.decode(mapOf("contentType" to "REEL")).contentType).isEqualTo("REEL")
    }

    @Test
    fun `une reaction a une story ouvre le lecteur sur cette story avec les vues`() {
        assertThat(resolve(PushPayload(type = "story_reaction", postId = "p1", postType = "STORY")))
            .isEqualTo(PushTapDestination.StoryContent("p1", StoryViewerInitialAction.VIEWS, null, null))
    }

    @Test
    fun `un commentaire sur une story ouvre le lecteur sur ses commentaires, commentaire cible compris`() {
        assertThat(resolve(PushPayload(type = "story_new_comment", postId = "p1", postType = "STORY", commentId = "k1", parentCommentId = "k0")))
            .isEqualTo(PushTapDestination.StoryContent("p1", StoryViewerInitialAction.COMMENTS, "k1", "k0"))
    }

    @Test
    fun `une story sans intention precise s ouvre simplement`() {
        assertThat(resolve(PushPayload(type = "friend_new_story", postId = "p1", postType = "STORY")))
            .isEqualTo(PushTapDestination.StoryContent("p1", null, null, null))
    }

    @Test
    fun `une reaction a un statut garde la fiche du post`() {
        assertThat(resolve(PushPayload(type = "story_reaction", postId = "p1", postType = "STATUS")))
            .isEqualTo(PushTapDestination.Post("p1"))
    }

    @Test
    fun `une nouvelle humeur ouvre sa page`() {
        assertThat(resolve(PushPayload(type = "friend_new_mood", postId = "s1", postType = "MOOD")))
            .isEqualTo(PushTapDestination.Mood("s1"))
    }

    @Test
    fun `une nouvelle story d un ami ouvre le plateau de l auteur`() {
        assertThat(resolve(PushPayload(type = "friend_new_story", postId = "p1", postType = "STORY", senderId = "u1")))
            .isEqualTo(PushTapDestination.Story("u1"))
    }

    @Test
    fun `une demande d ami ouvre le profil de l expediteur`() {
        assertThat(resolve(PushPayload(type = "friend_request", senderId = "u2")))
            .isEqualTo(PushTapDestination.Profile("u2"))
        assertThat(resolve(PushPayload(type = "contact_joined", senderId = "u3")))
            .isEqualTo(PushTapDestination.Profile("u3"))
    }

    @Test
    fun `le telephone injoignable d un proche ouvre le profil de l emetteur`() {
        assertThat(resolve(PushPayload(type = "device_unreachable", senderId = "u4")))
            .isEqualTo(PushTapDestination.Profile("u4"))
    }

    @Test
    fun `une demande de proche et sa reponse ouvrent le profil de qui l a posee (#25270)`() {
        listOf("wellbeing_ask", "call_ask", "wellbeing_answered", "call_ask_answered").forEach { type ->
            assertThat(resolve(PushPayload(type = type, senderId = "u6"))).isEqualTo(PushTapDestination.Profile("u6"))
        }
    }

    @Test
    fun `l alerte d inactivite d un Sang ouvre le profil de la personne`() {
        assertThat(resolve(PushPayload(type = "inactivity_alert", senderId = "u5")))
            .isEqualTo(PushTapDestination.Profile("u5"))
        assertThat(resolve(PushPayload(type = "inactivity_alert"))).isEqualTo(PushTapDestination.Notifications)
    }

    @Test
    fun `le signal neutre d un Sang ouvre sa fiche a defaut de conversation, sa levee rien`() {
        assertThat(resolve(PushPayload(type = "circle_signal", userId = "u6")))
            .isEqualTo(PushTapDestination.Profile("u6"))
        assertThat(resolve(PushPayload(type = "circle_signal"))).isEqualTo(PushTapDestination.Notifications)
        assertThat(resolve(PushPayload(type = "circle_signal_cleared", userId = "u6"))).isEqualTo(PushTapDestination.None)
        assertThat(me.meeshy.sdk.model.unwell.UnwellContract.signalUserId(PushPayload(type = "circle_signal", userId = " u6 ")))
            .isEqualTo("u6")
        assertThat(me.meeshy.sdk.model.unwell.UnwellContract.signalUserId(PushPayload(type = "new_message", userId = "u6"))).isNull()
    }

    @Test
    fun `la question tout va bien ouvre l app sans autre destination`() {
        assertThat(resolve(PushPayload(type = "wellness_check", senderId = "me"))).isEqualTo(PushTapDestination.None)
    }

    @Test
    fun `une demande d ami sans expediteur ouvre les notifications`() {
        assertThat(resolve(PushPayload(type = "friend_request"))).isEqualTo(PushTapDestination.Notifications)
    }

    @Test
    fun `une alerte de compte ouvre la liste des notifications`() {
        listOf("login_new_device", "password_changed", "two_factor_enabled", "security_alert", "system", "report_resolved")
            .forEach { type ->
                assertThat(resolve(PushPayload(type = type))).isEqualTo(PushTapDestination.Notifications)
            }
    }

    @Test
    fun `un indice de route progression ouvre la premiere page du jeu`() {
        assertThat(resolve(PushPayload(type = "post_like"), route = "progression")).isEqualTo(PushTapDestination.Game(GameTarget.Home))
    }

    @Test
    fun `chaque notification du jeu ouvre l ecran que la carte de navigation nomme`() {
        val expected = mapOf(
            "game_duo_invited" to GameTarget.Page(GamePage.League),
            "game_duo_accepted" to GameTarget.Page(GamePage.League),
            "game_league_result" to GameTarget.Page(GamePage.League),
            "game_season_step" to GameTarget.Page(GamePage.Season),
            "game_mission_window" to GameTarget.Concept(ProgressionConcept.Missions),
            "game_flame_evening" to GameTarget.Concept(ProgressionConcept.Flame),
            "level_up" to GameTarget.Concept(ProgressionConcept.Level),
            "streak_milestone" to GameTarget.Concept(ProgressionConcept.Flame),
            "badge_earned" to GameTarget.Concept(ProgressionConcept.Badges),
            "achievement_unlocked" to GameTarget.Concept(ProgressionConcept.Succes),
        )
        expected.forEach { (type, target) ->
            assertThat(resolve(PushPayload(type = type))).isEqualTo(PushTapDestination.Game(target))
        }
        assertThat(GameTarget.NOTIFICATION_TYPES).isEqualTo(expected.keys)
    }

    @Test
    fun `le type decide meme quand l indice de route dit autre chose`() {
        assertThat(resolve(PushPayload(type = "level_up"), route = "progression"))
            .isEqualTo(PushTapDestination.Game(GameTarget.Concept(ProgressionConcept.Level)))
    }

    @Test
    fun `un type social sans contenu retombe sur la conversation puis rien`() {
        assertThat(resolve(PushPayload(type = "post_like", conversationId = "c1")))
            .isEqualTo(PushTapDestination.Conversation("c1", null))
        assertThat(resolve(PushPayload(type = "post_like"))).isEqualTo(PushTapDestination.None)
    }

    @Test
    fun `une charge vide n ouvre rien`() {
        assertThat(resolve(PushPayload())).isEqualTo(PushTapDestination.None)
    }

    @Test
    fun `l ajout a une communaute ouvre la communaute qu il nomme`() {
        assertThat(resolve(PushPayload(type = "community_invite", communityId = "k1")))
            .isEqualTo(PushTapDestination.Community("k1"))
    }

    @Test
    fun `la communaute nommee passe avant la conversation pour la famille des membres`() {
        listOf("community_invite", "community_joined", "community_left", "member_joined", "member_role_changed", "added_to_conversation")
            .forEach { type ->
                assertThat(resolve(PushPayload(type = type, communityId = "k1", conversationId = "c1")))
                    .isEqualTo(PushTapDestination.Community("k1"))
            }
    }

    @Test
    fun `sans communaute nommee l ajout garde son chemin d avant`() {
        assertThat(resolve(PushPayload(type = "community_invite", conversationId = "c1")))
            .isEqualTo(PushTapDestination.Conversation("c1", null))
        assertThat(resolve(PushPayload(type = "community_invite"))).isEqualTo(PushTapDestination.None)
    }

    @Test
    fun `une communaute portee par un message n en detourne pas le toucher`() {
        assertThat(resolve(PushPayload(type = "new_message", communityId = "k1", conversationId = "c1", messageId = "m1")))
            .isEqualTo(PushTapDestination.Conversation("c1", "m1"))
    }
}
