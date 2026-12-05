import SwiftUI
import MeeshySDK

// MARK: - « Faire connaissance » (#19456, planche `Autre-Inconnu`)
//
// Sur la Vitrine d'un inconnu, à la place de « Avec … », après les publications. On lui écrit SUR PLACE dans la zone
// d'écriture de l'app (part `.compose`, #21940) — la barre de composition de toute l'app, sans formulaire à part : le
// premier message arrive dans ses demandes. Puis « L'appeler », « Demander à être amis » tant qu'aucune demande n'est
// en cours, et la note K46 « Si vous partagez une communauté ».

struct ProfileAcquaintanceSection: View {
    let name: String
    let tint: Color
    let offersCall: Bool
    let offersFriendRequest: Bool
    let compose: ProfileActionsPartSlot
    let onCall: () -> Void
    let onAskFriend: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshySectionHeader(title: ProfileAcquaintanceCopy.title)
            compose
            if offersCall || offersFriendRequest {
                MeeshyGroupCard(surface: .accent, layout: .content, tint: tint) {
                    VStack(alignment: .leading, spacing: 0) {
                        if offersCall {
                            MeeshyToggleRow(ProfileAcquaintanceCopy.callTitle, systemImage: "phone",
                                            subtitle: ProfileAcquaintanceCopy.callSubtitle(name), accessory: .chevron,
                                            tint: tint, action: onCall)
                                .accessibilityIdentifier("profile.acquaint.call")
                        }
                        if offersFriendRequest {
                            MeeshyToggleRow(ProfileAcquaintanceCopy.askFriend, systemImage: "person.badge.plus",
                                            accessory: .chevron, showsDivider: offersCall, tint: tint,
                                            action: onAskFriend)
                                .accessibilityIdentifier("profile.acquaint.friend")
                        }
                    }
                }
            }
            communityNote
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profile.vitrine.acquaint")
    }

    private var communityNote: some View {
        MeeshyGroupCard(overline: ProfileAcquaintanceCopy.communityOverline, surface: .raised, layout: .content) {
            MeeshyNote(ProfileAcquaintanceCopy.storyName(name), lead: .systemImage("eye"))
        }
        .accessibilityIdentifier("profile.acquaint.community")
    }
}

extension ProfileAcquaintanceSection {

    /// L'app a jugé que écrire part en demande, et la fiche le confirme (ni lien servi, ni connexion acceptée).
    static func replacesWithThem(_ sheet: UserProfileSheet) -> Bool {
        sheet.showsRelationBlocks && sheet.writesARequest && sheet.acquaintance.writesARequest
    }

    /// La section d'une fiche : rien tant que l'app n'a pas jugé que écrire part en demande.
    @ViewBuilder
    static func of(_ sheet: UserProfileSheet) -> some View {
        if replacesWithThem(sheet) {
            ProfileAcquaintanceSection(
                name: ProfileVitrineCopy.firstName(sheet.displayUser.resolvedDisplayName),
                tint: sheet.accentTint,
                offersCall: sheet.offersCall,
                offersFriendRequest: sheet.requestStage.offersRequest,
                compose: ProfileActionsPartSlot.of(sheet, .compose),
                onCall: { sheet.requestCall(isVideo: false) },
                onAskFriend: { Task { await sheet.sendConnectionRequest() } }
            )
        }
    }
}

/// Les mots de « Faire connaissance » : une seule source, isolée au MainActor comme `Bundle.module` dans MeeshyUI.
enum ProfileAcquaintanceCopy {
    static var title: String {
        String(localized: "profile.acquaint.title", defaultValue: "Faire connaissance", bundle: .module)
    }

    static var callTitle: String {
        String(localized: "profile.acquaint.call.title", defaultValue: "L'appeler", bundle: .module)
    }

    static func callSubtitle(_ name: String) -> String {
        String(format: String(localized: "profile.acquaint.call.subtitle",
                              defaultValue: "Ça sonnera chez %@, qui peut ne pas répondre", bundle: .module), name)
    }

    static var askFriend: String {
        String(localized: "profile.acquaint.friend", defaultValue: "Demander à être amis", bundle: .module)
    }

    static var communityOverline: String {
        String(localized: "profile.acquaint.community.overline", defaultValue: "Si vous partagez une communauté",
               bundle: .module)
    }

    static func storyName(_ name: String) -> String {
        String(format: String(localized: "profile.acquaint.community.storyName",
                              defaultValue: "%@ voit ton nom quand tu regardes ses stories", bundle: .module), name)
    }
}
