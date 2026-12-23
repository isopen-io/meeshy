import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'aiguillage UNIQUE d'une notification touchée (API, socket, push) vers sa
/// cible, sorti de `RootView.swift` (cohésion du fichier). Il ne lit que le
/// routeur et la porte d'ouverture des conversations ; le contexte d'entrée est
/// `RootView.NotificationNavContext`. La racine garde les trois gestionnaires
/// (`handleNotificationTap`, `handleSocketNotificationTap`,
/// `handlePushNotificationTap`) comme façade qui construit le contexte.
struct RootNotificationNavigator {
    let router: Router
    let conversationOpener: RootConversationOpener
    /// « Tu as la charge ? » touchée dans la liste : la modale de réponse (ou « Cette demande n'existe plus »).
    var openBatteryAsk: @MainActor (BatteryAsked) -> Void = { RootNotificationNavigator.openLiveBatteryAsk($0) }

    static func openLiveBatteryAsk(_ ask: BatteryAsked) {
        Task { await BatteryAskCenter.live.open(ask) }
    }

    typealias NotificationNavContext = RootView.NotificationNavContext

    // Routing decision for a social-content notification — delegated to the pure
    // `NotificationContentRouter` (single source of truth, mirrors the web's
    // `resolveContentRoute`). The metadata discriminant (`postType`, or
    // `contentType` for the `friend_new_*` family) is the high-confidence
    // signal; when the gateway omits it we fall back to the notification type
    // and, last, to the local cache where any post carrying a non-nil
    // `expiresAt` is ephemeral by definition.
    //
    // EVERY social branch below goes through this — including the comment
    // fan-out types (`story_thread_reply`, `friend_story_comment`,
    // `story_new_comment`), which the gateway emits for ANY commented content,
    // reels included. Routing those on their name alone is what opened the
    // story viewer on an unrelated story when the user tapped a comment
    // notification for a réel.
    private func socialSurface(_ ctx: NotificationNavContext, postId: String) -> NotificationContentSurface {
        NotificationContentRouter.surface(
            postType: ctx.postType,
            contentType: ctx.contentType,
            notificationType: ctx.type,
            storyLifecycleHint: StoryService.shared.cachedPost(id: postId)?.expiresAt != nil
        )
    }

    /// Opens the entity a social notification points at, on the surface the
    /// router resolved. Shared by the social branch and by the mention branch —
    /// a mention lives either in a conversation OR in a post/comment, and the
    /// latter used to dead-end because the mention branch only knew about
    /// conversations.
    private func openSocialContent(_ ctx: NotificationNavContext, postId: String) {
        DetailOpenSources.shared.markOpenedFromNotification(postId)
        // Story, réel ou feuille en cours : le routeur les referme d'abord
        // (#10543), et la cible ne s'ouvre qu'une fois leur départ fini (#18443).
        router.present(afterPresentedSurfacesLeave: { showSocialContent(ctx, postId: postId) })
    }

    private func showSocialContent(_ ctx: NotificationNavContext, postId: String) {
        switch socialSurface(ctx, postId: postId) {
        case .reel:
            // The user tapped a notification about a réel — it must land on the
            // réel in the immersive viewer, never on the story target screen
            // (which would resolve an unrelated story) nor on the flat detail.
            openReelFromNotification(
                postId: postId,
                commentId: ctx.commentId,
                parentCommentId: ctx.parentCommentId
            )

        case .story:
            // Phase G — ephemeral entities route to the notification target
            // screen, which redirects into the viewer (comments overlay /
            // reactions sheet) or surfaces the expired empty state when the
            // content is gone.
            router.push(NotificationContentRouter.ephemeralRoute(
                postId: postId, notificationType: ctx.type, context: ctx.storyContext,
                commentId: ctx.commentId, parentCommentId: ctx.parentCommentId
            ))

        case .post:
            router.push(.postDetail(
                postId,
                nil,
                showComments: ctx.opensComments,
                commentId: ctx.commentId,
                parentCommentId: ctx.parentCommentId
            ))
        }
    }

    /// Une notification sociale ouvre son contenu par le MÊME site que la mention hors conversation : la
    /// surface en cours se referme, puis la cible s'ouvre (#10543). Sans entité à ouvrir (certains anciens
    /// pushs ne portent que la conversation), la conversation — jamais un tap muet.
    private func openSocialNotification(_ ctx: NotificationNavContext) {
        guard let postId = ctx.postId, !postId.isEmpty else {
            if let conversationId = ctx.conversationId, !conversationId.isEmpty {
                conversationOpener.navigateToConversationById(conversationId)
            }
            return
        }
        openSocialContent(ctx, postId: postId)
    }

