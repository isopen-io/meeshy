import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **L'émetteur d'un point (#24660)** : `pointPadding` des vecteurs, rejoué en entier — la quantification (égalités
/// loin de zéro, `-0` écrit `0`, sentinelles et mesures non physiques retirées seules, cap ramené dans [0, 360)), le
/// remplissage à 512 octets à l'octet près, et l'ENTRÉE UNIQUE qui saute un point plutôt que d'arrêter le partage.
@Suite("Vecteurs de l'émetteur de la position en direct chiffrée")
struct E2EELiveLocationEmitterVectorTests {
    private typealias Vectors = E2EELiveLocationVectorTests

    private func padding() throws -> [String: Any] {
        try #require(try Vectors.file()["pointPadding"] as? [String: Any])
    }

    private func quantization() throws -> [String: Any] {
        try #require(try padding()["quantization"] as? [String: Any])
    }

    private func minimal() throws -> E2EELiveLocationPoint {
        let cases = try Vectors.entries(try padding()["cases"], "cases")
        return try Vectors.point(cases.first { $0["name"] as? String == "point-minimal" }?["object"])
    }

    private func withMeasures(
        _ point: E2EELiveLocationPoint, latitude: Double? = nil, longitude: Double? = nil,
        accuracy: Double? = nil, altitude: Double? = nil, speed: Double? = nil, heading: Double? = nil
    ) -> E2EELiveLocationPoint {
        E2EELiveLocationPoint(
            header: point.header, shareId: point.shareId, seq: point.seq, window: point.window,
            latitude: latitude ?? point.latitude, longitude: longitude ?? point.longitude,
            accuracy: accuracy, altitude: altitude, speed: speed, heading: heading, device: point.device
        )
    }

    @Test func theTierAndTheQuantizationAreThoseOfTheFile() throws {
        let rules = try quantization()
        #expect(try padding()["paddedBytes"] as? Int == E2EELiveLocationContract.paddedPointBytes)
        #expect(rules["coordinateDecimals"] as? Int == E2EELiveLocationEmitter.coordinateDecimals)
        #expect(rules["measureDecimals"] as? Int == E2EELiveLocationEmitter.measureDecimals)
        #expect(rules["measureMagnitudeMax"] as? Double == E2EELiveLocationEmitter.measureMagnitudeMax)
        #expect(rules["rounding"] as? String == "half-away-from-zero")
    }

    // MARK: - La quantification

    @Test func eachQuantizationCase_givesItsOutput_writtenIdentically() throws {
        for vector in try Vectors.entries(try quantization()["cases"], "quantization.cases") {
            let name = vector["name"] as? String ?? "?"
            let quantized = try E2EELiveLocationEmitter.quantized(Vectors.point(vector["input"]))
            let expected = try Vectors.point(vector["output"])
            #expect(quantized == expected, "\(name) — \(quantized)")
            #expect(try E2EELiveLocationSignal.point(quantized).encoded() == E2EELiveLocationSignal.point(expected).encoded(), "\(name)")
        }
    }

    @Test func eachQuantizationCase_isIdempotent() throws {
        for vector in try Vectors.entries(try quantization()["cases"], "quantization.cases") {
            let once = try E2EELiveLocationEmitter.quantized(Vectors.point(vector["input"]))
            #expect(try E2EELiveLocationEmitter.quantized(once) == once, "\(vector["name"] ?? "?")")
        }
    }

    @Test func aRoundingToZero_isNeverNegativeZero() throws {
        let vector = try Vectors.entries(try quantization()["cases"], "quantization.cases")
            .first { $0["name"] as? String == "negative-zero-is-zero" }
        let quantized = try E2EELiveLocationEmitter.quantized(Vectors.point(vector?["input"]))
        #expect(quantized.latitude == 0 && quantized.latitude.sign == .plus)
        #expect(quantized.altitude == 0 && quantized.altitude?.sign == .plus)
    }

    /// JSON ne sait pas écrire NaN ni l'infini : chaque banc le rejoue dans sa langue. `CLLocation` rend `-1` pour une
    /// vitesse, un cap ou une précision invalides.
    @Test(arguments: [Double.nan, Double.infinity, -Double.infinity, -1])
    func aSentinelMeasure_fallsAlone_andThePositionStays(value: Double) throws {
        let minimal = try minimal()
        let altitude: Double? = value == -1 ? nil : value
        let sentinel = withMeasures(minimal, accuracy: value, altitude: altitude, speed: value, heading: value)
        #expect(try E2EELiveLocationEmitter.quantized(sentinel) == minimal)
    }

    @Test func aPositionOutsideTheContract_isNeverPublished() throws {
        let minimal = try minimal()
        for point in [withMeasures(minimal, latitude: 91), withMeasures(minimal, longitude: 181), withMeasures(minimal, latitude: Double.nan)] {
            #expect(throws: E2EELiveLocationError.outsideContract) { try E2EELiveLocationEmitter.quantized(point) }
            #expect(E2EELiveLocationEmitter.prepared(point) == nil)
        }
    }

    // MARK: - Le remplissage

    @Test func eachPaddingCase_isExactlyTheTier_theCanonicalJsonThenSpaces() throws {
        for vector in try Vectors.entries(try padding()["cases"], "cases") {
            let name = vector["name"] as? String ?? "?"
            let point = try Vectors.point(vector["object"])
            let padded = try E2EELiveLocationEmitter.padded(point)
            #expect(padded == (try Vectors.bytes((vector["padded"] as? [String: Any])?["base64"])), "\(name)")
            #expect(try E2EELiveLocationSignal.point(point).encoded().count == vector["canonicalLength"] as? Int, "\(name)")
        }
    }

    @Test func theLongestQuantizedPoint_fitsTheTier_andIsAlreadyQuantized() throws {
        let longest = try Vectors.entries(try padding()["cases"], "cases").first { $0["name"] as? String == "point-longest" }
        let point = try Vectors.point(longest?["object"])
        #expect(try E2EELiveLocationEmitter.quantized(point) == point)
        #expect(try E2EELiveLocationSignal.point(point).encoded().count <= E2EELiveLocationContract.paddedPointBytes)
    }

    @Test func eachRefusal_overflowsTheTier_untilItIsQuantized() throws {
        for vector in try Vectors.entries(try padding()["refusals"], "refusals") {
            let name = vector["name"] as? String ?? "?"
            let point = try Vectors.point(vector["object"])
            let length = try #require(vector["canonicalLength"] as? Int)
            #expect(length > E2EELiveLocationContract.paddedPointBytes)
            #expect(throws: E2EELiveLocationError.overTheTier(bytes: length), "\(name)") { try E2EELiveLocationEmitter.padded(point) }
            #expect(try E2EELiveLocationEmitter.padded(E2EELiveLocationEmitter.quantized(point)).count == E2EELiveLocationContract.paddedPointBytes)
        }
    }

    // MARK: - L'entrée unique

    @Test func eachPreparedCase_isTheSealedPlaintext_orASkippedPoint() throws {
        for vector in try Vectors.entries(try padding()["prepared"], "prepared") {
            let name = vector["name"] as? String ?? "?"
            let prepared = E2EELiveLocationEmitter.prepared(try Vectors.point(vector["object"]))
            let expected = (vector["padded"] as? [String: Any]).map { try? Vectors.bytes($0["base64"]) } ?? nil
            #expect(prepared == expected, "\(name)")
        }
    }
}
