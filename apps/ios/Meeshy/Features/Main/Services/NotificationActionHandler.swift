import UIKit
import Combine
@preconcurrency import UserNotifications
import MeeshySDK
import os

private nonisolated let logger = MeeshyLog.logger(.push)

// MARK: - NotificationActionHandler


/// R1/R2 — the injectable handler behind
/// `AppDelegate.userNotificationCenter(_:didReceive:withCompletionHandler:)`.
///
/// Fixes the three background cold-launch defects of the previous inline
/// implementation:
///  1. the delegate used to call `completionHandler()` synchronously while the
///     work ran in a detached `Task` — iOS could suspend the process
///     mid-flight. The delegate now awaits `handle()` (which wraps itself in a
///     `beginBackgroundTask`) and calls the completion at the END.
///  2. `APIClient.shared.authToken` was never populated on a background
///     cold-launch (only the splash flow does), so every send died as a
///     silent 401. The handler pushes `AuthManager`'s lazy keychain-backed
///     token to the API client before any network call.
///  3. the quick reply was a bare `try?` REST call — a network failure lost
///     the text. It is now durable: optimistic `MessageRecord` + outbox
///     `.sendMessage` row FIRST, then the REST attempt; the gateway dedups by
///     `clientMessageId` so the outbox flusher can safely retry.
@MainActor
final class NotificationActionHandler: NotificationActionHandling {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = NotificationActionHandler()

    let messageService: MessageServiceProviding
    let conversationService: ConversationServiceProviding
    private let postService: PostServiceProviding
    /// Le seul chemin réseau d'un commentaire (#9743) — il lie la requête au
    /// compte de l'auteur.
    let commentPublisher: CommentPublisher
    /// Une réponse rapide à un commentaire n'a pu ni partir ni rejoindre la
    /// file : l'utilisateur, hors de l'app, l'apprend par une notification.
    let notifyUnsentComment: @MainActor () -> Void
    let friendService: FriendServiceProviding
    let replyQueue: NotificationReplyQueueing
    private let injectedPersistence: OptimisticMessagePersisting?
    private let injectedPrepareReplyQueue: (@MainActor () async -> Void)?
    private let backgroundTasks: BackgroundTaskScheduling
    let authTokenProvider: @MainActor () -> String?
    private let applyAuthToken: @MainActor (String?) -> Void
    let currentUserId: @MainActor () -> String?
    let preferredLanguage: @MainActor () -> String?
    let isRegisteredUser: @MainActor () -> Bool
    let openNotification: @MainActor ([AnyHashable: Any]) -> Void
    private let dialCallBack: @MainActor (CallBackRequest) -> Void
    let localMarkRead: @MainActor (String) -> Void
    /// #12655 — la conversation PEUT-elle être verrouillée par PIN sur cet
    /// appareil ? Oui tant que la liste des verrous n'est pas lue (fail-closed).
    private let conversationLocks: any ConversationLockProbing
    /// #12655 — une réponse refusée sous PIN le dit, hors de l'app.
    private let notifyRefusedReply: @MainActor (String?) -> Void
    private let stopBring: @MainActor (BringBannerAnswer) async -> Void
    /// #18738 — « Je vais bien » : l'action de « Tout va bien ? », ou le toucher de la bannière.
    private let answerWellness: @MainActor () async -> Void
    /// « Tu as la charge ? » : Oui / Non depuis la bannière (REST, l'app ne s'ouvre pas), et le toucher qui présente
    /// la modale de réponse au lieu d'ouvrir une fiche.
    private let answerBatteryAsk: @MainActor (String, BatteryAskAnswer) async -> Void
    private let presentBatteryAsk: @MainActor ([AnyHashable: Any]) async -> Void
    /// « Tu es où ? » (#23175) : le toucher présente la feuille, « Non » répond par REST, « Oui » (app ouverte) lit la
    /// position au premier plan.
    private let handleLocationAsk: @MainActor (LocationAskNotificationGesture, [AnyHashable: Any]) async -> Void
    private let answerRelationCheck: @MainActor (String, RelationCheckAnswer) async -> Void
    /// #24226 — Accepter / Refuser l'enregistrement d'un appel depuis la notification locale.
    private let answerCallRecording: @MainActor (String, [AnyHashable: Any]) async -> Void
    private let markReadThroughStore: @MainActor (String) async -> Bool
    let recordPendingRevocations: @MainActor ([String]) -> Void
    /// L'unique consommation du SDK, injectée pour que les tests l'observent :
    /// `NotificationToastManager` est un singleton `@MainActor` sans couture de
    /// service, et un témoin ne peut pas mesurer un aller-retour REST réel.
    private let consume: @MainActor (NotificationRef) async -> Void
    let removeDeliveredForConversation: @MainActor (String) -> Void
    let removeDeliveredForPost: @MainActor (String) -> Void
    let removeDeliveredForNotificationIds: @MainActor ([String]) async -> Void
    /// #8858 — les trois gestes du DÉTAIL d'un message : Plans, Contacts, et
    /// le parcours de lien de conversation (Anonyme / Mon compte, #8726).
    private let openExternalURL: @MainActor (URL) -> Void
    private let openDeepLink: @MainActor (URL) -> Void
    private let presentNewContact: @MainActor (NotificationContactCard) -> Void
    /// La loi du fil appliquée à la conversation de la réponse (#12641, #12985).
    let destinationGuard: EndToEndDestinationGuard
    /// Le refus d'une réponse vers une conversation chiffrée se DIT (audit M4),
    /// et sa bannière ouvre la conversation.
    let notifyRefusedEndToEndReply: @MainActor (String, EndToEndSendRefusal) -> Void
    /// Le coffre libsignal, seul lieu du clair d'une réponse chiffrée (#13067).
    let endToEnd: any EndToEndMessagingProviding
    /// #14667, #14673 — les réponses dont le régime attend d'être relu.
    private let repliesAwaitingRegime: any NotificationRepliesAwaitingRegimeStoring
    private let awaitingReplyRules: NotificationReplyRegimeWait.Rules
    var revocationSubscription: AnyCancellable?
    /// #7453 — l'abonnement au retour au premier plan, qui rejoue le balayage
    /// des bannières éphémères échues. Un nouvel appel REMPLACE l'abonnement :
    /// la racine SwiftUI peut rejouer son câblage sans balayer deux fois.
    var foregroundSweepSubscription: AnyCancellable?

