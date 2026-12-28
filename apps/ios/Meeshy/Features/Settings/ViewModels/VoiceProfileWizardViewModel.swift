import Foundation
import Combine
import MeeshySDK

@MainActor
final class VoiceProfileWizardViewModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    @Published var currentStep: VoiceProfileWizardStep = .consent
    @Published var consentStatus: VoiceConsentStatus?
    @Published var profile: VoiceProfile?
    @Published var isLoading = false
    @Published var isUploading = false
    @Published var uploadedCount = 0
    @Published var totalToUpload = 0
    @Published var error: String?

    private let service: VoiceProfileServiceProviding

    init(service: VoiceProfileServiceProviding = VoiceProfileService.shared) {
        self.service = service
    }

    func checkConsent() async {
        isLoading = true
        defer { isLoading = false }

        do {
            let status = try await service.getConsentStatus()
            consentStatus = status
            if status.hasConsent {
                currentStep = .recording
            }
        } catch {
            // First time — no consent yet
        }
    }

    /// Accepter les conditions enregistre l'accord, puis passe à l'enregistrement. L'âge n'est pas demandé (#26323).
    func grantConsent() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        error = nil

        do {
            _ = try await service.grantConsent(voiceCloningConsent: false, birthDate: nil)
            currentStep = .recording
        } catch {
            self.error = String(localized: "voice.profile.wizard.error.consent", defaultValue: "Erreur lors de l'enregistrement du consentement.", bundle: .main)
        }
    }

    func uploadSamples(_ audioDataList: [Data]) async {
        isUploading = true
        uploadedCount = 0
        totalToUpload = audioDataList.count
        error = nil

        currentStep = .processing

        do {
            for audioData in audioDataList {
                let durationMs = estimateDurationMs(from: audioData)
                _ = try await service.uploadSample(audioData: audioData, durationMs: durationMs)
                uploadedCount += 1
            }

            try await Task.sleep(for: .seconds(1))
            let fetchedProfile = try await service.getProfile()
            profile = fetchedProfile
            currentStep = .complete
        } catch {
            self.error = String(localized: "voice.profile.wizard.error.uploadSamples", defaultValue: "Erreur lors de l'envoi des échantillons vocaux.", bundle: .main)
            currentStep = .recording
        }

        isUploading = false
    }

    private func estimateDurationMs(from data: Data) -> Int {
        let bytesPerSecond = 16000
        return max(1000, (data.count * 1000) / bytesPerSecond)
    }
}
