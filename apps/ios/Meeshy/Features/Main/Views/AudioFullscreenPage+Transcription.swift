import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que le vocal DIT : transcription, langues, sauvegarde (#10383)
//
// Extrait d'`AudioFullscreenView.swift` avec la page (le fichier était à 1 191
// lignes sur 1 200). Rien n'y change de règle : la transcription reste servie
// dans la langue élue par le Prisme (`selectedLanguage`, né de
// `SocialAudioTrack.openingSelection`), la feuille des langues reste celle des
// messages, et l'enregistrement passe toujours par le portillon de sortie.
// Seules les ENCRES changent : elles suivent le thème au lieu d'un blanc figé.

extension AudioFullscreenPage {

    // MARK: - Ce qui est servi

    /// Transcription serveur (item) sinon transcription locale on-device.
    var transcription: MessageTranscription? { item.transcription ?? localTranscription }

    /// Versions traduites du snapshot + celles arrivées en direct (dédupliquées
    /// par langue cible, le snapshot ayant priorité).
    var translatedAudios: [MessageTranslatedAudio] {
        guard !extraTranslatedAudios.isEmpty else { return item.translatedAudios }
        var seen = Set(item.translatedAudios.map { $0.targetLanguage.lowercased() })
        var result = item.translatedAudios
        for audio in extraTranslatedAudios where !seen.contains(audio.targetLanguage.lowercased()) {
            result.append(audio)
            seen.insert(audio.targetLanguage.lowercased())
        }
        return result
    }

    var currentAudioUrl: String {
        if selectedLanguage != SocialAudioTrack.originalSentinel,
           let audio = translatedAudios.first(where: { $0.targetLanguage.lowercased() == selectedLanguage.lowercased() }) {
            return audio.url
        }
        return attachment.fileUrl
    }

    private func languageTint(_ code: String) -> Color {
        Color(hex: LanguageDisplay.colorHex(for: code))
    }

    private var currentLangColorHex: String {
        LanguageDisplay.colorHex(for: selectedLanguage == SocialAudioTrack.originalSentinel
                                 ? item.originalLanguage : selectedLanguage)
    }

    private var displaySegments: [TranscriptionDisplaySegment] {
        if selectedLanguage != SocialAudioTrack.originalSentinel,
           let audio = translatedAudios.first(where: { $0.targetLanguage.lowercased() == selectedLanguage.lowercased() }),
           !audio.segments.isEmpty {
            return TranscriptionDisplaySegment.buildFrom(segments: audio.segments)
        }
        guard let t = transcription else { return [] }
        let built = TranscriptionDisplaySegment.buildFrom(t)
        if built.isEmpty, !t.text.isEmpty {
            return [TranscriptionDisplaySegment(
                text: t.text,
                startTime: 0,
                endTime: Double(t.durationMs ?? 0) / 1000.0,
                speakerId: nil,
                speakerColor: TranscriptionDisplaySegment.speakerPalette[0]
            )]
        }
        return built
    }

    /// Message synthétique (contenu vide → chemin audio de la feuille de
    /// traduction) : la feuille de traduction des messages est couplée à
    /// `Message`, mais pour l'audio elle n'a besoin que de l'attachment, de la
    /// langue d'origine et de l'auteur.
    private var translationMessage: Message {
        Message(
            id: item.messageId ?? item.attachment.id,
            conversationId: "",
            content: "",
            originalLanguage: item.originalLanguage,
            messageType: .audio,
            createdAt: item.createdAt,
            attachments: [item.attachment],
            senderName: item.authorName,
            senderColor: item.author.accentColor,
            senderAvatarURL: item.authorAvatarURL,
            senderUserId: item.authorUserId
        )
    }

    // MARK: - La transcription

    @ViewBuilder
    func transcriptBlock(maxHeight: CGFloat, fontSize: CGFloat, asLyrics: Bool,
                         insets: EdgeInsets = EdgeInsets(), anchor: UnitPoint = .center) -> some View {
        // Les segments se bâtissent une fois par rendu de la PAGE, pas à chaque
        // tick de lecture (#10568) : seule la portée relit le moteur.
        let segments = displaySegments
        let languageColor = currentLangColorHex
        if !segments.isEmpty {
            playback { snapshot, _ in
                AudioFullscreenTranscript(
                    segments: segments,
                    playback: snapshot,
                    accentColor: languageColor,
                    maxHeight: maxHeight,
                    fontSize: fontSize,
                    asLyrics: asLyrics,
                    insets: insets,
                    anchor: anchor,
                    onSeek: { time in
                        onChromeInteraction()
                        player.seekToTime(time)
                    }
                )
                .equatable()
            }
        } else {
            transcriptionEmptyState
                .padding(insets)
                .frame(maxHeight: maxHeight, alignment: .top)
        }
    }

    private var transcriptionEmptyState: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Text(String(localized: "audio.fullscreen.transcription.empty", defaultValue: "Aucune transcription", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))

            if VoiceTranscriptionDesk.shared.offers(item.transcribable) {
                transcribeButton
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, MeeshySpacing.md)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                .fill(MeeshyColors.surfaceFill(isDark: isDark))
        )
    }

    /// Tap = transcription LOCALE (on-device, instantané, sans réseau). Appui
    /// long = menu pour transcrire via le SERVEUR (segments horodatés,
    /// diarisation, lecture synchronisée) — absent en bout en bout, où le
    /// serveur n'entend pas le vocal (#26306).
    @ViewBuilder
    private var transcribeButton: some View {
        let button = MeeshyButton(
            String(localized: "audio.fullscreen.transcription.action", defaultValue: "Transcrire", bundle: .main),
            systemImage: "waveform.and.mic",
            kind: .accent,
            size: .s44,
            tint: accent,
            isPending: isRequestingTranscription,
            action: { runLocalTranscription() }
        )
        .disabled(isRequestingTranscription)
        if VoiceTranscriptionDesk.shared.staysOnDevice(item.transcribable) {
            button
        } else {
            button.contextMenu {
                if VoiceTranscriptionDesk.shared.recognizesOnDevice(item.originalLanguage) {
                    Button {
                        runLocalTranscription()
                    } label: {
                        Label(String(localized: "audio.fullscreen.transcription.local", defaultValue: "Transcrire sur l'appareil", bundle: .main), systemImage: "iphone")
                    }
                }
                Button {
                    requestServerTranscription()
                } label: {
                    Label(String(localized: "audio.fullscreen.transcription.server", defaultValue: "Transcrire via le serveur", bundle: .main), systemImage: "cloud")
                }
            }
        }
    }

    /// Transcription on-device (Apple Speech via `EdgeTranscriptionService`) —
    /// quand aucune transcription serveur n'est disponible. Instantanée, hors
    /// ligne. Produit des segments horodatés → lecture synchronisée. Une langue
    /// que l'appareil ne reconnaît pas seul se demande au serveur, hors bout en bout.
    func runLocalTranscription() {
        guard !isRequestingTranscription else { return }
        let desk = VoiceTranscriptionDesk.shared
        let onDeviceLocale = desk.onDeviceLocale(for: item.originalLanguage)
        guard onDeviceLocale != nil || desk.staysOnDevice(item.transcribable) else { return requestServerTranscription() }
        isRequestingTranscription = true
        guard !VoiceTranscriptionDesk.shared.staysOnDevice(item.transcribable) else {
            VoiceTranscriptionDesk.shared.transcribe(item.transcribable, on: .page(attachmentId: attachment.id))
            return
        }
        Task {
            do {
                guard await EdgeTranscriptionService.shared.requestAuthorization() else {
                    await MainActor.run { isRequestingTranscription = false; HapticFeedback.error() }
                    return
                }
                let resolved = MeeshyConfig.resolveMediaURL(attachment.fileUrl)?.absoluteString ?? attachment.fileUrl
                guard let localURL = try? await CacheCoordinator.shared.audio.localFileURLOrThrow(for: resolved) else {
                    await MainActor.run { isRequestingTranscription = false; HapticFeedback.error() }
                    return
                }
                let locale = onDeviceLocale ?? Locale(identifier: item.originalLanguage)
                let result = try await EdgeTranscriptionService.shared.transcribe(audioURL: localURL, locale: locale)
                await MainActor.run {
                    let segments = result.segments.map {
                        MessageTranscriptionSegment(
                            text: $0.text,
                            startTime: $0.timestamp,
                            endTime: $0.timestamp + $0.duration,
                            speakerId: nil
                        )
                    }
                    localTranscription = MessageTranscription(
                        attachmentId: attachment.id,
                        text: result.text,
                        language: result.language,
                        confidence: result.confidence,
                        durationMs: Int(estimatedDuration * 1000),
                        segments: segments,
                        speakerCount: nil
                    )
                    isRequestingTranscription = false
                    HapticFeedback.success()
                }
            } catch {
                await MainActor.run { isRequestingTranscription = false; HapticFeedback.error() }
            }
        }
    }

    /// Transcription SERVEUR (Whisper + diarisation) : produit les segments
    /// horodatés persistés. Le résultat revient par socket (`transcriptionReady`).
    func requestServerTranscription() {
        guard !isRequestingTranscription else { return }
        isRequestingTranscription = true
        let requestedAt = Date()
        transcriptionRequestedAt = requestedAt
        Task {
            // Refus faute d'accord ou échec : la porte unique ouvre l'invite ou
            // rend le bouton (`ended`). Le résultat arrive par socket et lève
            // l'attente (`applyServerTranscription`) ; le plafond ne vaut que
            // pour le silence réel (#10759).
            _ = await VoiceTranscriptionDesk.shared
                .transcribe(item.transcribable, on: .page(attachmentId: attachment.id)).value
            _ = await cancellableSleep(for: .seconds(ServerTranscriptionWait.silenceCeiling))
            guard transcriptionRequestedAt == requestedAt,
                  !ServerTranscriptionWait.isWaiting(requestedAt: requestedAt, now: Date(), hasArrived: localTranscription != nil) else { return }
            isRequestingTranscription = false
        }
    }

    /// La transcription serveur arrivée par socket.
    func applyServerTranscription(_ event: TranscriptionReadyEvent) {
        let segments = (event.transcription.segments ?? []).map {
            MessageTranscriptionSegment(text: $0.text, startTime: $0.startTime, endTime: $0.endTime, speakerId: $0.speakerId)
        }
        localTranscription = MessageTranscription(
            attachmentId: event.attachmentId,
            text: event.transcription.text,
            language: event.transcription.language,
            confidence: event.transcription.confidence,
            durationMs: event.transcription.durationMs,
            segments: segments,
            speakerCount: event.transcription.speakerCount
        )
        isRequestingTranscription = false
        HapticFeedback.success()
    }

    /// Convertit un événement socket de traduction audio en modèle domaine et
    /// l'ajoute aux versions disponibles (nouveau pill de langue + jouable).
    func appendTranslatedAudio(from event: AudioTranslationEvent) {
        let info = event.translatedAudio
        let segments = (info.segments ?? []).map {
            MessageTranscriptionSegment(text: $0.text, startTime: $0.startTime, endTime: $0.endTime, speakerId: $0.speakerId)
        }
        let audio = MessageTranslatedAudio(
            id: info.id,
            attachmentId: event.attachmentId,
            targetLanguage: info.targetLanguage,
            url: info.url,
            transcription: info.transcription,
            durationMs: info.durationMs,
            format: info.format,
            cloned: info.cloned,
            quality: info.quality,
            voiceModelId: info.voiceModelId,
            ttsModel: info.ttsModel,
            segments: segments
        )
        if !extraTranslatedAudios.contains(where: { $0.targetLanguage.lowercased() == audio.targetLanguage.lowercased() }) {
            extraTranslatedAudios.append(audio)
        }
    }

    /// Bascule la langue écoutée et lance sa lecture (original ou version TTS).
    func selectLanguage(_ code: String) {
        onChromeInteraction()
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) {
            selectedLanguage = code
        }
        if code == SocialAudioTrack.originalSentinel {
            playThroughCoordinator(urlString: attachment.fileUrl)
        } else if let audio = translatedAudios.first(where: { $0.targetLanguage.lowercased() == code.lowercased() }) {
            playThroughCoordinator(urlString: audio.url)
        }
        loadWaveform()
    }

    // MARK: - Les langues

    var inlineLanguageFlags: some View {
        // Strip horizontalement scrollable des langues disponibles + bouton
        // "ajouter une langue" ancré à droite (hors du scroll, toujours
        // accessible).
        HStack(spacing: MeeshySpacing.xs) {
            MeeshyChipRow(
                languageChips,
                selection: [selectedLanguageChipId],
                label: String(localized: "audio.fullscreen.language.choose", defaultValue: "Traduire l'audio", bundle: .main),
                surface: .theme,
                inset: MeeshySpacing.xxs,
                haptic: .none,
                onChange: { _, tapped in selectLanguage(tapped) }
            )

            Button {
                onChromeInteraction()
                showTranslationSheet = true
            } label: {
                // Le disque partagé du chrome (36 pt visibles, cible de 44) :
                // le cercle de 26 pt et son glyphe de 12 se perdaient au pied
                // de l'écran (porteur).
                FullscreenChromeDisc(systemImage: "translate", tone: .adaptive)
                    .background(Circle().fill(MeeshyColors.controlFill(isDark: isDark))
                        .frame(width: FullscreenChromeMetrics.discDiameter, height: FullscreenChromeMetrics.discDiameter))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "audio.fullscreen.language.choose", defaultValue: "Traduire l'audio", bundle: .main))
        }
    }

    /// Les langues écoutables, une rangée de CHOIX du kit (K04, #21694) : l'original d'abord, puis chaque piste
    /// traduite, chacune à la couleur de sa langue ; la langue écoutée est dite par le remplissage et, pour
    /// VoiceOver, par le trait de sélection que la rangée pose.
    private var languageChips: [MeeshyChip<String>] {
        let original = MeeshyChip(
            id: SocialAudioTrack.originalSentinel,
            title: LanguageFlagChip.flag(for: item.originalLanguage) + " "
                + (LanguageDisplay.from(code: item.originalLanguage)?.name
                   ?? String(localized: "audio.fullscreen.language.original", defaultValue: "Original", bundle: .main)),
            tint: languageTint(item.originalLanguage))
        return [original] + translatedAudios.map { audio in
            MeeshyChip(
                id: audio.targetLanguage,
                title: LanguageFlagChip.flag(for: audio.targetLanguage) + " "
                    + (LanguageDisplay.from(code: audio.targetLanguage)?.name ?? audio.targetLanguage),
                tint: languageTint(audio.targetLanguage))
        }
    }

    private var selectedLanguageChipId: String {
        guard selectedLanguage != SocialAudioTrack.originalSentinel else { return SocialAudioTrack.originalSentinel }
        return translatedAudios.first { $0.targetLanguage.lowercased() == selectedLanguage.lowercased() }?
            .targetLanguage ?? selectedLanguage
    }

    // MARK: - Les feuilles

    /// LA feuille de traduction des messages (couleurs par langue + boutons
    /// Traduire / retraduire), réutilisée pour l'audio (Prisme).
    var translationSheet: some View {
        NavigationStack {
            // La vue des langues est un contenu, pas un écran : sans défilement
            // ni marge, elle se collait aux bords de la feuille et sa liste ne
            // se parcourait pas (porteur) — même hôte que la galerie.
            ScrollView(showsIndicators: false) {
                MessageLanguageDetailView(
                    message: translationMessage,
                    transcription: transcription,
                    translatedAudios: translatedAudios,
                    onSelectAudioLanguage: { lang in
                        selectLanguage(lang ?? SocialAudioTrack.originalSentinel)
                        showTranslationSheet = false
                    }
                )
                .padding(MeeshySpacing.lg)
            }
            .navigationTitle(String(localized: "audio.fullscreen.languages.title", defaultValue: "Langues", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) { showTranslationSheet = false }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    func knownPresence(of userId: String) -> PresenceState? {
        PresenceManager.shared.knownPresenceState(for: userId)
    }

    // MARK: - L'enregistrement

    var downloadButton: some View {
        Button { requestSave() } label: {
            if saveCoordinator.isProcessing {
                ProgressView()
                    .tint(MeeshyColors.textPrimary(isDark: isDark))
                    .frame(width: FullscreenChromeMetrics.tapTarget,
                           height: FullscreenChromeMetrics.tapTarget)
            } else {
                FullscreenChromeDisc(systemImage: FullscreenChromeSymbol.save, tone: .adaptive)
            }
        }
        .buttonStyle(.plain)
        .disabled(saveCoordinator.isProcessing)
        .accessibilityLabel(String(localized: "media.download", defaultValue: "Télécharger", bundle: .main))
        // Composant UNIFIÉ « Enregistrer » : même sheet de destinations que
        // les images, vidéos et documents (issue via toast + haptics).
        .mediaSaveFlow(saveCoordinator)
    }

    private func requestSave() {
        saveCoordinator.exitGate = exitGate
        guard exitGate.mayLeave(attachment.id) else { return }
        saveCoordinator.requestSave(MediaSaveRequest(
            kind: .audio,
            origin: .transmitted,
            remoteURLString: currentAudioUrl,
            suggestedFileName: attachment.originalName.isEmpty ? nil : attachment.originalName,
            attachmentId: attachment.id.isEmpty ? nil : attachment.id
        ))
    }
}
