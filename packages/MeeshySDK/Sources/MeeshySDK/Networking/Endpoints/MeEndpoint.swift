// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run ios-endpoints:generate
//
// Les politiques d'authentification et de réessai ne sont PAS ici : ce sont des
// décisions client, écrites à la main en redéfinition de `MeeshyEndpoint`.

import Foundation

public enum MeEndpoint: MeeshyEndpoint, Sendable {
    case accountDeletion
    case agent
    case agentForget
    case agentSettings
    case birthDate
    case callAvailability
    case categories
    case categoriesByCategoryId(categoryId: String)
    case categoriesReorder
    case consents
    case consentsByPurpose(purpose: String)
    case contactExchange
    case deleteAccount
    case deleteAccountCancel
    case deleteAccountConfirm
    case deleteAccountDeleteNow
    case deviceActivity
    case deviceActivitySettings
    case deviceAlive
    case deviceBattery
    case deviceBatterySettings
    case deviceCall
    case deviceCallSettings
    case deviceMotion
    case deviceMotionSettings
    case deviceReachabilitySettings
    case deviceSettings
    case deviceSleep
    case deviceSleepSettings
    case deviceTimeZone
    case deviceTimeZoneSettings
    case engagement
    case export
    case gameChestClaim
    case gameDuoByDuoIdAbandon(duoId: String)
    case gameDuoByDuoIdAccept(duoId: String)
    case gameDuoInvite
    case gameFlameFreezes
    case gameFlameGoal
    case gameFlamePause
    case gameFlameRelight
    case gameFramesAtmosphere
    case gameGroupChallengesByConversationId(conversationId: String)
    case gameGroupChallengesByConversationIdChoose(conversationId: String)
    case gameGuideSeen
    case gameLeagueConsent
    case gameLeagueFriends
    case gameLeaguePseudonym
    case gameLeagueWeek
    case gameLeagueWeeksByWeekKey(weekKey: String)
    case gameMissionsByMissionIdReroll(missionId: String)
    case gamePhotoMomentsInvitations
    case gamePhotoMomentsKept
    case gamePhotoMomentsPresented
    case gamePrestige
    case gamePrivacy
    case gameSeasonsByNumber(number: String)
    case gameSeasonsCalendar
    case gameSeasonSeal
    case gameSeasonStepsByStepClaim(step: String)
    case gameShowcaseOrder
    case gameVisibility
    case healthFall
    case healthFallOk
    case healthFallSettings
    case healthUnwell
    case healthUnwellSettings
    case kernel
    case kernelAlertPosition
    case kernelAttempts
    case kernelCodeFinish
    case kernelCodeStart
    case kernelCodeTrial
    case kernelDepositKeys
    case kernelDeposits
    case kernelDepositsById(id: String)
    case kernelDepositsByIdCommit(id: String)
    case kernelDepositsByIdPartsByN(id: String, n: String)
    case kernelDepositsConvert
    case kernelDepositsDiscard
    case kernelDepositSetting
    case kernelDepositsUnconverted
    case kernelDestroy
    case kernelDestroyConfirm
    case kernelFolders
    case kernelFoldersRecovery
    case kernelItems
    case kernelItemsById(id: String)
    case kernelItemsByIdCommit(id: String)
    case kernelItemsByIdPartsByN(id: String, n: String)
    case kernelItemsMove
    case kernelLock
    case kernelSetupFinish
    case kernelSetupStart
    case kernelSetupTrial
    case kernelUnlockAbort
    case kernelUnlockFinish
    case kernelUnlockStart
    case liveActivityTokens
    case locationBlood
    case locationBloodSettings
    case locationConsultations
    case locationGhost
    case locationHistory
    case mediaLibrary
    case meeshMint
    case onboarding
    case permissions
    case preferences
    case preferencesApplication
    case preferencesAudio
    case preferencesCategories
    case preferencesCategoriesByCategoryId(categoryId: String)
    case preferencesCategoriesReorder
    case preferencesDocument
    case preferencesEncryption
    case preferencesMessage
    case preferencesNotification
    case preferencesPrivacy
    case preferencesVideo
    case profileDecor
    case root
    case securityEvents
    case sos
    case sosEnd
    case sosPosition
    case sosSettings
    case starredMessages
    case starredMessagesByMessageId(messageId: String)
    case stickers
    case stickersByStickerId(stickerId: String)
    case stickersByStickerIdUse(stickerId: String)
    case terms
    case wellnessOk
    case wellnessSettings