    /// Resolved lazily so tests never touch `DependencyContainer.shared`
    /// (which opens the on-disk GRDB pool).
    var messagePersistence: OptimisticMessagePersisting {
        injectedPersistence ?? DependencyContainer.shared.messagePersistence
    }

    /// R2/R4 — the outbox pool is normally wired by the SwiftUI root-view
    /// `.task` (`MeeshyApp`), a flow that never runs on a background
    /// cold-launch — the very scenario notification actions target. Without
    /// this, `enqueue` throws `.poolNotConfigured` and the "durable outbox"
    /// guarantee is silently inoperative: the reply survives only as a
    /// `.failed` bubble and the comment text is lost if REST also fails.
    /// `OfflineQueue.configure` is idempotent for the same shared pool, so
    /// wiring it again on a warm launch is harmless. Resolved lazily like
    /// `messagePersistence` so tests never touch `DependencyContainer.shared`.
    var prepareReplyQueue: @MainActor () async -> Void {
        injectedPrepareReplyQueue ?? {
            await OfflineQueue.shared.configure(pool: DependencyContainer.shared.database.pool)
        }
    }

    init(
        messageService: MessageServiceProviding = MessageService.shared,
        conversationService: ConversationServiceProviding = ConversationService.shared,
        postService: PostServiceProviding = PostService.shared,
        commentPublisher: CommentPublisher = .live,
        notifyUnsentComment: @escaping @MainActor () -> Void = { NotificationReplyFailure.post() },
        friendService: FriendServiceProviding = FriendService.shared,
        replyQueue: NotificationReplyQueueing = OfflineQueue.shared,
        messagePersistence: OptimisticMessagePersisting? = nil,
        backgroundTasks: BackgroundTaskScheduling = UIApplicationBackgroundTaskScheduler(),
        authTokenProvider: @escaping @MainActor () -> String? = { AuthManager.shared.authToken },
        applyAuthToken: @escaping @MainActor (String?) -> Void = { APIClient.shared.authToken = $0 },
        currentUserId: @escaping @MainActor () -> String? = { PushTapAddressee.currentUserId() },
        preferredLanguage: @escaping @MainActor () -> String? = { DefaultComposerLanguage.resolve() },
        isRegisteredUser: @escaping @MainActor () -> Bool = {
            guard let user = AuthManager.shared.currentUser else { return false }
            return user.isAnonymous != true
        },
        openNotification: @escaping @MainActor ([AnyHashable: Any]) -> Void = {
            // iPad, fenêtre détachée devant : la cible s'ouvre dans la fenêtre principale — qui revient d'abord.
            MainWindowRegistry.shared.bringPrimaryForwardIfHidden()
            // Le push d'un AUTRE compte enregistré ouvre ce compte, jamais sa conversation dans la session active.
            PushTapAccountSwitch.live.open($0)
        },
        dialCallBack: @escaping @MainActor (CallBackRequest) -> Void = { request in
            CallBackDialer.shared.dial(request)
        },
        localMarkRead: @escaping @MainActor (String) -> Void = { conversationId in
            // Les trois surfaces du compteur, en un seul point d'écriture.
            ConversationReadSignal.markReadLocally(conversationId)
            // Notifications de la cloche (portée conversation) : serveur +
            // cache + publishers, sans déclarer la conversation active
            // (l'app peut être en arrière-plan, rien n'est ouvert). Hors du
            // signal ci-dessus, qui ne porte QUE le compteur de non-lu : une
            // ouverture d'écran passe, elle, par `onConversationOpened`.
            NotificationToastManager.shared.onConversationMarkedRead(conversationId)
        },
        consume: @escaping @MainActor (NotificationRef) async -> Void = { ref in
            await NotificationToastManager.shared.consume(ref)
        },
        // #6999 — par le FIL, pas par la seule clé de charge : le
        // `threadIdentifier` est ce qu'iOS a REGROUPÉ, et une bannière peut y
        // être rangée sans que sa charge porte `conversationId` / `postId`.
        removeDeliveredForConversation: @escaping @MainActor (String) -> Void = { conversationId in
            NotificationActionHandler.removeDeliveredBanners(forThreadOf: .conversation(id: conversationId))
        },
        removeDeliveredForPost: @escaping @MainActor (String) -> Void = { postId in
            NotificationActionHandler.removeDeliveredBanners(forThreadOf: .post(id: postId))
        },
        removeDeliveredForNotificationIds: @escaping @MainActor ([String]) async -> Void = { ids in
            let revocation = NotificationRevocationPayload(notificationIds: ids, conversationIds: [])
            await NotificationActionHandler.removeDeliveredNotificationsAwaiting(
                matching: { revocation.covers($0) }
            )
        },
        prepareReplyQueue: (@MainActor () async -> Void)? = nil,
        openExternalURL: @escaping @MainActor (URL) -> Void = { UIApplication.shared.open($0) },
        openDeepLink: @escaping @MainActor (URL) -> Void = { _ = DeepLinkRouter.shared.handle(url: $0) },
        presentNewContact: @escaping @MainActor (NotificationContactCard) -> Void = {
            NotificationContactPresenter.present($0)
        },
        conversationLocks: any ConversationLockProbing = ConversationLockManager.shared,
        notifyRefusedReply: @escaping @MainActor (String?) -> Void = {
            NotificationReplyFailure.postRefusedUnderConversationPin(conversationId: $0)
        },
        destinationGuard: EndToEndDestinationGuard = EndToEndDestinationGuard(),
        notifyRefusedEndToEndReply: @escaping @MainActor (String, EndToEndSendRefusal) -> Void = {
            NotificationReplyFailure.postEndToEndReplyRefused(conversationId: $0, refusal: $1)
        },
        endToEnd: any EndToEndMessagingProviding = EndToEndMessagingRuntime.shared,
        repliesAwaitingRegime: any NotificationRepliesAwaitingRegimeStoring = NotificationRepliesAwaitingRegime.shared,
        awaitingReplyRules: NotificationReplyRegimeWait.Rules = .live,
        stopBring: @escaping @MainActor (BringBannerAnswer) async -> Void = { await BringCenter.shared.stopAndWait($0) },
        answerWellness: @escaping @MainActor () async -> Void = { _ = await InactivityCheckCenter.shared.answerWellness() },
        answerBatteryAsk: @escaping @MainActor (String, BatteryAskAnswer) async -> Void = {
            _ = await BatteryAskCenter.live.answer(askId: $0, with: $1)
        },
        presentBatteryAsk: @escaping @MainActor ([AnyHashable: Any]) async -> Void = {
            await BatteryAskCenter.live.present(pushUserInfo: $0)
        },
        handleLocationAsk: @escaping @MainActor (LocationAskNotificationGesture, [AnyHashable: Any]) async -> Void = {
            await LocationAskCenter.live.handle($0, userInfo: $1)
        },
        answerRelationCheck: @escaping @MainActor (String, RelationCheckAnswer) async -> Void = {
            _ = await RelationCheckService.shared.answer(askId: $0, answer: $1)
        },
        answerCallRecording: @escaping @MainActor (String, [AnyHashable: Any]) async -> Void = { action, userInfo in
            guard let recording = CallManagerHost.shared.manager?.recording,
                  let accepted = CallRecordingConsentNotification.answer(action: action, userInfo: userInfo, phase: recording.phase) else { return }
            _ = recording.answer(accepted: accepted)
        },
        markReadThroughStore: @escaping @MainActor (String) async -> Bool = {
            await ConversationStore.shared.markReadDurably($0)
        },
        // ios-systeme-7 — l'inscription que l'extension relit avant de livrer.
        recordPendingRevocations: @escaping @MainActor ([String]) -> Void = {
            PendingBannerRevocations.inAppGroup().record($0, now: Date())
        }
    ) {
        self.markReadThroughStore = markReadThroughStore
        self.recordPendingRevocations = recordPendingRevocations
        self.stopBring = stopBring
        self.answerWellness = answerWellness
        self.answerBatteryAsk = answerBatteryAsk
        self.presentBatteryAsk = presentBatteryAsk
        self.handleLocationAsk = handleLocationAsk
        self.answerRelationCheck = answerRelationCheck
        self.answerCallRecording = answerCallRecording
        self.repliesAwaitingRegime = repliesAwaitingRegime
        self.awaitingReplyRules = awaitingReplyRules
        self.destinationGuard = destinationGuard
        self.notifyRefusedEndToEndReply = notifyRefusedEndToEndReply
        self.endToEnd = endToEnd
        self.messageService = messageService
        self.conversationService = conversationService
        self.postService = postService
        self.commentPublisher = commentPublisher
        self.notifyUnsentComment = notifyUnsentComment
        self.friendService = friendService
        self.replyQueue = replyQueue
        self.injectedPersistence = messagePersistence
        self.injectedPrepareReplyQueue = prepareReplyQueue
        self.backgroundTasks = backgroundTasks
        self.authTokenProvider = authTokenProvider
        self.applyAuthToken = applyAuthToken
        self.currentUserId = currentUserId
        self.preferredLanguage = preferredLanguage
        self.isRegisteredUser = isRegisteredUser
        self.openNotification = openNotification
        self.dialCallBack = dialCallBack
        self.localMarkRead = localMarkRead
        self.consume = consume
        self.removeDeliveredForConversation = removeDeliveredForConversation
        self.removeDeliveredForPost = removeDeliveredForPost
        self.removeDeliveredForNotificationIds = removeDeliveredForNotificationIds
        self.openExternalURL = openExternalURL
        self.openDeepLink = openDeepLink
        self.presentNewContact = presentNewContact
        self.conversationLocks = conversationLocks
        self.notifyRefusedReply = notifyRefusedReply
    }

