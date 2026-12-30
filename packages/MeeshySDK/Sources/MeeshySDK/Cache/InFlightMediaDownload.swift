import Foundation

/// Wraps an in-flight network task with an identity token so a stale
/// completion never clears a NEWER entry registered under the same key.
struct InFlightMediaDownload {
    let id = UUID()
    let task: Task<Data, Error>
    let profile: MediaTransferProfile
    /// Le fichier que ce transfert remplit ; `nil` pour un transfert en mémoire.
    let download: ProgressiveMediaDownload?

    init(
        task: Task<Data, Error>,
        profile: MediaTransferProfile = .standard,
        download: ProgressiveMediaDownload? = nil
    ) {
        self.task = task
        self.profile = profile
        self.download = download
    }
}
