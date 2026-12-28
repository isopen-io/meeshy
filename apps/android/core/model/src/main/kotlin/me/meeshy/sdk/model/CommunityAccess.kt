package me.meeshy.sdk.model

/** Les boutons de la rangée d'actions du détail, dans l'ordre où l'écran les pose. */
enum class CommunityDetailAction { INVITE, CHANNEL, SETTINGS, JOIN }

/** Les entrées du menu « … » de l'en-tête, dans l'ordre où l'écran les pose. */
enum class CommunityHeaderMenuItem { SETTINGS, KEEP_IN_KERNEL, LEAVE, REPORT }

/**
 * Ce que je peux faire dans une communauté — l'unique endroit où la passerelle (`routes/communities/`)
 * est traduite en droits d'écran, pour qu'aucun contrôle n'offre ce qui reviendrait en 403.
 *
 * Les règles suivent le serveur, pas seulement iOS : ajouter / promouvoir / retirer un membre et
 * rattacher un channel exigent le rôle ADMIN (le créateur en porte la ligne) ; modifier ou supprimer la
 * communauté est réservé au créateur ; inviter dans une communauté PRIVÉE exige ADMIN ou MODÉRATEUR ;
 * le créateur ne peut pas la quitter ; la liste des membres d'une communauté privée est réservée aux membres.
 */
data class CommunityAccess(
    val membership: CommunityMembership,
    val isPrivate: Boolean,
) {
    val isCreator: Boolean get() = membership.isCreator
    val isMember: Boolean get() = membership.isMember
    val isAdmin: Boolean get() = membership.isAdmin

    val canInvite: Boolean
        get() = isMember && (!isPrivate || isAdmin || membership.role == MemberRole.MODERATOR)
    val canManageMembers: Boolean get() = isAdmin

    /**
     * Qui tranche une demande d'entrée (#19878) : le créateur, l'admin et le modérateur — la règle
     * `isCommunitySteward` de la passerelle, lue dans le rôle SERVI. Tout autre lecteur recevrait le 404
     * générique : la liste ne se demande donc qu'à lui.
     */
    val canDecideJoinRequests: Boolean
        get() = isCreator || membership.role?.hasMinimumRole(MemberRole.MODERATOR) == true
    val canAddChannel: Boolean get() = isAdmin
    val canEditSettings: Boolean get() = isCreator
    val canLeave: Boolean get() = isMember && !isCreator
    val canJoin: Boolean get() = !isMember
    val canSeeMembers: Boolean get() = isMember || !isPrivate

    /**
     * Les publications d'une communauté privée sont réservées à ses membres (la passerelle refuse le reste,
     * `chargerCommunity`) : l'onglet ne les demande donc qu'à qui peut les lire (#16879).
     */
    val canReadPosts: Boolean get() = isMember || !isPrivate

    /** « Créer une publication » (#21456) : un membre de tout rôle ou le créateur, la règle `mayPublishInCommunity` de la passerelle. */
    val canPublishPosts: Boolean get() = isMember || isCreator

    /**
     * « Signaler la communauté » (#21976) : tout lecteur qui voit la fiche, sauf son créateur — la passerelle
     * refuse au créateur de se signaler lui-même (#14110) et règle le reste par la portée (#21973).
     */
    val canReport: Boolean get() = !isCreator

    /**
     * Le menu « … » de l'en-tête : réglages pour le créateur, sortie pour un admin qui ne l'est pas (un simple
     * membre quitte depuis la rangée d'actions), « Signaler » pour tout lecteur qui n'est pas le créateur.
     */
    val headerMenu: List<CommunityHeaderMenuItem> get() = headerMenu(canKeep = false)

    /** [canKeep] : « Ajouter au Kernel » (#26059) s'offre à tout lecteur, à la place où iOS pose l'action de l'hôte. */
    fun headerMenu(canKeep: Boolean): List<CommunityHeaderMenuItem> = buildList {
        if (canEditSettings) add(CommunityHeaderMenuItem.SETTINGS)
        if (canKeep) add(CommunityHeaderMenuItem.KEEP_IN_KERNEL)
        if (isAdmin && canLeave) add(CommunityHeaderMenuItem.LEAVE)
        if (canReport) add(CommunityHeaderMenuItem.REPORT)
    }

    val showsHeaderMenu: Boolean get() = headerMenu.isNotEmpty()

    /** La statistique « Membres » EST l'entrée vers les membres (iOS `membersStat`, #21859). */
    val statOpensMembers: Boolean get() = canSeeMembers

    /** La rangée d'actions : Inviter · Conversation · Réglages, ou Rejoindre à la place des réglages. */
    val detailActions: List<CommunityDetailAction>
        get() = buildList {
            if (canInvite) add(CommunityDetailAction.INVITE)
            if (canAddChannel) add(CommunityDetailAction.CHANNEL)
            if (canEditSettings) add(CommunityDetailAction.SETTINGS)
            else if (canJoin) add(CommunityDetailAction.JOIN)
        }

    companion object {
        fun resolve(
            createdBy: String,
            isPrivate: Boolean,
            meId: String?,
            members: List<ApiCommunityMember>,
            servedRole: String? = null,
        ): CommunityAccess = CommunityAccess(CommunityMembership.resolve(createdBy, meId, members, servedRole), isPrivate)

        /** Les droits du lecteur sur une fiche servie : le rôle servi d'abord, la liste en repli. */
        fun of(community: ApiCommunity, meId: String?): CommunityAccess =
            resolve(community.createdBy, community.isPrivate, meId, community.members.orEmpty(), community.currentUserRole)
    }
}

/**
 * Ce qu'on peut faire d'une ligne de la liste des membres : changer son rôle (parmi ceux que la
 * passerelle accepte — admin, modérateur, membre — hors le sien) et le retirer. Jamais sur soi-même
 * (on quitte par « Quitter »), jamais sur le créateur.
 */
data class CommunityMemberActions(
    val assignableRoles: List<MemberRole>,
    val canRemove: Boolean,
) {
    val isEmpty: Boolean get() = assignableRoles.isEmpty() && !canRemove

    companion object {
        val None = CommunityMemberActions(emptyList(), canRemove = false)

        val ASSIGNABLE: List<MemberRole> = listOf(MemberRole.ADMIN, MemberRole.MODERATOR, MemberRole.MEMBER)

        fun forMember(
            viewerCanManage: Boolean,
            viewerId: String?,
            createdBy: String,
            member: ApiCommunityMember,
        ): CommunityMemberActions = when {
            !viewerCanManage -> None
            member.userId == viewerId -> None
            member.userId == createdBy -> None
            else -> CommunityMemberActions(
                assignableRoles = ASSIGNABLE.filter { it != member.communityRole },
                canRemove = true,
            )
        }
    }
}