    // MARK: - Entry point

    func handle(
        actionIdentifier: String,
        userInfo: [AnyHashable: Any],
        replyText: String?
    ) async {
        let taskLease = BackgroundTaskLease(
            scheduler: backgroundTasks,
            name: "meeshy.notification-action"
        )
        defer { taskLease.end() }

        // Background cold-launch never runs `checkExistingSession`, so
        // `APIClient.shared.authToken` is nil even though the Keychain has a
        // valid JWT. `AuthManager.authToken` reads the Keychain lazily —
        // push it to the API client before ANY network call.
        applyAuthToken(authTokenProvider())

        let payload = NotificationPayload(userInfo: userInfo)
        guard !refusesUnderConversationPin(actionIdentifier, payload: payload, userInfo: userInfo) else { return }

        switch actionIdentifier {
        case UNNotificationDefaultActionIdentifier:
            await handleDefaultTap(payload, userInfo: userInfo)

        case UNNotificationDismissActionIdentifier: break

        case MeeshyNotificationAction.markRead.rawValue:
            await handleMarkRead(payload)

        case MeeshyNotificationAction.reply.rawValue:
            await handleReply(payload, userInfo: userInfo, replyText: replyText)

        case MeeshyNotificationAction.comment.rawValue:
            await handleComment(payload, userInfo: userInfo, replyText: replyText)

        case MeeshyNotificationAction.accept.rawValue:
            await handleFriendResponse(payload, userInfo: userInfo, accepted: true)

        case MeeshyNotificationAction.decline.rawValue:
            await handleFriendResponse(payload, userInfo: userInfo, accepted: false)

        case MeeshyNotificationAction.callback.rawValue:
            await handleCallBack(payload, userInfo: userInfo)

        case MeeshyNotificationAction.view.rawValue,
             MeeshyNotificationAction.answerCall.rawValue:
            // All of these surface the app to the relevant screen — the
            // deep-link router decides the destination based on payload.type.
            await openAndConsume(payload, userInfo: userInfo)

        case MeeshyNotificationAction.openInMaps.rawValue,
             MeeshyNotificationAction.addContact.rawValue,
             MeeshyNotificationAction.joinInvite.rawValue:
            handleDetailAction(actionIdentifier, userInfo: userInfo)
            await consumeTapped(payload)

        case let action where BringNotificationReply.stopsTheBring(action):
            await handleStopBring(userInfo, reply: BringNotificationReply.reply(from: action))

        case MeeshyNotificationAction.wellnessOk.rawValue:
            await handleWellnessOk(payload)
        case MeeshyNotificationAction.batteryAskYes.rawValue, MeeshyNotificationAction.batteryAskNo.rawValue,
             MeeshyNotificationAction.locationAskYes.rawValue, MeeshyNotificationAction.locationAskNo.rawValue,
             MeeshyNotificationAction.wellbeingFine.rawValue, MeeshyNotificationAction.callAskAvailable.rawValue,
             MeeshyNotificationAction.callAskNotNow.rawValue, MeeshyNotificationAction.callAskCallBack.rawValue:
            await handleAskAnswer(actionIdentifier, payload: payload, userInfo: userInfo)
        case MeeshyNotificationAction.callRecordingAccept.rawValue, MeeshyNotificationAction.callRecordingRefuse.rawValue: await answerCallRecording(actionIdentifier, userInfo)

        case MeeshyNotificationAction.declineCall.rawValue:
            // Silent decline — no navigation. The VoIP layer handles the
            // actual decline via CallKit; APNs declineCall is just
            // bookkeeping so we don't reopen the call screen.
            break
        default:
            await openAndConsume(payload, userInfo: userInfo)
        }
    }

