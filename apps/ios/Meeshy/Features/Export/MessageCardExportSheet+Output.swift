import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Ce que « Envoyer », « Enregistrer » et « Partager » produisent (#8692, #26305)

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

    // MARK: - L'extrait (#26087)

    /// Le média dont on tire l'extrait — `nil` : une image fixe.
    var clipSourceID: String? {
        output == .image ? nil : MessageCardMotionPlan.source(of: movingMedia)?.id
    }

    /// La vidéo du contenu à lire avant de l'écouter ou de l'exporter — le fond choisi est déjà sur l'appareil.
    var clipVideo: MessageCardSubjectMedia? {
        guard let id = clipSourceID, id != MessageCardBackdrop.mediaID else { return nil }
        return subject.media.first { $0.media.id == id && $0.media.kind == .video && !$0.fileURL.isEmpty }
    }

    /// Ce qui suit l'extrait : son fichier, son écoute, et la facette qui le règle.
    var clipWatch: some View {
        Color.clear
            .accessibilityHidden(true)
            .task(id: clipVideo?.fileURL) { await loadClip() }
            // Une autre sortie, un autre média : le passage repart du début.
            .adaptiveOnChange(of: "\(output.rawValue)|\(clip.isEmpty ? "" : clipSourceID ?? "")") { _, _ in clipChoice = ImagerClipChoice() }
            .adaptiveOnChange(of: renderKey) { _, _ in clipPlayer.stop() }
            // Choisir Vidéo ou GIF mène à ce qu'on en garde.
            .adaptiveOnChange(of: output) { _, chosen in
                guard outputChosen, chosen != .image, ImagerFacet.clip.isOffered(for: facts) else { return }
                openFacet(.clip)
            }
            .onDisappear {
                clipPlayer.stop()
                clipFile?.discard()
            }
    }

    var clipAwaited: Bool { clipVideo.map { $0.media.id != clipFile?.id } ?? false }

    func loadClip() async {
        guard let wanted = clipVideo, clipFile?.id != wanted.media.id || clipFile?.url == nil else { return }
        let file = await Task(priority: .userInitiated) { @concurrent in await ImagerClipFile.load(wanted) }.value
        guard !Task.isCancelled else { return file.discard() }
        clipFile?.discard()
        clipFile = file
    }

    /// Les vidéos de la carte et ce qu'on y entend : celle qui mène l'extrait le
    /// suit, le fond choisi boucle sous elle, muet.
    private var motionSource: MessageCardMotionSource {
        let lead = clipSourceID
        var videos: [MessageCardMotionSource.Video] = []
        if let video = clipVideo, let file = clipFile, file.id == video.media.id, let url = file.url {
            videos.append(.init(id: video.media.id, file: url, leads: true))
        }
        if let file = chosenBackdrop?.videoFile {
            videos.append(.init(id: MessageCardBackdrop.mediaID, file: file, leads: lead == MessageCardBackdrop.mediaID))
        }
        return MessageCardMotionSource(videos: videos, sound: loadedMedia.soundFile(of: subject.media) ?? videos.first(where: \.leads)?.file)
    }

    /// Joue le passage choisi dans l'aperçu, son compris.
    func listen() {
        guard let plan = motionPlan, !clipAwaited, let size = rendered?.size, size.width > 0, size.height > 0 else { return }
        let width = min(720, Double(size.width))
        let even: (Double) -> Int = { max(2, Int($0) / 2 * 2) }
        clipPlayer.play(ImagerClipScene(input: input(for: format), pictures: paintedPictures, source: motionSource,
                                        window: ImagerClipWindow(start: plan.start, duration: plan.duration),
                                        pixelWidth: even(width), pixelHeight: even(width * Double(size.height / size.width))))
    }

    // MARK: - Envoyer, enregistrer et partager

    /// Envoyer (dans Meeshy, #26305), Enregistrer et Partager : la progression d'une animation se lit SUR le
    /// bouton qui l'a lancée, nulle part ailleurs (#25399) ; pendant ce temps,
    /// un voisin annule la création (#26087).
    var actions: some View {
        VStack(spacing: MeeshySpacing.sm) {
            actionButton(.send, title: MessageCardExportText.text("common.send", "Envoyer"),
                         systemImage: "paperplane", kind: .accent) { send() }
                .accessibilityIdentifier("imager.send")
            MeeshyButtonPair {
                actionButton(.gallery, title: MessageCardExportText.text("export.card.save", "Enregistrer"),
                             systemImage: "square.and.arrow.down", kind: .glass) { save() }
            } secondary: {
                actionButton(.share, title: MessageCardExportText.text("export.card.share", "Partager"),
                             systemImage: "square.and.arrow.up", kind: .glass) { share() }
            }
        }
        // « Partager » s'écrit en blanc : son verre reste foncé dans les deux apparences.
        .meeshyGlassTone(.deep)
    }

    @ViewBuilder
    private func actionButton(_ destination: Destination, title: String, systemImage: String,
                              kind: MeeshyButtonKind, perform: @escaping () -> Void) -> some View {
        if Self.cancels(destination, running: motion.value, launchedTo: motion.destination) {
            MeeshyButton(MessageCardExportText.text("export.card.motion.cancel", "Annuler la création"),
                         kind: .glass, width: .fill, action: cancelMotion)
                .accessibilityIdentifier("imager.motion.cancel")
        } else {
            let progress = Self.progress(on: destination, running: motion.value, launchedTo: motion.destination)
            let percent = progress.map { $0.formatted(.percent.precision(.fractionLength(0))) }
            MeeshyButton(percent ?? title, systemImage: percent == nil ? systemImage : nil, kind: kind, width: .fill,
                         tint: kind == .accent ? accent : nil, action: perform) {
                if progress != nil || pendingExport == destination {
                    MeeshyProgressRing(progress: progress, label: nil, diameter: MeeshyIconSize.xl, showsPercent: false)
                }
            }
            .accessibilityLabel(title)
            .accessibilityValue(Text(verbatim: percent ?? ""))
            .disabled(!canSave || isLeaving)
        }
    }

    /// UN bouton qui n'a pas lancé l'animation en cours l'annule : Partager, ou Enregistrer quand Partager l'a lancée.
    static func cancels(_ destination: Destination, running: Double?, launchedTo: Destination?) -> Bool {
        guard running != nil, let launchedTo else { return false }
        return destination == (launchedTo == .share ? .gallery : .share)
    }

    /// Tout s'arrête sans un mot : ni avis, ni fichier.
    private func cancelMotion() {
        motionTask?.cancel()
        motionTask = nil
        motion.end()
        busy = false
    }

    /// L'avancement que porte le bouton `destination` : celui de l'animation en
    /// cours, sur le seul bouton qui l'a lancée.
    static func progress(on destination: Destination, running: Double?, launchedTo: Destination?) -> Double? {
        guard let running, launchedTo == destination else { return nil }
        return min(max(running, 0), 1)
    }

    /// La carte est peinte — et, pour une vidéo, sa voix est là : jamais une vidéo muette (revue #8979).
    var canSave: Bool {
        ready && !leadPending && !clipAwaited && (output != .video || scrollPlan != nil || loadedMedia.hearsThePaintedSound(of: subject.media))
    }

    enum Destination { case gallery, share, send }

    enum Outcome { case gallery, shared, sent, cancelled, denied, failed }

    /// Un export est parti, ou attend l'aperçu du lien.
    var isLeaving: Bool { busy || pendingExport != nil }

    func save() { leave(to: .gallery) }

    func share() { leave(to: .share) }

    func send() { leave(to: .send) }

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
        case .send: presentSend()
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

    /// La carte est faite ici, puis part comme un média neuf, sous le régime de
    /// chaque destination : une conversation chiffrée la reçoit chiffrée (#26305).
    private func presentSend() {
        guard ready, !busy, let rendered else { return }
        guard output == .image else { return animate(to: .send) }
        notice = nil
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("meeshy-imagine-\(UUID().uuidString).png")
        do {
            try rendered.png.write(to: file, options: [.atomic, .completeFileProtection])
            sending = ImagerSending(file: file, name: MessageCardSubject.fileName(at: Date()), output: .image)
        } catch {
            notice = MessageCardExportText.text("export.announce.failed", "Impossible de créer l’image")
        }
    }

    var sendingBinding: Binding<ImagerSending?> {
        Binding(get: { sending }, set: { next in
            guard next == nil, let closed = sending else { return }
            sending = nil
            if closed.hasLeft { finish(.sent) }
            closed.discardFile()
        })
    }

    /// Peint la carte image par image, hors du MainActor, puis l'enregistre ou la
    /// partage — sur la durée et le passage choisis, avec la piste que sert la
    /// langue d'export (#8979).
    private func animate(to destination: Destination) {
        if scrollPlan != nil { return scroll(to: destination) }
        guard let plan = motionPlan, canSave else { return }
        guard clipVideo == nil || clipFile?.url != nil else {
            Task { await loadClip() }
            return finish(.failed)
        }
        let input = input(for: format)
        let pictures = paintedPictures
        let source = motionSource
        film(to: destination, output: plan.output) { progress in
            try await MessageCardMotionExporter.export(input: input, pictures: pictures, plan: plan, source: source, progress: progress)
        }
    }

    /// Un message long DÉFILE sous son format, en vidéo ou en GIF (#18671, #18806) —
    /// les vidéos du message et le fond choisi bouclent dessous.
    private func scroll(to destination: Destination) {
        guard canSave, let plan = scrollPlan else { return }
        let input = input(for: format)
        let pictures = paintedPictures
        let speed = scrollSpeed
        let shownVideos = Set(paintedMedia.filter { $0.kind == .video }.map(\.id))
        let attached = subject.media.filter { shownVideos.contains($0.media.id) }
        let backdrop = chosenBackdrop?.videoFile.map { MessageCardScrollVideo(id: MessageCardBackdrop.mediaID, file: $0) }
        film(to: destination, output: plan.output) { progress in
            var videos = backdrop.map { [$0] } ?? []
            for item in attached {
                let file = await Task(priority: .userInitiated) { @concurrent in
                    await MessageCardMediaLoader.localFile(item.fileURL, kind: .video)
                }.value
                if let file { videos.append(MessageCardScrollVideo(id: item.media.id, file: file)) }
            }
            try Task.checkCancellation()
            return try await MessageCardScrollExporter.export(input: input, pictures: pictures, speed: speed,
                                                              output: plan.output, videos: videos, progress: progress)
        }
    }

    /// Un export animé, du premier pour cent au fichier rendu. Annulé, il se tait :
    /// la main est déjà rendue, et son fichier s'efface.
    private func film(to destination: Destination, output: MessageCardOutput,
                      make: @escaping @MainActor (@escaping @Sendable (Double) -> Void) async throws -> URL) {
        clipPlayer.stop()
        busy = true
        notice = nil
        let progress = motion.begin(for: destination)
        let run = motion.run
        motionTask = Task {
            do {
                let file = try await make(progress)
                guard !Task.isCancelled, motion.isRunning(run) else {
                    try? FileManager.default.removeItem(at: file)
                    return
                }
                await deliver(file, output: output, to: destination)
            } catch {
                guard !Task.isCancelled, motion.isRunning(run) else { return }
                busy = false
                motion.end()
                if !(error is CancellationError) { finish(.failed) }
            }
        }
    }

    private func deliver(_ file: URL, output: MessageCardOutput, to destination: Destination) async {
        let named = FileManager.default.temporaryDirectory.appendingPathComponent(MessageCardSubject.fileName(at: Date(), output: output))
        try? FileManager.default.removeItem(at: named)
        let url = (try? FileManager.default.moveItem(at: file, to: named)) != nil ? named : file
        motion.end()
        switch destination {
        case .share:
            busy = false
            sharePayload = .file(url)
        case .send:
            busy = false
            sending = ImagerSending(file: url, output: output)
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
        // L'écran d'envoi l'a déjà dit, avec le nom de qui le reçoit.
        case .sent:
            MessageCardUsage.record(format.template, in: store)
            onClose()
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
