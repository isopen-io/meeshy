import Foundation
import Testing
@testable import MeeshySDK

/// #22601 — une passerelle qui ne sert pas encore une route (la production du
/// 2026-12-02 face à `/me/media-library` et `/me/kernel/*`) se reconnaît à sa
/// réponse 404 de ROUTE, mémorisée pour CE serveur seulement.
struct GatewayCapabilityMemoryTests {

    private static let prod = "https://gate.meeshy.me"
    private static let staging = "https://gate.staging.meeshy.me"

    private static func routeNotFound(_ path: String = "/api/v1/me/media-library") -> Data {
        Data(#"{"message":"Route GET:\#(path) not found","error":"Not Found","statusCode":404}"#.utf8)
    }

    private static let businessNotFound = Data(#"{"success":false,"error":"Élément introuvable","code":"NOT_FOUND"}"#.utf8)

    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
    }

    private static func memory(clock: Clock = Clock(), defaults: UserDefaults = freshDefaults()) -> GatewayCapabilityMemory {
        GatewayCapabilityMemory(defaults: defaults, now: { clock.now })
    }

    private static func freshDefaults() -> UserDefaults {
        let suite = "GatewayCapabilityMemoryTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    @Test func capability_isReadFromTheRoutePath() {
        #expect(GatewayCapability.of(path: "/api/v1/me/media-library") == .mediaLibrary)
        #expect(GatewayCapability.of(path: "/api/v1/me/kernel") == .kernel)
        #expect(GatewayCapability.of(path: "/api/v1/me/kernel/items/abc/parts/0") == .kernel)
        #expect(GatewayCapability.of(path: "/api/v1/me/kernelish") == nil)
        #expect(GatewayCapability.of(path: "/api/v1/me/categories") == nil)
    }

    @Test func routeAbsence_isTheFastifyRouteNotFound_notABusiness404() {
        #expect(GatewayRouteAbsence.isRouteAbsent(status: 404, body: Self.routeNotFound()))
        #expect(!GatewayRouteAbsence.isRouteAbsent(status: 404, body: Self.businessNotFound))
        #expect(!GatewayRouteAbsence.isRouteAbsent(status: 404, body: Data()))
        #expect(!GatewayRouteAbsence.isRouteAbsent(status: 500, body: Self.routeNotFound()))
    }

    @Test func unobservedServer_isUnknown() {
        #expect(Self.memory().verdict(.mediaLibrary, origin: Self.prod) == .unknown)
    }

    @Test func routeNotFound_marksTheCapabilityAbsent_forThatServerOnly() {
        let memory = Self.memory()
        memory.observe(.mediaLibrary, origin: Self.prod, status: 404, body: Self.routeNotFound())
        #expect(memory.verdict(.mediaLibrary, origin: Self.prod) == .absent)
        #expect(memory.verdict(.mediaLibrary, origin: Self.staging) == .unknown)
        #expect(memory.verdict(.kernel, origin: Self.prod) == .unknown)
    }

    @Test func routeAbsence_isReadFromTheRaisedError_notFromABusinessSentence() {
        func raised(_ status: Int, _ message: String) -> Bool {
            GatewayRouteAbsence.isRouteAbsent(MeeshyError.server(statusCode: status, message: message))
        }
        #expect(raised(404, "Route POST:/api/v1/conversations/c1/receipts not found"))
        #expect(!raised(404, "Route not found"))
        #expect(!raised(404, "Conversation non trouvée"))
        #expect(!raised(500, "Route POST:/api/v1/conversations/c1/receipts not found"))
        #expect(!GatewayRouteAbsence.isRouteAbsent(MeeshyError.network(.timeout)))
    }

    @Test func aLearnedAbsence_isKept_forThatServerOnly() {
        let memory = Self.memory()
        memory.learnAbsence(of: .receipts, origin: Self.prod)
        #expect(!memory.isOffered(.receipts, origin: Self.prod))
        #expect(memory.isOffered(.receipts, origin: Self.staging))
    }

    @Test func aBusiness404_orAServerError_teachesNothing() {
        let memory = Self.memory()
        memory.observe(.kernel, origin: Self.prod, status: 404, body: Self.businessNotFound)
        memory.observe(.kernel, origin: Self.prod, status: 503, body: Data())
        memory.observe(.kernel, origin: Self.prod, status: 0, body: Data())
        #expect(memory.verdict(.kernel, origin: Self.prod) == .unknown)
    }

    @Test func anAnsweredRoute_marksTheCapabilityServed_andClearsAnAbsence() {
        let memory = Self.memory()
        memory.observe(.kernel, origin: Self.staging, status: 404, body: Self.routeNotFound("/api/v1/me/kernel"))
        memory.observe(.kernel, origin: Self.staging, status: 200, body: Data())
        #expect(memory.verdict(.kernel, origin: Self.staging) == .served)
    }

    @Test func anAuthRefusal_provesTheRouteIsMounted() {
        let memory = Self.memory()
        memory.observe(.kernel, origin: Self.staging, status: 401, body: Data(#"{"error":"Authentication required","code":"AUTH_REQUIRED"}"#.utf8))
        #expect(memory.verdict(.kernel, origin: Self.staging) == .served)
    }

    @Test func anAbsence_expires_soADeployedRouteIsSeenAgain() {
        let clock = Clock()
        let memory = Self.memory(clock: clock)
        memory.observe(.mediaLibrary, origin: Self.prod, status: 404, body: Self.routeNotFound())
        clock.now = clock.now.addingTimeInterval(GatewayCapabilityMemory.absenceLifetime - 1)
        #expect(memory.verdict(.mediaLibrary, origin: Self.prod) == .absent)
        clock.now = clock.now.addingTimeInterval(2)
        #expect(memory.verdict(.mediaLibrary, origin: Self.prod) == .unknown)
    }

    @Test func theMemory_survivesARelaunch() {
        let defaults = Self.freshDefaults()
        let clock = Clock()
        Self.memory(clock: clock, defaults: defaults)
            .observe(.kernel, origin: Self.prod, status: 404, body: Self.routeNotFound("/api/v1/me/kernel"))
        #expect(Self.memory(clock: clock, defaults: defaults).verdict(.kernel, origin: Self.prod) == .absent)
    }

    @Test func offered_hidesOnlyAKnownAbsence() {
        let memory = Self.memory()
        #expect(memory.isOffered(.mediaLibrary, origin: Self.prod))
        memory.observe(.mediaLibrary, origin: Self.prod, status: 404, body: Self.routeNotFound())
        #expect(!memory.isOffered(.mediaLibrary, origin: Self.prod))
    }

    @Test func origin_isTheServerOfTheApiBase() {
        #expect(GatewayCapabilityMemory.origin(ofAPIBaseURL: "https://gate.meeshy.me/api/v1") == Self.prod)
        #expect(GatewayCapabilityMemory.origin(ofAPIBaseURL: "http://localhost:3000/api/v1") == "http://localhost:3000")
    }
}