    /// #17442 — la bannière d'un Bring : il s'éteint partout, une réponse choisie part avec l'arrêt, l'app ne s'ouvre pas.
    /// Le Bring d'un AUTRE compte du téléphone ouvre ce compte : rien ne s'arrête ni ne se dit au nom de celui-ci.
    private func handleStopBring(_ userInfo: [AnyHashable: Any], reply: BringStopReply?) async {
        guard isAddressedToActiveAccount(userInfo) else { return openNotification(userInfo) }
        guard let bringId = userInfo["bringId"] as? String, !bringId.isEmpty else { return }
        await stopBring(BringBannerAnswer(bringId: bringId, reply: reply, fromUserId: userInfo["fromUserId"] as? String,
                                          toUserId: PushTapAccountRoute.recipient(of: userInfo)))
    }

    /// #6999 — OUVRIR, c'est CONSOMMER ; la navigation d'ABORD, la consommation attend le `markAsRead` REST. Toucher
    /// « Tout va bien ? » (#18738), c'est déjà répondre « Je vais bien ».
    private func handleDefaultTap(_ payload: NotificationPayload, userInfo: [AnyHashable: Any]) async {
        if userInfo["type"] as? String == BatteryContract.askNotificationType, isAddressedToActiveAccount(userInfo) {
            await presentBatteryAsk(userInfo)
            await consumeTapped(payload)
            return
        }
        if userInfo["type"] as? String == CallRecordingConsentNotification.type { return }
        if userInfo["type"] as? String == LocationAskContract.notificationType, isAddressedToActiveAccount(userInfo) {
            await handleLocationAsk(.tap, userInfo)
            await consumeTapped(payload)
            return
        }
        openNotification(userInfo)
        guard isAddressedToActiveAccount(userInfo) else { return }
        if userInfo["type"] as? String == InactivityCheckContract.wellnessCheckNotificationType {
            await answerWellness()
        }
        await consumeTapped(payload)
    }

