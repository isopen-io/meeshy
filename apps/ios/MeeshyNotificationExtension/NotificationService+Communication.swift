import UserNotifications
import Foundation
import Intents

extension NotificationService {

    // MARK: - Communication Notifications

    /// Siri retient l'échange SOUS sa conversation : l'app l'oublie quand la conversation reçoit un code (#26800).
    static func donateToSiri(_ intent: INSendMessageIntent, conversationKey: String) {
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = INInteractionDirection.incoming
        interaction.groupIdentifier = conversationKey
        interaction.donate { _ in }
    }

    /// Creates an `INSendMessageIntent` and returns updated notification content
    /// that iOS renders with circular avatar + sender name + group name.
    static func applyCommunicationIntent(
        to content: UNMutableNotificationContent,
        avatarData: Data?
    ) -> UNNotificationContent {
        let userInfo = content.userInfo

        let senderName = (userInfo["senderDisplayName"] as? String)
            .flatMap { $0.isEmpty ? nil : $0 }
            ?? (userInfo["senderUsername"] as? String)
            .flatMap { $0.isEmpty ? nil : $0 }
            ?? "Meeshy"

        let senderId = (userInfo["senderId"] as? String) ?? UUID().uuidString
        let conversationId = (userInfo["conversationId"] as? String) ?? ""

        let senderImage: INImage? = avatarData.flatMap { INImage(imageData: $0) }

        let senderHandle = INPersonHandle(value: senderId, type: .unknown)
        let sender = INPerson(
            personHandle: senderHandle,
            nameComponents: nil,
            displayName: senderName,
            image: senderImage,
            contactIdentifier: nil,
            customIdentifier: senderId
        )

        let conversationType = userInfo["conversationType"] as? String ?? ""

        // Cadrage : une notification SOCIALE n'a pas de conversation et tombait
        // donc en 1:1, mode où iOS n'affiche que le nom et le corps — son
        // sous-titre (« a commenté un réel · Publication de Windie Nh »)
        // n'atteignait jamais l'écran. On la cadre en groupe pour que l'action
        // devienne le `speakableGroupName`, seul champ rendu sous le nom.
        let framing = NotificationPayloadHelpers.communicationFraming(
            conversationId: conversationId,
            conversationType: conversationType,
            postId: userInfo["postId"] as? String ?? "",
            notificationId: userInfo["notificationId"] as? String ?? "",
            subtitle: content.subtitle
        )
        let isGroup = framing.usesGroupFraming

        let speakableGroupName: INSpeakableString?
        if let socialGroupName = framing.groupName {
            speakableGroupName = INSpeakableString(spokenPhrase: socialGroupName)
        } else if isGroup {
            // iOS renders `speakableGroupName` as the group line in the Communication
            // Notification subtitle (and IGNORES content.subtitle there). So we carry
            // the FULLY DECORATED name here — type glyph + favorite emoji + customName
            // ?? canonical title + (category) + mute/lock badges — via the same
            // Local-First composition used by `composedConversationSubtitle`.
            let localDetails = (userInfo["conversationId"] as? String)
                .flatMap { NSEDataSync.conversationDetails(forId: $0) }
            let decorated = NotificationPayloadHelpers.composedConversationSubtitle(
                conversationType: conversationType,
                conversationTitle: userInfo["conversationTitle"] as? String,
                customName: localDetails?.customName,
                favoriteEmoji: localDetails?.favoriteEmoji,
                categoryName: localDetails?.categoryName,
                isMuted: localDetails?.isMuted ?? false,
                isLocked: localDetails?.isLocked ?? false
            )
            let groupTitle = decorated
                ?? (userInfo["conversationTitle"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                ?? content.title
            speakableGroupName = INSpeakableString(spokenPhrase: groupTitle)
        } else {
            speakableGroupName = nil
        }

        // iOS surfaces the group name (speakableGroupName) in the Communication
        // Notification subtitle ONLY when the intent is a GROUP conversation, which
        // requires ≥2 recipients. With recipients:nil iOS renders a 1:1 banner
        // (sender as title, no group subtitle) and IGNORES any manually-set
        // content.subtitle — confirmed empirically on iOS 26.3.1. We synthesize
        // neutral members keyed by the framing key purely to trigger group mode;
        // the displayed name comes from speakableGroupName, not these handles.
        // La clé vient du cadrage (conversation, sinon `post:<id>`, sinon
        // l'identifiant de notification) : la chaîne vide que TOUTES les
        // notifications sociales partageaient les fondait en un seul fil.
        let intentKey = framing.intentKey
        let groupRecipients: [INPerson]? = isGroup ? [
            INPerson(personHandle: INPersonHandle(value: "\(intentKey)#m1", type: .unknown),
                     nameComponents: nil, displayName: "", image: nil,
                     contactIdentifier: nil, customIdentifier: "\(intentKey)#m1"),
            INPerson(personHandle: INPersonHandle(value: "\(intentKey)#m2", type: .unknown),
                     nameComponents: nil, displayName: "", image: nil,
                     contactIdentifier: nil, customIdentifier: "\(intentKey)#m2")
        ] : nil

        let intent = INSendMessageIntent(
            recipients: groupRecipients,
            outgoingMessageType: .unknown,
            content: content.body,
            speakableGroupName: speakableGroupName,
            conversationIdentifier: intentKey,
            serviceName: nil,
            sender: sender,
            attachments: nil
        )

        if isGroup, let senderImage {
            intent.setImage(senderImage, forParameterNamed: \INSendMessageIntent.speakableGroupName)
        }

        donateToSiri(intent, conversationKey: intentKey)

        do {
            let updatedContent = try content.updating(from: intent)

            // Bug A — `content.updating(from: intent)` wipes the APN-native
            // `subtitle` field. Pour une conversation de groupe, on RECOMPOSE le
            // subtitle CÔTÉ CLIENT (Local-First) : `<icône de type> <customName
            // ?? titre>`. Le gateway n'envoie que les identifiants bruts ; le
            // `customName` (renommage LOCAL) est résolu depuis le snapshot App
            // Group keyé par conversationId — préféré au titre canonique,
            // possiblement en avance sur le backend. Pour une notif sociale, le
            // helper restaure le subtitle explicite du gateway tel quel.
            let localDetails = (userInfo["conversationId"] as? String)
                .flatMap { NSEDataSync.conversationDetails(forId: $0) }
            if let restored = NotificationPayloadHelpers.preservedSubtitle(
                originalSubtitle: content.subtitle,
                currentSubtitle: updatedContent.subtitle,
                userInfo: userInfo,
                customName: localDetails?.customName,
                favoriteEmoji: localDetails?.favoriteEmoji,
                categoryName: localDetails?.categoryName,
                isMuted: localDetails?.isMuted ?? false,
                isLocked: localDetails?.isLocked ?? false
            ),
               let mutable = updatedContent.mutableCopy() as? UNMutableNotificationContent {
                mutable.subtitle = restored
                return mutable
            }

            return updatedContent
        } catch {
            return content
        }
    }
}
