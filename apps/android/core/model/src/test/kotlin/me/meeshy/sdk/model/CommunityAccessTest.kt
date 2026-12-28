package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CommunityAccessTest {

    private fun member(userId: String, role: String) = ApiCommunityMember(id = "m-$userId", userId = userId, role = role)

    private fun access(role: String?, isPrivate: Boolean = false, me: String = "me", createdBy: String = "owner") =
        CommunityAccess.resolve(createdBy, isPrivate, me, listOfNotNull(role?.let { member("me", it) }))

    @Test
    fun `le createur edite, administre et ne peut pas quitter`() {
        val a = CommunityAccess.resolve("me", true, "me", emptyList())
        assertThat(a.canEditSettings).isTrue()
        assertThat(a.canManageMembers).isTrue()
        assertThat(a.canAddChannel).isTrue()
        assertThat(a.canLeave).isFalse()
        assertThat(a.canJoin).isFalse()
    }

    @Test
    fun `un admin non createur ne regle pas mais quitte`() {
        val a = access("admin")
        assertThat(a.canEditSettings).isFalse()
        assertThat(a.canAddChannel).isTrue()
        assertThat(a.canLeave).isTrue()
        assertThat(a.showsHeaderMenu).isTrue()
    }

    @Test
    fun `un membre simple n'a dans le menu d'en-tete que Signaler (21976)`() {
        val a = access("member")
        assertThat(a.headerMenu).containsExactly(CommunityHeaderMenuItem.REPORT)
        assertThat(a.showsHeaderMenu).isTrue()
        assertThat(a.canManageMembers).isFalse()
        assertThat(a.canAddChannel).isFalse()
    }

    @Test
    fun `inviter dans une communaute privee exige admin ou moderateur`() {
        assertThat(access("member", isPrivate = true).canInvite).isFalse()
        assertThat(access("moderator", isPrivate = true).canInvite).isTrue()
        assertThat(access("admin", isPrivate = true).canInvite).isTrue()
    }

    @Test
    fun `dans une communaute publique tout membre invite, un non membre jamais`() {
        assertThat(access("member").canInvite).isTrue()
        assertThat(access(null).canInvite).isFalse()
    }

    @Test
    fun `un non membre rejoint et ne voit pas les membres d'une communaute privee`() {
        val priv = access(null, isPrivate = true)
        assertThat(priv.canJoin).isTrue()
        assertThat(priv.canSeeMembers).isFalse()
        assertThat(access(null).canSeeMembers).isTrue()
    }

    @Test
    fun `les publications d'une communaute privee ne se demandent qu'a ses membres (#16879)`() {
        assertThat(access(null, isPrivate = true).canReadPosts).isFalse()
        assertThat(access("member", isPrivate = true).canReadPosts).isTrue()
        assertThat(access(null, isPrivate = true, me = "owner").canReadPosts).isTrue()
        assertThat(access(null).canReadPosts).isTrue()
    }

    @Test
    fun `la rangee d'actions suit l'ordre de l'ecran`() {
        assertThat(CommunityAccess.resolve("me", false, "me", emptyList()).detailActions)
            .containsExactly(
                CommunityDetailAction.INVITE,
                CommunityDetailAction.CHANNEL,
                CommunityDetailAction.SETTINGS,
            ).inOrder()
        assertThat(access(null).detailActions).containsExactly(CommunityDetailAction.JOIN)
        assertThat(access("member").detailActions).containsExactly(CommunityDetailAction.INVITE)
    }

    @Test
    fun `les membres n'ont qu'une entree, la statistique (iOS #21859)`() {
        assertThat(CommunityDetailAction.entries.map { it.name }).doesNotContain("MEMBERS")
        assertThat(access(null).statOpensMembers).isTrue()
        assertThat(access("member", isPrivate = true).statOpensMembers).isTrue()
        assertThat(access(null, isPrivate = true).statOpensMembers).isFalse()
    }

    @Test
    fun `un non membre d'une communaute privee ne voit que Rejoindre`() {
        assertThat(access(null, isPrivate = true).detailActions).containsExactly(CommunityDetailAction.JOIN)
    }

    @Test
    fun `un admin gere les autres membres, pas lui-meme ni le createur`() {
        val other = member("u2", "member")
        val actions = CommunityMemberActions.forMember(true, "me", "owner", other)
        assertThat(actions.assignableRoles).containsExactly(MemberRole.ADMIN, MemberRole.MODERATOR).inOrder()
        assertThat(actions.canRemove).isTrue()

        assertThat(CommunityMemberActions.forMember(true, "me", "owner", member("me", "admin")).isEmpty).isTrue()
        assertThat(CommunityMemberActions.forMember(true, "me", "owner", member("owner", "admin")).isEmpty).isTrue()
    }

    @Test
    fun `un non admin n'a aucune action sur les membres`() {
        assertThat(CommunityMemberActions.forMember(false, "me", "owner", member("u2", "member")).isEmpty).isTrue()
    }

    @Test
    fun `le role courant n'est pas reproposé et creator n'est jamais assignable`() {
        val actions = CommunityMemberActions.forMember(true, "me", "owner", member("u2", "admin"))
        assertThat(actions.assignableRoles).containsExactly(MemberRole.MODERATOR, MemberRole.MEMBER).inOrder()
        assertThat(CommunityMemberActions.ASSIGNABLE).doesNotContain(MemberRole.CREATOR)
    }

    @Test
    fun `publier dans la communaute est offert a tout membre et au createur, jamais a un non-membre (21456)`() {
        listOf("member", "moderator", "admin").forEach { role -> assertThat(access(role).canPublishPosts).isTrue() }
        assertThat(CommunityAccess.resolve("me", true, "me", emptyList()).canPublishPosts).isTrue()
        assertThat(access(null).canPublishPosts).isFalse()
        assertThat(access(null, isPrivate = true).canPublishPosts).isFalse()
    }

    @Test
    fun `tout lecteur signale la communaute, sauf son createur (21976)`() {
        listOf("member", "moderator", "admin").forEach { role -> assertThat(access(role).canReport).isTrue() }
        assertThat(access(null).canReport).isTrue()
        assertThat(access(null, isPrivate = true).canReport).isTrue()
        assertThat(CommunityAccess.resolve("me", false, "me", emptyList()).canReport).isFalse()
    }

    @Test
    fun `le menu d'en-tete range Reglages, Quitter puis Signaler (21976)`() {
        assertThat(CommunityAccess.resolve("me", false, "me", emptyList()).headerMenu)
            .containsExactly(CommunityHeaderMenuItem.SETTINGS)
        assertThat(access("admin").headerMenu)
            .containsExactly(CommunityHeaderMenuItem.LEAVE, CommunityHeaderMenuItem.REPORT).inOrder()
        assertThat(access(null).headerMenu).containsExactly(CommunityHeaderMenuItem.REPORT)
    }

    @Test
    fun `Ajouter au Kernel suit les reglages et precede ce qui est rouge, pour tout lecteur (26059)`() {
        assertThat(CommunityAccess.resolve("me", false, "me", emptyList()).headerMenu(canKeep = true))
            .containsExactly(CommunityHeaderMenuItem.SETTINGS, CommunityHeaderMenuItem.KEEP_IN_KERNEL).inOrder()
        assertThat(access("admin").headerMenu(canKeep = true))
            .containsExactly(CommunityHeaderMenuItem.KEEP_IN_KERNEL, CommunityHeaderMenuItem.LEAVE, CommunityHeaderMenuItem.REPORT).inOrder()
        assertThat(access(null).headerMenu(canKeep = true)).containsExactly(CommunityHeaderMenuItem.KEEP_IN_KERNEL, CommunityHeaderMenuItem.REPORT).inOrder()
    }
}