    /// Le push d'un AUTRE compte enregistré ouvre ce compte (`PushTapAccountSwitch`) : la session active ne
    /// consomme pas une notification qui n'est pas la sienne, ni ne répond à sa place.
    private func isAddressedToActiveAccount(_ userInfo: [AnyHashable: Any]) -> Bool {
        NotificationReplyFailure.isAddressed(to: currentUserId(), userInfo: userInfo)
    }

    private func openAndConsume(_ payload: NotificationPayload, userInfo: [AnyHashable: Any]) async {
        openNotification(userInfo)
        guard isAddressedToActiveAccount(userInfo) else { return }
        await consumeTapped(payload)
    }

    /// « Tu as la charge ? » — Oui / Non depuis la bannière : mon niveau part une fois, l'app ne s'ouvre pas. Une
    /// notification d'un autre compte ne répond pas à sa place.
    private func handleBatteryAskAnswer(_ identifier: String, payload: NotificationPayload,
                                        userInfo: [AnyHashable: Any]) async {
        guard isAddressedToActiveAccount(userInfo),
              let answer = BatteryAskNotificationCategory.answer(forAction: identifier),
              let askId = userInfo["askId"] as? String, !askId.isEmpty else { return }
        await answerBatteryAsk(askId, answer)
        await consumeTapped(payload)
    }

