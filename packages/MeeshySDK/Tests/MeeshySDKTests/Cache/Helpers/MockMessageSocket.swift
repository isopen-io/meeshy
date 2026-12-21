import Combine
@testable import MeeshySDK

final class MockMessageSocket: MessageSocketProviding, @unchecked Sendable {
    let messageReceived = PassthroughSubject<APIMessage, Never>()
    let messageEdited = PassthroughSubject<APIMessage, Never>()
    let messageDeleted = PassthroughSubject<MessageDeletedEvent, Never>()
    let messageExpired = PassthroughSubject<MessageExpiredEvent, Never>()
    let messageCitedPostWithdrawn = PassthroughSubject<MessageCitedPostWithdrawnEvent, Never>()
    let messageCountdownStarted = PassthroughSubject<MessageCountdownStartedEvent, Never>()
    let messageHiddenForMe = PassthroughSubject<MessageHiddenForMeEvent, Never>()
    let messageRestoredForMe = PassthroughSubject<MessageRestoredForMeEvent, Never>()
    let messagePinned = PassthroughSubject<MessagePinnedEvent, Never>()
    let messageUnpinned = PassthroughSubject<MessageUnpinnedEvent, Never>()
    let reactionAdded = PassthroughSubject<ReactionUpdateEvent, Never>()
    let reactionRemoved = PassthroughSubject<ReactionUpdateEvent, Never>()
    let attachmentReactionAdded = PassthroughSubject<AttachmentReactionUpdateEvent, Never>()
    let attachmentReactionRemoved = PassthroughSubject<AttachmentReactionUpdateEvent, Never>()
    let typingStarted = PassthroughSubject<TypingEvent, Never>()
    let typingStopped = PassthroughSubject<TypingEvent, Never>()
    let unreadUpdated = PassthroughSubject<UnreadUpdateEvent, Never>()
    let userStatusChanged = PassthroughSubject<UserStatusEvent, Never>()
    let presenceSnapshotReceived = PassthroughSubject<PresenceSnapshotEvent, Never>()
    let readStatusUpdated = PassthroughSubject<ReadStatusUpdateEvent, Never>()
    let pendingMessagesDelivered = PassthroughSubject<PendingMessagesDeliveredEvent, Never>()
    let attachmentStatusUpdated = PassthroughSubject<AttachmentStatusUpdatedEvent, Never>()
    let attachmentUpdated = PassthroughSubject<AttachmentUpdatedEvent, Never>()
    let attachmentDeleted = PassthroughSubject<AttachmentDeletedEvent, Never>()
    let conversationJoined = PassthroughSubject<ConversationParticipationEvent, Never>()
    let conversationJoinError = PassthroughSubject<ConversationJoinErrorEvent, Never>()
    let conversationLeft = PassthroughSubject<ConversationParticipationEvent, Never>()
    let participantRoleUpdated = PassthroughSubject<ParticipantRoleUpdatedEvent, Never>()
    let participantRightsUpdated = PassthroughSubject<ParticipantRightsUpdatedEvent, Never>()
    let conversationUpdated = PassthroughSubject<ConversationUpdatedEvent, Never>()
    let userUpdated = PassthroughSubject<UserUpdatedEvent, Never>()
    let userIdentityUpdated = PassthroughSubject<UserIdentityUpdatedEvent, Never>()
    let participantJoined = PassthroughSubject<ParticipantJoinedEvent, Never>()
    let participantSelfLeft = PassthroughSubject<ParticipantLeftEvent, Never>()
    let participantBanned = PassthroughSubject<ParticipantBannedEvent, Never>()
    let participantUnbanned = PassthroughSubject<ParticipantUnbannedEvent, Never>()
    let conversationClosed = PassthroughSubject<ConversationClosedEvent, Never>()
    let conversationObsoleted = PassthroughSubject<ConversationObsoletedEvent, Never>()
    let communityUpdated = PassthroughSubject<CommunityUpdatedEvent, Never>()
    let communityMemberChanged = PassthroughSubject<CommunityMemberChange, Never>()
    let communityDeleted = PassthroughSubject<String, Never>()
    let conversationDeleted = PassthroughSubject<ConversationDeletedSocketEvent, Never>()
    let conversationRestored = PassthroughSubject<ConversationRestoredSocketEvent, Never>()
    let userPreferencesUpdated = PassthroughSubject<UserPreferencesUpdatedEvent, Never>()
    let userPreferencesConversationUpdated = PassthroughSubject<UserPreferencesConversationUpdatedSocketEvent, Never>()
    let conversationStatsReceived = PassthroughSubject<ConversationStatsEvent, Never>()
    let messageConsumed = PassthroughSubject<MessageConsumedEvent, Never>()
    let viewOncePurged = PassthroughSubject<ViewOncePurgedEvent, Never>()
    let messageStarred = PassthroughSubject<MessageStarredEvent, Never>()
    let liveLocationStarted = PassthroughSubject<LiveLocationStartedEvent, Never>()
    let liveLocationUpdated = PassthroughSubject<LiveLocationUpdatedEvent, Never>()
    let liveLocationStopped = PassthroughSubject<LiveLocationStoppedEvent, Never>()
    let translationReceived = PassthroughSubject<TranslationEvent, Never>()
    let translationFailed = PassthroughSubject<TranslationFailedEvent, Never>()
    let transcriptionReady = PassthroughSubject<TranscriptionReadyEvent, Never>()
    let transcriptionFailed = PassthroughSubject<TranscriptionFailedEvent, Never>()
    let audioTranslationReady = PassthroughSubject<AudioTranslationEvent, Never>()
    let audioTranslationProgressive = PassthroughSubject<AudioTranslationEvent, Never>()
    let audioTranslationCompleted = PassthroughSubject<AudioTranslationEvent, Never>()
    let audioTranslationFailed = PassthroughSubject<AudioTranslationFailedEvent, Never>()
    let didReconnect = PassthroughSubject<Void, Never>()
    let connectionRTT = PassthroughSubject<Double, Never>()
    let notificationReceived = PassthroughSubject<SocketNotificationEvent, Never>()
    let conversationNew = PassthroughSubject<ConversationNewEvent, Never>()
    let notificationRead = PassthroughSubject<NotificationReadEvent, Never>()
    let notificationDeleted = PassthroughSubject<NotificationDeletedEvent, Never>()
    let notificationCounts = PassthroughSubject<NotificationCountsEvent, Never>()
    let callOfferReceived = PassthroughSubject<CallOfferData, Never>()
    let callSignalOfferReceived = PassthroughSubject<CallAnswerData, Never>()
    let callAnswerReceived = PassthroughSubject<CallAnswerData, Never>()
    let callICECandidateReceived = PassthroughSubject<CallICECandidateData, Never>()
    let callEnded = PassthroughSubject<CallEndData, Never>()
    let callMissed = PassthroughSubject<CallMissedData, Never>()
    let callAlreadyAnswered = PassthroughSubject<CallAlreadyAnsweredData, Never>()
    let callParticipantJoined = PassthroughSubject<CallParticipantData, Never>()
    let callParticipantLeft = PassthroughSubject<CallParticipantData, Never>()
    let callMediaToggled = PassthroughSubject<CallMediaToggleData, Never>()
    let callError = PassthroughSubject<CallErrorData, Never>()
    let callIceServersRefreshed = PassthroughSubject<CallIceServersRefreshedData, Never>()
    let callQualityAlert = PassthroughSubject<CallQualityAlertData, Never>()
    let callScreenCaptureAlert = PassthroughSubject<CallScreenCaptureAlertData, Never>()
    let callForcedLeave = PassthroughSubject<CallForcedLeaveData, Never>()
    let callTranslatedSegmentReceived = PassthroughSubject<CallTranslatedSegmentData, Never>()
    let callTranscriptionActiveReceived = PassthroughSubject<CallTranscriptionActiveData, Never>()
    let reactionSynced = PassthroughSubject<ReactionSyncEvent, Never>()
    let mentionCreated = PassthroughSubject<MentionCreatedEvent, Never>()