    private func openMessageNotification(_ ctx: NotificationNavContext) {
        guard let conversationId = ctx.conversationId, !conversationId.isEmpty else {
            // A mention lives EITHER in a conversation OR in a post/comment
            // (`createPostMentionNotificationsBatch` /
            // `createCommentMentionNotificationsBatch` ship a `postId` and
            // no `conversationId`). Without this fallback the tap was a
            // dead end for every mention made outside a chat.
            if let postId = ctx.postId, !postId.isEmpty {
                openSocialContent(ctx, postId: postId)
            }
            return
        }
        conversationOpener.navigateToConversationById(conversationId, highlightMessageId: ctx.messageId)
    }

    /// Une demande de position (#24087) : la fiche du demandeur, où la feuille de partage s'ouvre sur la position exacte.
    private func openPositionRequest(_ ctx: NotificationNavContext) -> Bool {
        guard let requester = ctx.positionRequester else { return false }
        SharedLocationRequestInbox.shared.note(requester)
        router.presentProfileSheet(ProfileSheetUser(userId: requester, username: ctx.senderUsername ?? requester))
        return true
    }

    /// La réponse à mon Bring (#26042) : la conversation où elle s'est inscrite.
    private func openBringReply(_ ctx: NotificationNavContext) -> Bool {
        guard let conversationId = ctx.bringReplyConversationId else { return false }
        conversationOpener.navigateToConversationById(conversationId)
        return true
    }

    private func openPersonNotification(_ ctx: NotificationNavContext) {
        if let ask = ctx.batteryAsk { openBatteryAsk(ask) } else if let senderId = ctx.senderId {
            router.presentProfileSheet(ProfileSheetUser(userId: senderId, username: ctx.senderUsername ?? senderId))
        }
    }