    /// « Rappeler » sur un appel manqué : l'appel part vers l'appelant, ou la notification s'ouvre sans appelant lisible.
    private func handleCallBack(_ payload: NotificationPayload, userInfo: [AnyHashable: Any]) async {
        await consumeTapped(payload)
        guard let request = CallBackRequest(notification: payload) else {
            openNotification(userInfo)
            return
        }
        dialCallBack(request)
    }

    /// La réponse d'une demande de proche : « Tu as la charge ? », « Tu es où ? » (#23175), « Tu vas bien ? » ou
    /// « Dispo pour un appel ? » (#25269).
    private func handleAskAnswer(_ identifier: String, payload: NotificationPayload, userInfo: [AnyHashable: Any]) async {
        if RelationCheckNotificationCategory.gesture(forAction: identifier) != nil {
            return await handleRelationCheckAnswer(identifier, payload: payload, userInfo: userInfo)
        }
        guard let gesture = LocationAskNotificationCategory.gesture(forAction: identifier) else {
            return await handleBatteryAskAnswer(identifier, payload: payload, userInfo: userInfo)
        }
        await handleLocationAskAnswer(gesture, payload: payload, userInfo: userInfo)
    }

    /// « Tu es où ? » — Oui / Non depuis la bannière. Une notification d'un autre compte ne répond pas à sa place.
    private func handleLocationAskAnswer(_ gesture: LocationAskNotificationGesture, payload: NotificationPayload,
                                         userInfo: [AnyHashable: Any]) async {
        guard isAddressedToActiveAccount(userInfo) else { return }
        await handleLocationAsk(gesture, userInfo)
        await consumeTapped(payload)
    }

