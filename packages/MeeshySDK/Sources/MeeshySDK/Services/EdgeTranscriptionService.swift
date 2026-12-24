import Foundation
import Speech
import AVFoundation
import Combine

/// Wraps `SFSpeechRecognizer` to provide on-device speech-to-text for short
/// audio recordings.
///
/// All work is pinned to `@MainActor` because:
///   - `SFSpeechRecognizer.init(locale:)` must run on the main thread per
///     Apple's documentation.
///   - Tracking the in-flight `SFSpeechRecognitionTask` requires a stable
///     isolation domain so callers can `cancel()` reliably.
///   - `@Published` state mutations (`isTranscribing`, `authorizationStatus`)
///     stay free of cross-actor warnings.
@MainActor
public final class EdgeTranscriptionService: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    public static let shared = EdgeTranscriptionService()

    @Published public private(set) var authorizationStatus: SFSpeechRecognizerAuthorizationStatus = .notDetermined
    @Published public private(set) var isTranscribing = false

    /// The recognition task currently in flight. Retained so ARC does not
    /// release `SFSpeechRecognitionTask` mid-recognition (which crashes
    /// inside the Speech framework).
    private var currentTask: SFSpeechRecognitionTask?

    private init() {
        authorizationStatus = SFSpeechRecognizer.authorizationStatus()
    }

    // MARK: - Authorization

    /// Passe par `DevicePermissions` — source unique des demandes TCC, dont
    /// le callback est confiné `nonisolated`. Le closure nu qui vivait ici
    /// portait la forme exacte d'un crash device confirmé (`tccd` rappelle
    /// hors main actor, l'assertion d'isolation trappe AU SITE D'APPEL) ;
    /// `CallTranscriptionService` l'avait corrigé de son côté, pas celui-ci.
    public func requestAuthorization() async -> Bool {
        let granted = await DevicePermissions.requestSpeechRecognition().isUsable
        authorizationStatus = SFSpeechRecognizer.authorizationStatus()
        return granted
    }

    public var isAuthorized: Bool {
        authorizationStatus == .authorized
    }

    // MARK: - Transcribe Audio File

    /// Transcribes an audio / video file on-device.
    ///
    /// Hardened against the historical "transcription crash": the work is
    /// bounded by `timeout`, every code path resumes the continuation exactly
    /// once, and cancellation (timeout, dismissal) reliably tears the
    /// `SFSpeechRecognitionTask` down — so a hung or corrupt file can never
    /// leak a continuation or wedge the UI.
    public func transcribe(audioURL: URL,
                           locale: Locale = Locale(identifier: "fr-FR"),
                           timeout: TimeInterval = 45) async throws -> OnDeviceTranscription {
        try await transcribe(audioURL: audioURL, locale: locale, timeout: timeout, onDeviceOnly: false)
    }

    /// La même reconnaissance, IMPOSÉE sur l'appareil : si la langue ne s'y
    /// reconnaît pas, elle échoue au lieu de confier le son au service d'Apple.
    public func transcribeOnDeviceOnly(audioURL: URL, locale: Locale,
                                       timeout: TimeInterval = 45) async throws -> OnDeviceTranscription {
        try await transcribe(audioURL: audioURL, locale: locale, timeout: timeout, onDeviceOnly: true)
    }

    private func transcribe(audioURL: URL, locale: Locale, timeout: TimeInterval,
                            onDeviceOnly: Bool) async throws -> OnDeviceTranscription {
        if !isAuthorized {
            let granted = await requestAuthorization()
            if !granted { throw EdgeTranscriptionError.notAuthorized }
        }

        guard FileManager.default.fileExists(atPath: audioURL.path) else {
            throw EdgeTranscriptionError.fileMissing
        }

        let resolvedLocale = Self.normalizedLocale(for: locale)
        guard let candidate = SFSpeechRecognizer(locale: resolvedLocale),
              !onDeviceOnly || candidate.supportsOnDeviceRecognition else {
            throw EdgeTranscriptionError.unsupportedLocale(locale.identifier)
        }

        isTranscribing = true
        defer {
            currentTask = nil
            isTranscribing = false
        }

        let identifier = resolvedLocale.identifier
        do {
            return try await withThrowingTaskGroup(of: OnDeviceTranscription.self) { group in
                group.addTask {
                    try await self.runRecognition(audioURL: audioURL, localeIdentifier: identifier, onDeviceOnly: onDeviceOnly)
                }
                group.addTask {
                    try await Task.sleep(for: .seconds(max(1, timeout)))
                    throw EdgeTranscriptionError.timedOut
                }
                defer { group.cancelAll() }
                guard let result = try await group.next() else {
                    throw EdgeTranscriptionError.noResult
                }
                return result
            }
        } catch is CancellationError {
            throw EdgeTranscriptionError.cancelled
        }
    }

    /// Runs one recognition pass. Cancellation-safe: if the surrounding task
    /// is cancelled the `SFSpeechRecognitionTask` is cancelled, its callback
    /// fires, and the continuation is always resumed exactly once.
    private func runRecognition(audioURL: URL,
                                localeIdentifier: String,
                                onDeviceOnly: Bool) async throws -> OnDeviceTranscription {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)) else {
            throw EdgeTranscriptionError.unsupportedLocale(localeIdentifier)
        }
        guard recognizer.isAvailable else {
            throw EdgeTranscriptionError.recognizerUnavailable
        }

        let request = SFSpeechURLRecognitionRequest(url: audioURL)
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        if onDeviceOnly || recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }

        let box = RecognitionBox()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<OnDeviceTranscription, Error>) in
                let task = recognizer.recognitionTask(with: request) { result, error in
                    if let error {
                        if box.claimResume() {
                            continuation.resume(
                                throwing: EdgeTranscriptionError.transcriptionFailed(error.localizedDescription)
                            )
                        }
                        return
                    }
                    guard let result, result.isFinal else { return }
                    guard box.claimResume() else { return }
                    let segments: [OnDeviceTranscriptionSegment] = result.bestTranscription.segments.map { segment in
                        OnDeviceTranscriptionSegment(
                            text: segment.substring,
                            timestamp: segment.timestamp,
                            duration: segment.duration,
                            confidence: Double(segment.confidence)
                        )
                    }
                    let overallConfidence = segments.isEmpty
                        ? 0.0
                        : segments.reduce(0.0) { $0 + $1.confidence } / Double(segments.count)
                    continuation.resume(returning: OnDeviceTranscription(
                        text: result.bestTranscription.formattedString,
                        language: localeIdentifier,
                        confidence: overallConfidence,
                        segments: segments,
                        speakingRate: result.speechRecognitionMetadata?.speakingRate ?? 0
                    ))
                }
                box.attach(task)
                self.currentTask = task
            }
        } onCancel: {
            box.cancel()
        }
    }

    // MARK: - Cancellation

    public func cancel() {
        currentTask?.cancel()
        currentTask = nil
        isTranscribing = false
    }

    // MARK: - Transcribe Data

    public func transcribe(audioData: Data,
                           locale: Locale = Locale(identifier: "fr-FR")) async throws -> OnDeviceTranscription {
        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy_transcription_\(UUID().uuidString).m4a")
        try audioData.write(to: tempURL)
        defer { try? FileManager.default.removeItem(at: tempURL) }
        return try await transcribe(audioURL: tempURL, locale: locale)
    }

    // MARK: - Locale Normalization

    /// Promotes a language-code-only locale (e.g. `"fr"`) into a fully-qualified
    /// locale (e.g. `"fr-FR"`) that `SFSpeechRecognizer` actually supports.
    ///
    /// Strategy:
    ///   1. If `locale.region` is already set, keep it.
    ///   2. Look for a supported locale matching the requested language and
    ///      the device's current region (e.g. user typing "fr" on a French
    ///      iPhone -> "fr-FR").
    ///   3. Fall back to the first supported locale matching the language.
    ///   4. As a last resort, return the input untouched (caller will hit
    ///      `SFSpeechRecognizer(locale:) == nil` and surface the error).
    public static func normalizedLocale(for locale: Locale) -> Locale {
        if locale.region != nil { return locale }
        let supported = SFSpeechRecognizer.supportedLocales()
        let langCode = locale.language.languageCode?.identifier ?? locale.identifier

        let currentRegion = Locale.current.region?.identifier
        if let region = currentRegion,
           let preferred = supported.first(where: {
               $0.language.languageCode?.identifier == langCode &&
               $0.region?.identifier == region
           }) {
            return preferred
        }
        if let fallback = supported.first(where: { $0.language.languageCode?.identifier == langCode }) {
            return fallback
        }
        return locale
    }

    // MARK: - Supported / Available Locales

    public var supportedLocales: [Locale] {
        SFSpeechRecognizer.supportedLocales().sorted { $0.identifier < $1.identifier }
    }

    /// Locales whose recognizer is currently available — model present and
    /// reachable. Filtered subset of `supportedLocales`.
    public var availableLocales: [Locale] {
        supportedLocales.filter { locale in
            SFSpeechRecognizer(locale: locale)?.isAvailable == true
        }
    }

    /// La locale qui reconnaît `languageCode` SUR CET APPAREIL, sans aucun
    /// service distant : celle de la région courante d'abord, sinon une autre
    /// région de la même langue. `nil` ⇒ l'appareil ne sait pas faire.
    public func onDeviceLocale(for languageCode: String) -> Locale? {
        let requested = Locale(identifier: languageCode)
        guard let language = requested.language.languageCode?.identifier else { return nil }
        let sameLanguage = supportedLocales.filter { $0.language.languageCode?.identifier == language }
        let preferred = Self.normalizedLocale(for: requested)
        return ([preferred] + sameLanguage).first { locale in
            sameLanguage.contains(locale) && SFSpeechRecognizer(locale: locale)?.supportsOnDeviceRecognition == true
        }
    }

    public func isLocaleSupported(_ locale: Locale) -> Bool {
        SFSpeechRecognizer.supportedLocales().contains(locale)
    }
}