    var isConnected: Bool = false
    var connectionState: ConnectionState = .disconnected
    var activeConversationId: String?

    private(set) var connectCallCount = 0
    private(set) var disconnectCallCount = 0
    private(set) var joinedConversations: [String] = []
    private(set) var leftConversations: [String] = []

    func connect() { connectCallCount += 1 }
    func connectAnonymous(sessionToken: String) { connectCallCount += 1 }
    func disconnect() { disconnectCallCount += 1 }
    func joinConversation(_ conversationId: String) { joinedConversations.append(conversationId) }
    func leaveConversation(_ conversationId: String) { leftConversations.append(conversationId) }
    func emitTypingStart(conversationId: String) {}
    func emitTypingStop(conversationId: String) {}
    func requestTranslation(messageId: String, targetLanguage: String) {}
    func emitLiveLocationStart(payload: LiveLocationStartPayload) {}
    func emitLiveLocationUpdate(payload: LiveLocationUpdatePayload) {}
    func emitLiveLocationStop(conversationId: String) {}
    func sendWithAttachments(conversationId: String, content: String?, attachmentIds: [String], replyToId: String?, storyReplyToId: String?, originalLanguage: String?, isEncrypted: Bool, clientMessageId: String, sticker: MessageSticker?) {}
    func emitCallInitiate(conversationId: String, isVideo: Bool) async throws -> MessageSocketManager.CallInitiateAck {
        MessageSocketManager.CallInitiateAck(callId: "mock-call-id", mode: "audio", iceServers: [])
    }
    func emitCallJoin(callId: String) {}
    func emitCallLeave(callId: String) {}
    func emitAppForeground(_ foreground: Bool) {}
    func addAttachmentReaction(attachmentId: String, messageId: String, emoji: String) {}
    func removeAttachmentReaction(attachmentId: String, messageId: String, emoji: String) {}
    func emitCallSignal(callId: String, type: String, payload: [String: Any]) {}
    func emitCallSignalWithAck(callId: String, type: String, payload: [String: Any]) async -> Bool { true }
    func emitCallToggleAudio(callId: String, enabled: Bool) {}
    func emitCallToggleVideo(callId: String, enabled: Bool) {}
    func emitCallEnd(callId: String) {}
    func emitCallEndWithAck(callId: String) async -> Bool { true }
    func emitCallHeartbeat(callId: String) {}
    func emitCallBackgrounded(callId: String, participantId: String) {}
    func emitCallForegrounded(callId: String, participantId: String) {}
    func emitCallScreenCaptureDetected(callId: String, participantId: String, isCapturing: Bool, kind: CallScreenCaptureKind) {}
    func emitCallTranscriptionSegment(callId: String, segment: CallTranscriptionSegmentPayload) {}
    func sendViaSocketFallback(conversationId: String, content: String?, attachmentIds: [String], replyToId: String?, storyReplyToId: String?, originalLanguage: String?, isEncrypted: Bool, clientMessageId: String, location: SharedPlace?, sticker: MessageSticker?) async -> MessageSocketManager.SendMessageAck? { nil }
}
