enum SessionOpeningStep: Equatable {
    case tagCrashReports(userId: String?)
    case replayShareLinkAwaitingAccount
    case startNotificationCoordinators
    case startCache
    case configureStoryPublishing
    case hydrateFriendships
    case reconnectSockets
    case activateConversationStoreBridge
    case promptPushPermission
    case refreshUnreadCount
    case reRegisterPushTokens
    /// #3707 — l'installation s'enrôle auprès de l'annuaire libsignal et ouvre ses enveloppes.
    case startEndToEnd(userId: String?)
    case migrateKeychain
}

enum SessionClosingStep: Equatable {
    case untagCrashReports
    case resetNotifications
    case clearFriendships
    /// Les récents du panneau d'ajout (contacts partagés, usage) et le registre des récents (#23181) :
    /// `ComposerRecentsUsage.purgeAll()`, `RecentUsageLedger.shared.purgeAll()`.
    case clearComposerRecents
    /// Où l'offre de tout traduire a déjà paru (#26427) : `ConversationTranslationOfferMemory.purgeAll()`.
    case clearTranslationOffers
    /// L'écran à rouvrir au prochain lancement (#26156) : `LastScreenKeeper.shared.clear()`.
    case clearLastScreen
    /// Les stickers de bibliothèque lus pour ce compte (#23147) : `UserStickerStore.shared.purge()`, et les images
    /// fixes des stickers par référence posés sur les scènes : `StickerRefStill.purge()`, et les médias KLIPY résolus
    /// en mémoire (#23146) : `KlipyRefResolver.shared.purge()`, et ce que les stickers de pack ont déjà dessiné
    /// (#26351) : `StickerRefMemory.purge()`, avec les lignes lues d'avance (`StickerRefWarmUp.forget()`).
    case clearStickerReads
    case clearE2EESessions
    case stopEndToEnd
    case unbindCache
    case unregisterVoIP
    case endActiveCall
    case disconnectSockets
    case stopSocketRelays
    case cancelBackgroundTasks
}

struct SessionTransitionContext: Equatable {
    let userId: String?
    let friendshipsHydrated: Bool
    let hasActiveCall: Bool
}

enum SessionTransitionPlan {
    static func opening(_ context: SessionTransitionContext) -> [SessionOpeningStep] {
        let friendships: [SessionOpeningStep] = context.friendshipsHydrated ? [] : [.hydrateFriendships]
        return [
            [.tagCrashReports(userId: context.userId)],
            [.replayShareLinkAwaitingAccount, .startNotificationCoordinators, .startCache, .configureStoryPublishing],
            friendships,
            [.reconnectSockets, .activateConversationStoreBridge],
            [.promptPushPermission, .refreshUnreadCount, .reRegisterPushTokens],
            [.startEndToEnd(userId: context.userId), .migrateKeychain],
        ].flatMap { $0 }
    }

    static func closing(_ context: SessionTransitionContext) -> [SessionClosingStep] {
        let endCall: [SessionClosingStep] = context.hasActiveCall ? [.endActiveCall] : []
        return [
            [.untagCrashReports, .resetNotifications, .clearFriendships, .clearComposerRecents, .clearTranslationOffers, .clearLastScreen, .clearStickerReads, .clearE2EESessions, .stopEndToEnd, .unbindCache, .unregisterVoIP],
            endCall,
            [.disconnectSockets, .stopSocketRelays, .cancelBackgroundTasks],
        ].flatMap { $0 }
    }
}
