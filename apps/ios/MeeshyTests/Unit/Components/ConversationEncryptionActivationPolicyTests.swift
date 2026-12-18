import XCTest
import MeeshySDK
@testable import Meeshy

/// **Le chiffrement ne s'active que par un rôle de plateforme ANALYST ou
/// au-dessus tant que l'E2EE n'est pas opérationnel (#12517, #12588).**
///
/// Miroir de `mayActivateConversationEncryption`
/// (`services/gateway/src/utils/encryption-activation-policy.ts`), qui fait
/// foi par son 403 : l'interface ne fait que ne pas PROPOSER ce que la
/// passerelle refuserait. Les autres membres voient l'état, jamais le bouton.
@MainActor
final class ConversationEncryptionActivationPolicyTests: XCTestCase {

    func test_mayActivate_platformAdministrators_granted() {
        for role in ["ADMIN", "BIGBOSS", "admin", "BigBoss"] {
            XCTAssertTrue(ConversationEncryptionActivationPolicy.mayActivate(platformRole: role), role)
        }
    }

    func test_mayActivate_platformStaffRolesAnyCase_granted() {
        for role in ["MODERATOR", "moderator", "Moderator", "AUDIT", "audit", "Audit", "ANALYST", "analyst", "Analyst"] {
            XCTAssertTrue(ConversationEncryptionActivationPolicy.mayActivate(platformRole: role), role)
        }
    }

