import Foundation

enum MeeshyNotificationCategory: String {
    case message = "MEESHY_MESSAGE"
    case mention = "MEESHY_MENTION"
    case friendRequest = "MEESHY_FRIEND_REQUEST"
    case social = "MEESHY_SOCIAL"
    case socialCommentable = "MEESHY_SOCIAL_COMMENTABLE"
    case callIncoming = "MEESHY_CALL_INCOMING"
    case callMissed = "MEESHY_CALL_MISSED"
    /// Legacy single call category — superseded by the incoming/missed split,
    /// kept for pushes categorized by a stale NSE during rollout.
    case call = "MEESHY_CALL"
    /// #8858 — les catégories du DÉTAIL d'un message, choisies par la NSE
    /// (`NotificationDetailPolicy.refinedCategory`).
    case location = "MEESHY_LOCATION"
    case contact = "MEESHY_CONTACT"
    case invite = "MEESHY_INVITE"
    /// #8859 — un vocal dont la piste voyage : la notification DÉPLOYÉE le
    /// fait écouter (`MeeshyNotificationContentExtension`).
    case audio = "MEESHY_AUDIO"
    /// #7455 — un message éphémère : la notification DÉPLOYÉE montre son
    /// décompte vivant (`MeeshyNotificationContentExtension`).
    case ephemeral = "MEESHY_EPHEMERAL"
    /// #12655 — une conversation verrouillée par PIN : aucune action rapide
    /// (`NSEAttachmentPolicy.lockedConversationCategory`).
    case lockedConversation = "MEESHY_LOCKED_CONVERSATION"
    /// #17143 — le réveil d'un talkie : la SEULE notification dont la voix se joue sur place
    /// (`NotificationDetailPolicy.talkieCategory`, lecteur de la notification déployée).
    case talkie = "MEESHY_TALKIE"
    /// #17442 — le Bring : le littéral est celui de la passerelle (`BRING_PUSH_CATEGORY`), pas un `MEESHY_*`.
    case bring = "BRING"
    /// #18738 — « Tout va bien ? » : l'action « Je vais bien » répond sans ouvrir l'app (catégorie posée par la NSE).
    case wellnessCheck = "MEESHY_WELLNESS_CHECK"
    /// « Tu as la charge ? » : Oui / Non répondent sans ouvrir l'app (catégorie posée par la passerelle et la NSE).
    case batteryAsk = "MEESHY_BATTERY_ASK"
    /// « Tu es où ? » (#23175) : Non répond sans ouvrir l'app, Oui l'ouvre pour lire la position au premier plan.
    case locationAsk = "MEESHY_LOCATION_ASK"
    /// « Tu vas bien ? » (#25269) : « Je vais bien » répond sans ouvrir l'app.
    case wellbeingAsk = "MEESHY_WELLBEING_ASK"
    /// « Dispo pour un appel ? » (#25269) : « Oui, dispo » · « Appeler » · « Pas maintenant ».
    case callAsk = "MEESHY_CALL_ASK"
    /// #24226 — la demande d'enregistrement d'un appel, app en arrière-plan : Refuser / Accepter répondent sur place.
    case callRecordingConsent = "MEESHY_CALL_RECORDING_CONSENT"
}

enum MeeshyNotificationAction: String {
    case reply = "MEESHY_ACTION_REPLY"
    case markRead = "MEESHY_ACTION_MARK_READ"
    case view = "MEESHY_ACTION_VIEW"
    case comment = "MEESHY_ACTION_COMMENT"
    case accept = "MEESHY_ACTION_ACCEPT"
    case decline = "MEESHY_ACTION_DECLINE"
    case callback = "MEESHY_ACTION_CALLBACK"
    case answerCall = "MEESHY_ACTION_ANSWER_CALL"
    case declineCall = "MEESHY_ACTION_DECLINE_CALL"
    case openInMaps = "MEESHY_ACTION_OPEN_IN_MAPS"
    case addContact = "MEESHY_ACTION_ADD_CONTACT"
    case joinInvite = "MEESHY_ACTION_JOIN_INVITE"
    /// #17442 — « Arrêter » sur la bannière d'un Bring.
    case stopBring = "MEESHY_ACTION_STOP_BRING"
    /// #18738 — « Je vais bien » sur « Tout va bien ? ».
    case wellnessOk = "MEESHY_ACTION_WELLNESS_OK"
    /// « Oui » / « Non » sur « Tu as la charge ? ».
    case batteryAskYes = "MEESHY_ACTION_BATTERY_ASK_YES"
    case batteryAskNo = "MEESHY_ACTION_BATTERY_ASK_NO"
    /// « Oui » / « Non » sur « Tu es où ? » (#23175).
    case locationAskYes = "MEESHY_ACTION_LOCATION_ASK_YES"
    case locationAskNo = "MEESHY_ACTION_LOCATION_ASK_NO"
    /// « Je vais bien » sur « Tu vas bien ? » (#25269).
    case wellbeingFine = "MEESHY_ACTION_WELLBEING_FINE"
    /// « Oui, dispo » · « Appeler » · « Pas maintenant » sur « Dispo pour un appel ? » (#25269).
    case callAskAvailable = "MEESHY_ACTION_CALL_ASK_AVAILABLE"
    case callAskCallBack = "MEESHY_ACTION_CALL_ASK_CALL_BACK"
    case callAskNotNow = "MEESHY_ACTION_CALL_ASK_NOT_NOW"
    /// #24226 — Accepter / Refuser l'enregistrement d'un appel depuis la notification.
    case callRecordingAccept = "MEESHY_ACTION_CALL_RECORDING_ACCEPT"
    case callRecordingRefuse = "MEESHY_ACTION_CALL_RECORDING_REFUSE"
}