    func navigateFromNotification(_ ctx: NotificationNavContext) {
        if openPositionRequest(ctx) || openBringReply(ctx) { return }
        switch ctx.type {
        case .newMessage, .legacyNewMessage, .voicemail, .messageReply, .reply, .legacyStoryReply,
             .messageReaction, .reaction, .legacyMessageReaction,
             .userMentioned, .mention, .legacyMention,
             .translationCompleted, .translationReady, .legacyTranslationReady, .transcriptionCompleted,
             .messageEdited, .messageDeleted, .messagePinned, .messageForwarded:
            openMessageNotification(ctx)

        case .friendRequest, .contactRequest, .legacyFriendRequest,
             .friendAccepted, .contactAccepted, .legacyFriendAccepted,
             .contactJoined, .contactRecentlyActive, .relationAcquaintance, .deviceBattery, .deviceBatteryAsk, .deviceUnreachable,
             .inactivityAlert, .legacyStatusUpdate:
            openPersonNotification(ctx)

        case .bloodProximity: if let personMap = ctx.personMap { router.presentPersonMap(personMap) } // Sa carte (#20540)

        case .communityInvite, .communityJoined, .communityLeft,
             .legacyGroupInvite, .legacyGroupJoined, .legacyGroupLeft,
             .memberJoined, .memberLeft, .memberRemoved, .memberPromoted, .memberDemoted, .memberRoleChanged,
             .addedToConversation, .newConversation, .newConversationDirect, .newConversationGroup, .removedFromConversation:
            // #18052 — « Ajouté à la communauté Y » nomme la communauté : son détail s'ouvre.
            if let communityId = ctx.communityId, !communityId.isEmpty {
                router.present(afterPresentedSurfacesLeave: { router.push(.communityDetail(communityId)) })
            } else if let conversationId = ctx.conversationId, !conversationId.isEmpty {
                conversationOpener.navigateToConversationById(conversationId)
            }

        case .missedCall, .callDeclined, .legacyCallMissed,
             .incomingCall, .callEnded, .legacyCallIncoming:
            if let conversationId = ctx.conversationId, !conversationId.isEmpty {
                conversationOpener.navigateToConversationById(conversationId)
            }

        // Guideline 5 (MIIT) — China-region incoming-call push. This is the
        // ONLY affordance a backgrounded/killed-app China user has to engage
        // an incoming call (no CallKit, no PushKit VoIP registration — see
        // VoIPPushManager.shouldRegisterVoIPPush). A plain conversation
        // deep-link would neither negotiate WebRTC nor show an answer UI, so
        // this drives the same call-answer flow the socket-delivered
        // foreground path already uses.
        case .incomingCallAlert:
            guard let callId = ctx.callId, !callId.isEmpty else {
                // Malformed/legacy payload without a callId — fall back to
                // the conversation so the tap is never a dead end.
                if let conversationId = ctx.conversationId, !conversationId.isEmpty {
                    conversationOpener.navigateToConversationById(conversationId)
                }
                return
            }
            CallManager.shared.incomingRing.handleIncomingCallAlertTap(
                callId: callId,
                fromUserId: ctx.callerUserId ?? "",
                fromUsername: ctx.callerName ?? ctx.senderUsername ?? "",
                isVideo: ctx.isVideoCall,
                iceServers: VoIPPushManager.parseIceServers(ctx.iceServersJSON),
                conversationId: ctx.conversationId
            )

        // ===== SOCIAL CONTENT =====
        // One decision point for every social notification: the surface comes
        // from `socialSurface` (metadata discriminant first), the story intent
        // from the notification type. Never from the type alone.
        case .postLike, .legacyPostLike, .postRepost, .friendNewPost,
             .postComment, .legacyPostComment, .commentLike, .commentReply, .commentReaction,
             .storyReaction, .statusReaction, .contentRemoved,
             .storyNewComment, .friendStoryComment, .storyThreadReply,
             .friendNewStory, .friendNewMood, .friendContentReaction, .friendContentShare, .friendContentRepost, .friendContentQuote:
            openSocialNotification(ctx)

        case .achievementUnlocked, .legacyAchievementUnlocked, .streakMilestone, .levelUp, .badgeEarned:
            // Un palier annoncé ouvre le tableau de bord qui le RESTITUE (#5698), et il s'y CÉLÈBRE d'abord (#5809) :
            // `EngagementRevealHost` le couvre dès que ce palier est posé ; `nil` quand la charge ne dit pas lequel —
            // on n'en invente pas. Puis la FICHE de son concept s'ouvre, au-dessus de la première page (#9564).
            router.present(afterPresentedSurfacesLeave: {
                router.pendingEngagementReveal = ctx.reveal
                router.openGame(at: GameNavigationMap.entry(for: ctx.type) ?? .progression)
            })

        case .gameDuoInvited, .gameDuoAccepted, .gameLeagueResult, .gameSeasonStep, .gameMissionWindow, .gameFlameEvening:
            // Une notification du jeu (#9490, #9539) ouvre l'écran que la carte de navigation nomme (#9564) : le
            // Classement pour un duo ou un résultat de ligue, la Saison pour une étape, la fiche des Missions à ses
            // gestes — posé sur son chemin complet, le retour remonte la chaîne. Le type décide, jamais la métadonnée.
            router.present(afterPresentedSurfacesLeave: {
                router.openGame(at: GameNavigationMap.entry(for: ctx.type) ?? .progression)
            })

        case .legacyAffiliateSignup:
            router.present(afterPresentedSurfacesLeave: { router.push(.affiliate) })

        case .securityAlert, .loginNewDevice, .legacySystemAlert,
             .passwordChanged, .twoFactorEnabled, .twoFactorDisabled,
             .system, .maintenance, .updateAvailable, .voiceCloneReady, .reportResolved:
            // Pas d'entité cible : la liste des notifications plutôt qu'un tap muet (il y retrouve son détail).
            router.present(afterPresentedSurfacesLeave: { router.push(.notifications) })
        case .wellnessCheck: Task { await InactivityCheckCenter.shared.answerWellness() } // « Je vais bien » (#18738)
        }
    }

    /// Opens the full-screen reel viewer for a reel-flavoured social
    /// notification. The reels feed (`getReels(seedReelId:)`) deliberately
    /// EXCLUDES the seed reel, so the target reel must be injected as the pager's
    /// seed — otherwise the pager opens on the first affinity reel (the original
    /// "wrong post" bug). Cache first, ONE request, and the reader's own failure
    /// state when it fails: the decision is `ReelNotificationOpener` (#6508).
    func openReelFromNotification(postId: String, commentId: String? = nil, parentCommentId: String? = nil) {
        Task { @MainActor in
            await revealReelFromNotification(postId: postId, commentId: commentId, parentCommentId: parentCommentId)
        }
    }

    func revealReelFromNotification(postId: String, commentId: String?, parentCommentId: String?) async {
        // La même porte que le lien `/reel/<id>` et que l'iPad (#7805, #7806).
        // Trouvé mais NON réel (le pager filtre sur `isReel`) : la surface
        // post universelle le rend, semée du post déjà chargé, en CONSERVANT
        // la cible commentaire.
        await ReelDoor.live.open(postId: postId, commentId: commentId, parentCommentId: parentCommentId) { post in
            router.push(.postDetail(postId, post, showComments: commentId != nil,
                                    commentId: commentId, parentCommentId: parentCommentId))
        }
    }
}