    func test_mayActivate_analystAuditModeratorOfferActivationInRowAndSheet() {
        for role in ["ANALYST", "audit", "MODERATOR"] {
            let mayActivate = ConversationEncryptionActivationPolicy.mayActivate(platformRole: role)
            XCTAssertEqual(
                ConversationSecurityRowContent.resolve(isDirect: true, mayToggle: mayActivate),
                .directEntry(offersToggle: true), role
            )
            XCTAssertEqual(
                ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: false, isEndToEnd: false, mayToggle: mayActivate),
                .activation, role
            )
        }
    }

    /// #12880 — l'utilisateur ordinaire VOIT l'état et son explication ; seul
    /// le bouton de bascule lui reste caché.
    func test_mayActivate_userSeesTheRowWithoutTheToggle() {
        for role in ["USER", "user"] {
            let mayActivate = ConversationEncryptionActivationPolicy.mayActivate(platformRole: role)
            XCTAssertEqual(
                ConversationSecurityRowContent.resolve(isDirect: true, mayToggle: mayActivate),
                .directEntry(offersToggle: false), role
            )
            XCTAssertEqual(
                ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: false, isEndToEnd: false, mayToggle: mayActivate),
                .inactiveReadOnly, role
            )
        }
    }

    func test_mayActivate_anyLowerOrUnknownRole_refused() {
        for role in ["USER", "user", "AGENT", "", "OWNER", "MEMBER", "ANALYSTS"] {
            XCTAssertFalse(ConversationEncryptionActivationPolicy.mayActivate(platformRole: role), role)
        }
        XCTAssertFalse(ConversationEncryptionActivationPolicy.mayActivate(platformRole: nil))
    }

    func test_securityRow_directUnencrypted_offersActivationOnlyWhenAllowed() {
        XCTAssertEqual(
            ConversationSecurityRowContent.resolve(isDirect: true, mayToggle: true),
            .directEntry(offersToggle: true)
        )
        XCTAssertEqual(
            ConversationSecurityRowContent.resolve(isDirect: true, mayToggle: false),
            .directEntry(offersToggle: false)
        )
    }

    /// #12880 — un groupe explique aussi son chiffrement, sans proposer de
    /// bascule (#12844).
    func test_securityRow_group_explainsWithoutToggle() {
        XCTAssertEqual(ConversationSecurityRowContent.resolve(isDirect: false, mayToggle: true), .groupEntry)
        XCTAssertEqual(ConversationSecurityRowContent.resolve(isDirect: false, mayToggle: false), .groupEntry)
    }

    /// #12520 — le numéro de sécurité se compare dans un tête-à-tête chiffré de
    /// bout en bout dont le contact est connu, quel que soit le rôle ; jamais
    /// dans un groupe, ni sous un chiffrement que le serveur lit.
    func test_safetyNumberEntry_onlyInAnEndToEndDirectWithAKnownPeer() {
        let peer = ConversationEncryptionPeer(userId: "bob", name: "Bob")

        XCTAssertEqual(ConversationSafetyNumberEntry.peer(isDirect: true, regime: .endToEnd, peer: peer), peer)
        XCTAssertNil(ConversationSafetyNumberEntry.peer(isDirect: false, regime: .endToEnd, peer: peer))
        XCTAssertNil(ConversationSafetyNumberEntry.peer(isDirect: true, regime: .endToEnd, peer: nil))
        XCTAssertNil(ConversationSafetyNumberEntry.peer(isDirect: true, regime: .endToEnd, peer: ConversationEncryptionPeer(userId: "", name: "Bob")))
        for regime in [ConversationEncryptionRegime.none, .server, .hybrid] {
            XCTAssertNil(ConversationSafetyNumberEntry.peer(isDirect: true, regime: regime, peer: peer))
        }
    }

    func test_detailSheet_unencrypted_rendersActivationOnlyWhenAllowed() {
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: false, isEndToEnd: false, mayToggle: true),
            .activation
        )
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: false, isEndToEnd: false, mayToggle: false),
            .inactiveReadOnly
        )
    }

    /// Directive porteur du 2026-11-01 — le chiffrement au repos ne se désactive
    /// plus : une conversation `server` / `hybrid` propose de CHANGER de mode au
    /// rôle autorisé ; le bout en bout ne propose rien (#12949).
    func test_detailSheet_offersModeSwitch_onlyForAtRestEncryption_toTheAllowedRole() {
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: true, isEndToEnd: true, mayToggle: true),
            .active(offersModeSwitch: false)
        )
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: true, isEndToEnd: false, mayToggle: true),
            .active(offersModeSwitch: true)
        )
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: false, isEncrypted: true, isEndToEnd: false, mayToggle: false),
            .active(offersModeSwitch: false)
        )
        XCTAssertEqual(
            ConversationEncryptionDetailContent.resolve(isLoading: true, isEncrypted: false, isEndToEnd: false, mayToggle: true),
            .loading
        )
    }

    func test_modeSwitch_fromServer_offersHybridAndEndToEnd() {
        XCTAssertEqual(ConversationEncryptionModeSwitch.targets(from: .server), [.hybrid, .e2ee])
    }

    func test_modeSwitch_fromHybrid_offersServerAndEndToEnd() {
        XCTAssertEqual(ConversationEncryptionModeSwitch.targets(from: .hybrid), [.server, .e2ee])
    }

    func test_modeSwitch_fromEndToEnd_offersNothing() {
        XCTAssertTrue(ConversationEncryptionModeSwitch.targets(from: .e2ee).isEmpty, "le bout en bout ne se quitte jamais (#12949)")
    }

    func test_modeSwitch_onlyEndToEnd_requiresConfirmation() {
        XCTAssertTrue(ConversationEncryptionModeSwitch.requiresConfirmation(.e2ee))
        XCTAssertFalse(ConversationEncryptionModeSwitch.requiresConfirmation(.server))
        XCTAssertFalse(ConversationEncryptionModeSwitch.requiresConfirmation(.hybrid))
    }

    /// Une seule règle choisit le bout en bout à la création ET l'active : le SDK.
    func test_mayActivate_readsTheCreationRule() {
        for role in ["USER", "ANALYST", "analyst", "ADMIN", "AGENT", "", "nonsense"] {
            XCTAssertEqual(
                ConversationEncryptionActivationPolicy.mayActivate(platformRole: role),
                ConversationCreationEncryption.mayChooseEndToEnd(platformRole: role), role
            )
        }
    }

    /// La fiche ne porte plus aucune désactivation du chiffrement au repos.
    func test_detailSheet_noLongerCallsDisable() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/ConversationEncryptionDetailSheet.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertFalse(source.contains("service.disable("), "409 ENCRYPTION_AT_REST_PERMANENT : la fiche ne désactive plus")
        XCTAssertFalse(source.contains("encryption-deactivate"))
    }

    /// La passerelle sert `canToggleEncryption` (#12522, spec § 5.3) : il fait
    /// foi ; une passerelle plus ancienne ne le sert pas, la politique de rôle
    /// prend alors le relais.
    func test_mayToggle_readsTheServedRight_elseFallsBackToTheRole() {
        XCTAssertTrue(ConversationEncryptionActivationPolicy.mayToggle(served: true, platformRole: "USER"))
        XCTAssertFalse(ConversationEncryptionActivationPolicy.mayToggle(served: false, platformRole: "ADMIN"))
        XCTAssertTrue(ConversationEncryptionActivationPolicy.mayToggle(served: nil, platformRole: "ANALYST"))
        XCTAssertFalse(ConversationEncryptionActivationPolicy.mayToggle(served: nil, platformRole: "USER"))
    }

    /// L'activation vue depuis le fil ouvert se DIT (#12522).
    func test_switchAnnouncement_saysTheActivation() {
        let enabled = ConversationEncryptionChangedEvent(
            conversationId: "c1", isEncrypted: true, mode: "e2ee", epoch: 3, changedByUserId: "u1", changedAt: "2026-10-25T10:00:00.000Z"
        )

        XCTAssertFalse(EncryptionSwitchAnnouncement.text(for: enabled)?.isEmpty ?? true)
    }

    /// #12949 — une désactivation annoncée par le socket ne s'annonce pas : le
    /// fil vu chiffré le reste, rien ne « revient ».
    func test_irreversible_aServedDeactivation_isNotAnnounced_andTheConversationKeepsItsRegime() {
        let disabled = ConversationEncryptionChangedEvent(
            conversationId: "c", isEncrypted: false, mode: nil, epoch: 2, changedByUserId: "u", changedAt: "2026-10-25T10:00:00.000Z"
        )
        var conversation = MeeshyConversation(id: "c", identifier: "c", encryptionMode: "e2ee")
        conversation.encryptionEnabledAt = Date(timeIntervalSince1970: 10)

        XCTAssertNil(EncryptionSwitchAnnouncement.text(for: disabled) as String?)
        XCTAssertNil(conversation.adoptingEncryption(disabled))
    }

    /// #12949, audit #12950 — une conversation vue chiffrée que le serveur sert
    /// sans bout en bout : la fiche dit l'écart, et ne propose que de rétablir.
    func test_servedGap_isShown_andOnlyRestoringIsOffered() {
        XCTAssertNil(ConversationEncryptionServedGap.resolve(remembersEndToEnd: false, servedEndToEnd: false, mayRestore: true))
        XCTAssertNil(ConversationEncryptionServedGap.resolve(remembersEndToEnd: true, servedEndToEnd: true, mayRestore: true))
        XCTAssertNil(ConversationEncryptionServedGap.resolve(remembersEndToEnd: true, servedEndToEnd: nil, mayRestore: true))
        XCTAssertEqual(ConversationEncryptionServedGap.resolve(remembersEndToEnd: true, servedEndToEnd: false, mayRestore: false), .shown)
        XCTAssertEqual(ConversationEncryptionServedGap.resolve(remembersEndToEnd: true, servedEndToEnd: false, mayRestore: true), .restorable)
    }

    /// #12966 — ouvrir le tête-à-tête lisible ne ramène jamais dans un fil
    /// chiffré de bout en bout, ni dans celui d'où l'on part.
    func test_readableDirect_neverLeadsBackToAnEndToEndThread() {
        XCTAssertEqual(ReadableDirectOpening.destination(opened: "c-readable", from: "c-e2ee", openedIsEndToEnd: false), "c-readable")
        XCTAssertNil(ReadableDirectOpening.destination(opened: "c-e2ee", from: "c-e2ee", openedIsEndToEnd: false),
                     "une passerelle antérieure rend le tête-à-tête d'où l'on part")
        XCTAssertNil(ReadableDirectOpening.destination(opened: "c-other", from: "c-e2ee", openedIsEndToEnd: true))
        XCTAssertTrue(ReadableDirectOpening.returnsTheServedGap(opened: "c-e2ee", from: "c-e2ee"))
        XCTAssertFalse(ReadableDirectOpening.returnsTheServedGap(opened: "c-other", from: "c-e2ee"))
        XCTAssertNil(ReadableDirectOpening.destination(opened: "", from: "c-e2ee", openedIsEndToEnd: false))
    }
}