    public var path: String {
        switch self {
        case .accountDeletion: return "/api/v1/me/account/deletion"
        case .agent: return "/api/v1/me/agent"
        case .agentForget: return "/api/v1/me/agent/forget"
        case .agentSettings: return "/api/v1/me/agent/settings"
        case .birthDate: return "/api/v1/me/birth-date"
        case .callAvailability: return "/api/v1/me/call-availability"
        case .categories: return "/api/v1/me/categories"
        case .categoriesByCategoryId(let categoryId): return "/api/v1/me/categories/\(categoryId)"
        case .categoriesReorder: return "/api/v1/me/categories/reorder"
        case .consents: return "/api/v1/me/consents"
        case .consentsByPurpose(let purpose): return "/api/v1/me/consents/\(purpose)"
        case .contactExchange: return "/api/v1/me/contact-exchange"
        case .deleteAccount: return "/api/v1/me/delete-account"
        case .deleteAccountCancel: return "/api/v1/me/delete-account/cancel"
        case .deleteAccountConfirm: return "/api/v1/me/delete-account/confirm"
        case .deleteAccountDeleteNow: return "/api/v1/me/delete-account/delete-now"
        case .deviceActivity: return "/api/v1/me/device/activity"
        case .deviceActivitySettings: return "/api/v1/me/device/activity/settings"
        case .deviceAlive: return "/api/v1/me/device/alive"
        case .deviceBattery: return "/api/v1/me/device/battery"
        case .deviceBatterySettings: return "/api/v1/me/device/battery/settings"
        case .deviceCall: return "/api/v1/me/device/call"
        case .deviceCallSettings: return "/api/v1/me/device/call/settings"
        case .deviceMotion: return "/api/v1/me/device/motion"
        case .deviceMotionSettings: return "/api/v1/me/device/motion/settings"
        case .deviceReachabilitySettings: return "/api/v1/me/device/reachability/settings"
        case .deviceSettings: return "/api/v1/me/device/settings"
        case .deviceSleep: return "/api/v1/me/device/sleep"
        case .deviceSleepSettings: return "/api/v1/me/device/sleep/settings"
        case .deviceTimeZone: return "/api/v1/me/device/time-zone"
        case .deviceTimeZoneSettings: return "/api/v1/me/device/time-zone/settings"
        case .engagement: return "/api/v1/me/engagement"
        case .export: return "/api/v1/me/export"
        case .gameChestClaim: return "/api/v1/me/game/chest/claim"
        case .gameDuoByDuoIdAbandon(let duoId): return "/api/v1/me/game/duo/\(duoId)/abandon"
        case .gameDuoByDuoIdAccept(let duoId): return "/api/v1/me/game/duo/\(duoId)/accept"
        case .gameDuoInvite: return "/api/v1/me/game/duo/invite"
        case .gameFlameFreezes: return "/api/v1/me/game/flame/freezes"
        case .gameFlameGoal: return "/api/v1/me/game/flame/goal"
        case .gameFlamePause: return "/api/v1/me/game/flame/pause"
        case .gameFlameRelight: return "/api/v1/me/game/flame/relight"
        case .gameFramesAtmosphere: return "/api/v1/me/game/frames/atmosphere"
        case .gameGroupChallengesByConversationId(let conversationId): return "/api/v1/me/game/group-challenges/\(conversationId)"
        case .gameGroupChallengesByConversationIdChoose(let conversationId): return "/api/v1/me/game/group-challenges/\(conversationId)/choose"
        case .gameGuideSeen: return "/api/v1/me/game/guide/seen"
        case .gameLeagueConsent: return "/api/v1/me/game/league/consent"
        case .gameLeagueFriends: return "/api/v1/me/game/league/friends"
        case .gameLeaguePseudonym: return "/api/v1/me/game/league/pseudonym"
        case .gameLeagueWeek: return "/api/v1/me/game/league/week"
        case .gameLeagueWeeksByWeekKey(let weekKey): return "/api/v1/me/game/league/weeks/\(weekKey)"
        case .gameMissionsByMissionIdReroll(let missionId): return "/api/v1/me/game/missions/\(missionId)/reroll"
        case .gamePhotoMomentsInvitations: return "/api/v1/me/game/photo-moments/invitations"
        case .gamePhotoMomentsKept: return "/api/v1/me/game/photo-moments/kept"
        case .gamePhotoMomentsPresented: return "/api/v1/me/game/photo-moments/presented"
        case .gamePrestige: return "/api/v1/me/game/prestige"
        case .gamePrivacy: return "/api/v1/me/game/privacy"
        case .gameSeasonsByNumber(let number): return "/api/v1/me/game/seasons/\(number)"
        case .gameSeasonsCalendar: return "/api/v1/me/game/seasons/calendar"
        case .gameSeasonSeal: return "/api/v1/me/game/season/seal"
        case .gameSeasonStepsByStepClaim(let step): return "/api/v1/me/game/season/steps/\(step)/claim"
        case .gameShowcaseOrder: return "/api/v1/me/game/showcase/order"
        case .gameVisibility: return "/api/v1/me/game/visibility"
        case .healthFall: return "/api/v1/me/health/fall"
        case .healthFallOk: return "/api/v1/me/health/fall/ok"
        case .healthFallSettings: return "/api/v1/me/health/fall/settings"
        case .healthUnwell: return "/api/v1/me/health/unwell"
        case .healthUnwellSettings: return "/api/v1/me/health/unwell/settings"
        case .kernel: return "/api/v1/me/kernel"
        case .kernelAlertPosition: return "/api/v1/me/kernel/alert-position"
        case .kernelAttempts: return "/api/v1/me/kernel/attempts"
        case .kernelCodeFinish: return "/api/v1/me/kernel/code/finish"
        case .kernelCodeStart: return "/api/v1/me/kernel/code/start"
        case .kernelCodeTrial: return "/api/v1/me/kernel/code/trial"
        case .kernelDepositKeys: return "/api/v1/me/kernel/deposit-keys"
        case .kernelDeposits: return "/api/v1/me/kernel/deposits"
        case .kernelDepositsById(let id): return "/api/v1/me/kernel/deposits/\(id)"
        case .kernelDepositsByIdCommit(let id): return "/api/v1/me/kernel/deposits/\(id)/commit"
        case .kernelDepositsByIdPartsByN(let id, let n): return "/api/v1/me/kernel/deposits/\(id)/parts/\(n)"
        case .kernelDepositsConvert: return "/api/v1/me/kernel/deposits/convert"
        case .kernelDepositsDiscard: return "/api/v1/me/kernel/deposits/discard"
        case .kernelDepositSetting: return "/api/v1/me/kernel/deposit-setting"
        case .kernelDepositsUnconverted: return "/api/v1/me/kernel/deposits/unconverted"
        case .kernelDestroy: return "/api/v1/me/kernel/destroy"
        case .kernelDestroyConfirm: return "/api/v1/me/kernel/destroy/confirm"
        case .kernelFolders: return "/api/v1/me/kernel/folders"
        case .kernelFoldersRecovery: return "/api/v1/me/kernel/folders/recovery"
        case .kernelItems: return "/api/v1/me/kernel/items"
        case .kernelItemsById(let id): return "/api/v1/me/kernel/items/\(id)"
        case .kernelItemsByIdCommit(let id): return "/api/v1/me/kernel/items/\(id)/commit"
        case .kernelItemsByIdPartsByN(let id, let n): return "/api/v1/me/kernel/items/\(id)/parts/\(n)"
        case .kernelItemsMove: return "/api/v1/me/kernel/items/move"
        case .kernelLock: return "/api/v1/me/kernel/lock"
        case .kernelSetupFinish: return "/api/v1/me/kernel/setup/finish"
        case .kernelSetupStart: return "/api/v1/me/kernel/setup/start"
        case .kernelSetupTrial: return "/api/v1/me/kernel/setup/trial"
        case .kernelUnlockAbort: return "/api/v1/me/kernel/unlock/abort"
        case .kernelUnlockFinish: return "/api/v1/me/kernel/unlock/finish"
        case .kernelUnlockStart: return "/api/v1/me/kernel/unlock/start"
        case .liveActivityTokens: return "/api/v1/me/live-activity-tokens"
        case .locationBlood: return "/api/v1/me/location/blood"
        case .locationBloodSettings: return "/api/v1/me/location/blood-settings"
        case .locationConsultations: return "/api/v1/me/location/consultations"
        case .locationGhost: return "/api/v1/me/location/ghost"
        case .locationHistory: return "/api/v1/me/location/history"
        case .mediaLibrary: return "/api/v1/me/media-library"
        case .meeshMint: return "/api/v1/me/meesh/mint"
        case .onboarding: return "/api/v1/me/onboarding"
        case .permissions: return "/api/v1/me/permissions"
        case .preferences: return "/api/v1/me/preferences"
        case .preferencesApplication: return "/api/v1/me/preferences/application"
        case .preferencesAudio: return "/api/v1/me/preferences/audio"
        case .preferencesCategories: return "/api/v1/me/preferences/categories"
        case .preferencesCategoriesByCategoryId(let categoryId): return "/api/v1/me/preferences/categories/\(categoryId)"
        case .preferencesCategoriesReorder: return "/api/v1/me/preferences/categories/reorder"
        case .preferencesDocument: return "/api/v1/me/preferences/document"
        case .preferencesEncryption: return "/api/v1/me/preferences/encryption"
        case .preferencesMessage: return "/api/v1/me/preferences/message"
        case .preferencesNotification: return "/api/v1/me/preferences/notification"
        case .preferencesPrivacy: return "/api/v1/me/preferences/privacy"
        case .preferencesVideo: return "/api/v1/me/preferences/video"
        case .profileDecor: return "/api/v1/me/profile-decor"
        case .root: return "/api/v1/me"
        case .securityEvents: return "/api/v1/me/security-events"
        case .sos: return "/api/v1/me/sos"
        case .sosEnd: return "/api/v1/me/sos/end"
        case .sosPosition: return "/api/v1/me/sos/position"
        case .sosSettings: return "/api/v1/me/sos/settings"
        case .starredMessages: return "/api/v1/me/starred-messages"
        case .starredMessagesByMessageId(let messageId): return "/api/v1/me/starred-messages/\(messageId)"
        case .stickers: return "/api/v1/me/stickers"
        case .stickersByStickerId(let stickerId): return "/api/v1/me/stickers/\(stickerId)"
        case .stickersByStickerIdUse(let stickerId): return "/api/v1/me/stickers/\(stickerId)/use"
        case .terms: return "/api/v1/me/terms"
        case .wellnessOk: return "/api/v1/me/wellness/ok"
        case .wellnessSettings: return "/api/v1/me/wellness/settings"
        }
    }
}