    /// « Tu vas bien ? » / « Dispo pour un appel ? » (#25269) depuis la bannière. « Appeler » compose l'appel vers le
    /// demandeur et lui répond « Oui, dispo ». Une notification d'un autre compte ne répond pas à sa place.
    private func handleRelationCheckAnswer(_ identifier: String, payload: NotificationPayload,
                                           userInfo: [AnyHashable: Any]) async {
        guard isAddressedToActiveAccount(userInfo),
              let gesture = RelationCheckNotificationCategory.gesture(forAction: identifier) else { return }
        let askId = (userInfo["askId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        switch gesture {
        case .answer(let answer):
            guard let askId else { return }
            await answerRelationCheck(askId, answer)
        case .callBack:
            if let request = RelationCheckNotificationCategory.callBackRequest(userInfo: userInfo, payload: payload) {
                dialCallBack(request)
            } else {
                openNotification(userInfo)
            }
            if let askId { await answerRelationCheck(askId, .available) }
        }
        await consumeTapped(payload)
    }

    /// #18738 — « Je vais bien » depuis la bannière : la réponse part, l'app ne s'ouvre pas.
    private func handleWellnessOk(_ payload: NotificationPayload) async {
        await answerWellness()
        await consumeTapped(payload)
    }

    // MARK: - Conversation verrouillée par PIN (#12655)

    /// Les gestes qu'une conversation sous PIN refuse depuis l'écran
    /// verrouillé : ceux qui ÉCRIVENT dans la conversation (répondre, marquer
    /// lu), ceux qui AGISSENT sur son contenu (suivre l'invitation, ajouter
    /// le contact, ouvrir la position dans Plans) et celui qui NOMME qui a
    /// appelé, en le faisant sonner (rappeler, #26800).
    static let pinGuardedActions: Set<String> = [
        MeeshyNotificationAction.reply.rawValue,
        MeeshyNotificationAction.markRead.rawValue,
        MeeshyNotificationAction.joinInvite.rawValue,
        MeeshyNotificationAction.addContact.rawValue,
        MeeshyNotificationAction.openInMaps.rawValue,
        MeeshyNotificationAction.callback.rawValue,
    ]

    /// Défense en profondeur derrière la catégorie sans action de l'extension :
    /// une bannière livrée avant le verrou, ou catégorisée par la passerelle
    /// quand l'extension n'a pas tourné (tuée, hors budget), porte encore ses
    /// gestes. Sur une conversation verrouillée (ou une charge scellée), rien
    /// ne part, rien n'est marqué lu, aucun lien n'est suivi : l'app s'ouvre
    /// sur la conversation, que la porte du routeur garde par le PIN. Une
    /// réponse, exécutée en arrière-plan, le dit par une notification locale.
    private func refusesUnderConversationPin(
        _ actionIdentifier: String,
        payload: NotificationPayload,
        userInfo: [AnyHashable: Any]
    ) -> Bool {
        guard Self.pinGuardedActions.contains(actionIdentifier) else { return false }
        let recipient = PushTapAccountRoute.recipient(of: userInfo)
        let locked = payload.conversationId.map { conversationLocks.mayBeLocked($0, for: recipient) } ?? false
        guard locked || NSEAttachmentPolicy.isSealedForLockedConversation(userInfo) else { return false }
        logger.info("notification action refused: conversation locked by PIN")
        if actionIdentifier == MeeshyNotificationAction.reply.rawValue {
            notifyRefusedReply(payload.conversationId)
        }
        openNotification(userInfo)
        return true
    }

    // MARK: - Détail d'un message (#8858)

    /// Exécute le geste que la catégorie du détail propose. Le détail se relit
    /// par la MÊME politique que l'extension a appliquée pour choisir la
    /// catégorie — protection comprise. Faute de détail lisible, le geste
    /// ouvre la notification : un bouton ne reste jamais inerte.
    private func handleDetailAction(_ actionIdentifier: String, userInfo: [AnyHashable: Any]) {
        switch (actionIdentifier, NotificationDetailPolicy.detail(userInfo: userInfo)) {
        case (MeeshyNotificationAction.openInMaps.rawValue, .location(let place)?):
            guard let url = place.mapsURL else { return openNotification(userInfo) }
            openExternalURL(url)
        case (MeeshyNotificationAction.addContact.rawValue, .contact(let card)?):
            openNotification(userInfo)
            presentNewContact(card)
        case (MeeshyNotificationAction.joinInvite.rawValue, .invite(let invite)?):
            // Une invitation ne mène qu'à une jointure : un lien d'e-mail
            // glissé à sa place n'entre jamais par la voie système (#10874).
            guard Self.isInvitation(invite.url) else { return openNotification(userInfo) }
            openDeepLink(invite.url)
        default:
            openNotification(userInfo)
        }
    }

    static func isInvitation(_ url: URL) -> Bool {
        switch DeepLinkParser.parse(url) {
        case .joinLink, .chatLink: return true
        default: return false
        }
    }

    // MARK: - Consommation d'une bannière (#6999)

    /// Marque lue la notification que le geste vient d'ouvrir ou de résoudre.
    ///
    /// `notificationId` est la SEULE clé qui couvre tous les types : un
    /// `security_alert`, un `login_new_device`, un `password_changed`, un
    /// `friend_request` n'ont ni `conversationId` ni `postId`, et n'avaient donc
    /// aucun chemin vers « lu » — ils le restaient à vie. Le gateway la pose
    /// depuis toujours ; c'est le décodeur client qui l'ignorait.
    ///
    /// La consommation par FIL (conversation, post) n'est PAS faite ici : elle
    /// suit la navigation (`onConversationOpened` / `onPostOpened`), qui sait
    /// ce qui s'est réellement ouvert. Faire les deux marquerait lues des
    /// lignes que l'utilisateur n'a pas atteintes si le routage échoue.
    func consumeTapped(_ payload: NotificationPayload) async {
        guard let notificationId = payload.notificationId else { return }
        await consume(.notification(id: notificationId))
    }

    // MARK: - Mark read

    private func handleMarkRead(_ payload: NotificationPayload) async {
        guard let conversationId = payload.conversationId else { return }
        localMarkRead(conversationId)
        // ios-systeme-4 — le store porte l'envoi dans sa file persistante (rejeu au retour du
        // réseau) ; le POST direct n'est que le repli d'une conversation que le store ne connaît pas.
        if !(await markReadThroughStore(conversationId)) {
            do {
                try await conversationService.markRead(conversationId: conversationId)
            } catch {
                logger.error("markRead REST failed for \(conversationId, privacy: .public): \(error.localizedDescription, privacy: .public)")
            }
        }
        removeDeliveredForConversation(conversationId)
    }

    /// #14667, #14673 — la suite des réponses dont le régime attend : relecture,
    /// retrait, effacement du clair (`NotificationReplyRegimeWait`).
    lazy var awaitingReplies = NotificationReplyRegimeWait(
        store: repliesAwaitingRegime,
        rules: awaitingReplyRules,
        endToEnd: endToEnd,
        currentUserId: currentUserId,
        destination: { [unowned self] in await self.replyRegime.destination(of: $0, userInfo: [:]) },
        offThreadReply: { [unowned self] in self.offThreadReply },
        sendReadable: { [unowned self] in await self.sendReadableReply($0, senderId: $1) },
        notifyRefusedEndToEndReply: notifyRefusedEndToEndReply
    )
}