// MARK: - On-Device Transcription Types

public struct OnDeviceTranscription: Sendable {
    public let text: String
    public let language: String
    public let confidence: Double
    public let segments: [OnDeviceTranscriptionSegment]
    public let speakingRate: Double?

    public init(text: String, language: String, confidence: Double,
                segments: [OnDeviceTranscriptionSegment] = [], speakingRate: Double? = nil) {
        self.text = text; self.language = language; self.confidence = confidence
        self.segments = segments; self.speakingRate = speakingRate
    }
}

public struct OnDeviceTranscriptionSegment: Identifiable, Sendable {
    public let id = UUID()
    public let text: String
    public let timestamp: TimeInterval
    public let duration: TimeInterval
    public let confidence: Double

    public init(text: String, timestamp: TimeInterval, duration: TimeInterval, confidence: Double) {
        self.text = text; self.timestamp = timestamp; self.duration = duration; self.confidence = confidence
    }
}

// MARK: - Edge Transcription Errors

public enum EdgeTranscriptionError: LocalizedError, Equatable {
    case notAuthorized
    case unsupportedLocale(String)
    case recognizerUnavailable
    case noResult
    case fileMissing
    case transcriptionFailed(String)
    case cancelled
    case timedOut

    public var errorDescription: String? {
        switch self {
        case .notAuthorized:
            return "Speech recognition not authorized"
        case .unsupportedLocale(let id):
            return "Locale '\(id)' is not supported for on-device transcription"
        case .recognizerUnavailable:
            return "Speech recognizer unavailable for this language"
        case .noResult:
            return "No transcription result"
        case .fileMissing:
            return "Audio file not found"
        case .transcriptionFailed(let msg):
            return "Transcription failed: \(msg)"
        case .cancelled:
            return "Transcription cancelled"
        case .timedOut:
            return "Transcription timed out"
        }
    }
}

// MARK: - Recognition Box

/// Thread-safe holder around the in-flight `SFSpeechRecognitionTask`.
///
/// The recognition callback fires on an arbitrary queue and the cancellation
/// handler runs on yet another — `RecognitionBox` serializes the "resume the
/// continuation once" and "cancel the task" decisions so neither races.
private final class RecognitionBox: Sendable {
    private struct State {
        var task: SFSpeechRecognitionTask?
        var cancelRequested = false
        var resumed = false
    }

    private let slot = Locked(uncheckedState: State())

    func attach(_ task: SFSpeechRecognitionTask) {
        slot.mutateUnchecked { state in
            state.task = task
            if state.cancelRequested { task.cancel() }
        }
    }

    func cancel() {
        slot.mutateUnchecked { state in
            state.cancelRequested = true
            state.task?.cancel()
        }
    }

    /// Returns `true` only the first time — guarantees a single
    /// `continuation.resume`.
    func claimResume() -> Bool {
        slot.mutate { state -> Bool in
            if state.resumed { return false }
            state.resumed = true
            return true
        }
    }
}
