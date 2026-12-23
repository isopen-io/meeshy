import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Ce que « Sauvegarder » et « Partager » produisent (#8692)

extension MessageCardExportSheet {

    /// Les sorties que le contenu OFFRE : une vidéo s'anime en GIF comme en
    /// vidéo, un son en vidéo seulement, le reste en image fixe.
    var offeredOutputs: [MessageCardOutput] {
        // La nature d'une œuvre qui se rend n'est pas encore connue.
        let known = paintedMedia.filter { !leadPending || $0.id != request.lead?.id }
        return MessageCardOutput.offered(for: known.map(\.kind), backdrop: chosenBackdrop?.media.kind, scrolls: textScrolls)
    }

    /// Le choix se fait AVANT d'enregistrer ou de partager — il n'existe que
    /// quand le contenu a une durée.
    @ViewBuilder
    var outputPicker: some View {
        let offered = offeredOutputs
        if offered.count > 1 {
            MeeshySegmented(
                MessageCardExportText.text("export.card.output.label", "Enregistrer en"),
                selection: Binding(get: { output }, set: { chosen in
                    output = chosen
                    outputChosen = true
                }),
                options: offered.map { item in
                    MeeshySegmentedOption(id: item, title: MessageCardExportText.outputLabel(item),
                                          systemImage: MessageCardExportSymbols.output(item))
                },
                tone: .theme
            )
            .disabled(isLeaving)
        }
    }

    /// Enregistrer et Partager : la progression d'une animation se lit SUR le
    /// bouton qui l'a lancée, nulle part ailleurs (#25399).
    var actions: some View {
        MeeshyButtonPair {
            actionButton(.gallery, title: MessageCardExportText.text("export.card.save", "Enregistrer"),
                         systemImage: "square.and.arrow.down", kind: .accent) { save() }
        } secondary: {
            actionButton(.share, title: MessageCardExportText.text("export.card.share", "Partager"),
                         systemImage: "square.and.arrow.up", kind: .glass) { share() }
        }
        // « Partager » s'écrit en blanc : son verre reste foncé dans les deux apparences.
        .meeshyGlassTone(.deep)
        .disabled(!canSave || isLeaving)
    }

    private func actionButton(_ destination: Destination, title: String, systemImage: String,
                              kind: MeeshyButtonKind, perform: @escaping () -> Void) -> some View {
        let progress = Self.progress(on: destination, running: motion.value, launchedTo: motion.destination)
        return MeeshyButton(title, systemImage: systemImage, kind: kind, width: .fill,
                            tint: kind == .accent ? accent : nil, action: perform) {
            if progress != nil || pendingExport == destination {
                MeeshyProgressRing(progress: progress, label: nil, diameter: MeeshyIconSize.xl, showsPercent: false)
            }
        }
        .accessibilityValue(progress.map { Text($0, format: .percent.precision(.fractionLength(0))) } ?? Text(verbatim: ""))
    }

    /// L'avancement que porte le bouton `destination` : celui de l'animation en
    /// cours, sur le seul bouton qui l'a lancée.
    static func progress(on destination: Destination, running: Double?, launchedTo: Destination?) -> Double? {
        guard let running, launchedTo == destination else { return nil }
        return min(max(running, 0), 1)
    }

    /// La carte est peinte — et, pour une vidéo, sa voix est là : jamais une vidéo muette (revue #8979).
    var canSave: Bool {
        ready && !leadPending && (output != .video || scrollPlan != nil || loadedMedia.hearsThePaintedSound(of: subject.media))
    }

    enum Destination { case gallery, share }

    enum Outcome { case gallery, shared, cancelled, denied, failed }

    /// Un export est parti, ou attend l'aperçu du lien.
    var isLeaving: Bool { busy || pendingExport != nil }

    func save() { leave(to: .gallery) }

    func share() { leave(to: .share) }

    /// La carte part telle qu'on la voit : si l'aperçu de son lien est encore en
    /// chemin, l'export l'attend — deux secondes au plus.
    private func leave(to destination: Destination) {
        guard canSave, !isLeaving else { return }
        guard linkHeld else { return produce(for: destination) }
        notice = nil
        pendingExport = destination
    }

    /// L'aperçu est là et peint, ou l'attente est finie — ou la peinture a échoué, et rien ne part.
    var exportMayLeave: Bool { pendingExport != nil && (failed || (!linkHeld && canSave)) }

    func releasePendingExport() {
        guard let destination = pendingExport else { return }
        pendingExport = nil
        guard !failed else { return }
        produce(for: destination)
    }

    func waitForTheLink() async {
        guard pendingExport != nil else { return }
        do {
            try await Task.sleep(for: ImagerLinkGate.patience)
            linkWaived = true
        } catch {
            return
        }
    }

    private func produce(for destination: Destination) {
        switch destination {
        case .gallery: saveToGallery()
        case .share: presentShare()
        }
    }

    private func saveToGallery() {
        guard ready, !busy, let rendered else { return }
        guard output == .image else { return animate(to: .gallery) }
        busy = true
        notice = nil
        Task {
            let saved = await PhotoLibraryManager.shared.saveImageFile(rendered.png, fileName: MessageCardSubject.fileName(at: Date()))
            busy = false
            finish(saved ? .gallery : .denied)
        }
    }

    private func presentShare() {
        guard ready, !busy, let rendered else { return }
        guard output == .image else { return animate(to: .share) }
        notice = nil
        // L'IMAGE, jamais le chemin d'un fichier temporaire (#9038).
        guard let payload = MessageCardSharePayload.image(png: rendered.png) else {
            notice = MessageCardExportText.text("export.announce.failed", "Impossible de créer l’image")
            return
        }
        sharePayload = payload
    }

    /// Peint la carte image par image, hors du MainActor, puis l'enregistre ou la
    /// partage — sur la durée et le passage choisis, avec la piste que sert la
    /// langue d'export (#8979).
    private func animate(to destination: Destination) {
        if scrollPlan != nil { return scroll(to: destination) }
        guard let plan = motionPlan, canSave else { return }
        busy = true
        notice = nil
        motion.value = 0
        motion.destination = destination
        let input = input(for: format)
        let pictures = paintedPictures
        let audioFile = loadedMedia.soundFile(of: subject.media)
        let shownVideo = paintedMedia.first { $0.kind == .video }?.id
        let video = subject.media.first { $0.media.id == shownVideo }
        let backdropVideo = chosenBackdrop?.videoFile
        let box = motion
        let progress: @Sendable (Double) -> Void = { value in
            Task { @MainActor in box.value = value }
        }
        motionTask = Task {
            do {
                var videoFile: URL?
                var videoID = video?.media.id
                if let video {
                    videoFile = await Task.detached(priority: .userInitiated) {
                        await MessageCardMediaLoader.localFile(video.fileURL, kind: .video)
                    }.value
                } else if let backdropVideo {
                    videoFile = backdropVideo
                    videoID = MessageCardBackdrop.mediaID
                }
                let source = MessageCardMotionSource(videoFile: videoFile, videoID: videoID, audioFile: audioFile)
                let file = try await Task.detached(priority: .userInitiated) {
                    try await MessageCardMotionExporter.export(input: input, pictures: pictures, plan: plan, source: source, progress: progress)
                }.value
                try Task.checkCancellation()
                await deliver(file, output: plan.output, to: destination)
            } catch is CancellationError {
                busy = false
                motion.value = nil
            } catch {
                busy = false
                motion.value = nil
                finish(.failed)
            }
        }
    }

    /// Un message long DÉFILE sous son format, en vidéo ou en GIF (#18671, #18806) —
    /// les vidéos du message et le fond choisi bouclent dessous.
    private func scroll(to destination: Destination) {
        guard canSave, let plan = scrollPlan else { return }
        busy = true
        notice = nil
        motion.value = 0
        motion.destination = destination
        let input = input(for: format)
        let pictures = paintedPictures
        let speed = scrollSpeed
        let shownVideos = Set(paintedMedia.filter { $0.kind == .video }.map(\.id))
        let attached = subject.media.filter { shownVideos.contains($0.media.id) }
        let backdrop = chosenBackdrop?.videoFile.map { MessageCardScrollVideo(id: MessageCardBackdrop.mediaID, file: $0) }
        let box = motion
        let progress: @Sendable (Double) -> Void = { value in
            Task { @MainActor in box.value = value }
        }
        motionTask = Task {
            do {
                var videos = backdrop.map { [$0] } ?? []
                for item in attached {
                    let file = await Task(priority: .userInitiated) { @concurrent in
                        await MessageCardMediaLoader.localFile(item.fileURL, kind: .video)
                    }.value
                    if let file { videos.append(MessageCardScrollVideo(id: item.media.id, file: file)) }
                }
                let ready = videos
                let file = try await Task(priority: .userInitiated) { @concurrent in
                    try await MessageCardScrollExporter.export(input: input, pictures: pictures, speed: speed,
                                                               output: plan.output, videos: ready, progress: progress)
                }.value
                try Task.checkCancellation()
                await deliver(file, output: plan.output, to: destination)
            } catch is CancellationError {
                busy = false
                motion.value = nil
            } catch {
                busy = false
                motion.value = nil
                finish(.failed)
            }
        }
    }

    private func deliver(_ file: URL, output: MessageCardOutput, to destination: Destination) async {
        let named = FileManager.default.temporaryDirectory.appendingPathComponent(MessageCardSubject.fileName(at: Date(), output: output))
        try? FileManager.default.removeItem(at: named)
        let url = (try? FileManager.default.moveItem(at: file, to: named)) != nil ? named : file
        motion.value = nil
        switch destination {
        case .share:
            busy = false
            sharePayload = .file(url)
        case .gallery:
            let saved: Bool
            if output == .gif, let data = try? Data(contentsOf: url) {
                saved = await PhotoLibraryManager.shared.saveImageFile(data, fileName: url.lastPathComponent)
            } else {
                saved = await PhotoLibraryManager.shared.saveVideo(at: url)
            }
            busy = false
            finish(saved ? .gallery : .denied)
        }
    }

    /// Chaque carte ENREGISTRÉE compte pour son template ; un refus reste dans
    /// la feuille, où l'utilisateur peut réessayer.
    func finish(_ outcome: Outcome) {
        let moving = output != .image
        switch outcome {
        case .gallery, .shared:
            MessageCardUsage.record(format.template, in: store)
            HapticFeedback.success()
            onClose()
            let message: String
            switch (outcome, moving) {
            case (.gallery, false): message = MessageCardExportText.text("export.announce.gallery", "Image enregistrée dans la galerie")
            case (.gallery, true): message = MessageCardExportText.text("export.announce.galleryMotion", "Animation enregistrée dans la galerie")
            case (_, false): message = MessageCardExportText.text("export.announce.shared", "Image prête")
            case (_, true): message = MessageCardExportText.text("export.announce.sharedMotion", "Animation prête")
            }
            FeedbackToastManager.shared.showSuccess(message)
        case .cancelled:
            notice = nil
        case .denied:
            notice = MessageCardExportText.text("export.announce.photosDenied", "Autorisez Meeshy à ajouter des photos pour enregistrer l’image")
        case .failed:
            notice = MessageCardExportText.text("export.announce.motionFailed", "Impossible de créer l’animation")
        }
    }
}
