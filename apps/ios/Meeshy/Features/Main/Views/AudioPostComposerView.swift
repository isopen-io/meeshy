import SwiftUI
import Combine
import AVFoundation
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

// MARK: - Audio Post Composer

/// Composer d'un post/réel audio, et page du son d'une scène. Depuis la
/// CAPTURE passe par la feuille unifiée (`AudioRecorderSheet`, MeeshyUI) — le
/// même composant que le composer de story.
///
/// **Une seule page de sons** (#23057) : « Créer un son » en tête, la
/// bibliothèque SUR la page (`SoundLibraryBrowser`) et les fichiers derrière
/// « Parcourir… », dans son en-tête. La bibliothèque ne s'ouvre plus en seconde
/// feuille par-dessus celle-ci. La transcription on-device, le sélecteur de
/// locale et le flux de publication restent propres à ce composer.
struct AudioPostComposerView: View {
    /// Duration (ms) feeds `ReelComposition`'s 3-second qualification floor —
    /// without it the composer couldn't tell a short clip from a long one.
    let onPublish: (URL, String, Int, MobileTranscriptionPayload?) -> Void
    /// Publication d'un son EMPRUNTÉ à la bibliothèque : aucun fichier à
    /// uploader — le parent publie un post/réel dont la piste référence
    /// `sound.id` (voir `FeedView+Attachments.publishBorrowedSoundPost`).
    /// Publication d'un son EMPRUNTÉ, **avec son rognage** (#4657).
    ///
    /// L'intervalle est `nil` quand rien n'a été rogné. Il ne voyage PAS comme
    /// un fichier : un son de la bibliothèque garde son `soundId`, et son
    /// rognage se porte par `sourceStart`/`sourceEnd` sur l'objet audio — le
    /// crédit de son auteur survit au découpage, ce qu'un ré-upload aurait
    /// détruit.
    let onPublishBorrowed: (APISound, ClosedRange<TimeInterval>?) -> Void
    /// **Le PLACEMENT du son** (#4657) — en fond ou au premier plan.
    ///
    /// `nil` ⇒ l'hôte n'a qu'une destination et n'offre donc pas le choix : la
    /// section ne se monte pas. C'est ce qui permet à cette vue de servir
    /// l'entrée « Vocal » ET l'entrée « Ajouter un son » sans que la seconde
    /// hérite d'un contrôle sans effet chez la première.
    var placement: Binding<ComposerAudioRole>? = nil
    /// **Ce que « premier plan » DEVIENT chez l'hôte** (#4722) — pièce jointe
    /// sous le texte d'un post, puce posée sur une scène. Cette vue ne le
    /// décide pas : elle le reçoit pour NOMMER juste, un interrupteur qui décrit
    /// ce que son option fait ailleurs étant vérifiable ET faux.
    var foregroundDestination: ComposerSoundDestination = .contentCard
    /// **Un son DÉJÀ acquis, à rogner** (#4657).
    ///
    /// C'est ce qui rend cette vue réutilisable partout où l'on doit rogner :
    /// l'appelant qui tient déjà un fichier n'a pas à passer par la capture. La
    /// vue s'ouvre alors directement sur l'aperçu, ses poignées et son
    /// placement.
    var initialAudio: ExistingAudio? = nil
    /// **Supprimer le son qu'on ÉDITE.** `nil` ⇒ la feuille crée, elle n'édite
    /// pas : le bouton ne se monte pas du tout (voir `+Deletion`).
    var onDelete: (() -> Void)? = nil
    /// La transcription est-elle OFFERTE ? Un rognage pur ne transcrit pas — et
    /// monter le sélecteur de langue d'une transcription qui n'aura pas lieu
    /// serait un contrôle sans effet.
    var offersTranscription: Bool = true
    /// Le titre de l'écran. « Création audio » par défaut ; un appelant qui ne
    /// fait que rogner dit ce qu'il fait.
    var title: String = String(localized: "composer.audio.title",
                               defaultValue: "Création audio", bundle: .main)
    /// **Le schéma IMPOSÉ par l'hôte** — le compositeur, sombre en permanence,
    /// y passe `.dark`. `nil` ⇒ la feuille suit le thème de l'app, comme dans
    /// le fil. L'imposer ne touche jamais au thème global : la feuille se
    /// peint avec sa propre palette et ne resynchronise plus rien.
    var appearance: ColorScheme? = nil

    /// Une piste déjà acquise, remise à la vue pour être rognée.
    struct ExistingAudio {
        let url: URL
        let duration: TimeInterval
        let mimeType: String
        /// Le texte DÉJÀ écrit pour cette piste. Sans lui, rouvrir un son
        /// affichait une feuille muette sur une transcription qui existait.
        let transcription: MobileTranscriptionPayload?

        init(url: URL, duration: TimeInterval, mimeType: String = "audio/mp4",
             transcription: MobileTranscriptionPayload? = nil) {
            self.url = url
            self.duration = duration
            self.mimeType = mimeType
            self.transcription = transcription
        }
    }

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss
    @Environment(\.meeshySheetClose) private var hostClose
    @Environment(\.themePalette) private var injectedPalette
    var theme: ThemePalette {
        appearance.map(ThemePalette.init(colorScheme:))
            ?? ThemePalette.resolved(injected: injectedPalette, colorScheme: colorScheme)
    }
    @StateObject private var audioRecorder = AudioRecorderManager()

    @State var transcription: OnDeviceTranscription?
    @State var transcriptionError: String?
    @State var recordedURL: URL?
    @State var recordedDuration: TimeInterval = 0
    @State var recordedMimeType = "audio/mp4"
    @State var borrowedSound: APISound?
    @State var phase: ComposerPhase = .idle
    @State var selectedLocale: Locale = AudioPostComposerView.initialLocale()
    @State var showLanguagePicker = false
    @State private var showAudioImporter = false
    /// Du choix d'un fichier à sa copie : l'anneau tient la place du dossier (#26812).
    @State private var isImportingAudio = false
    /// L'intervalle CONSERVÉ de la piste (#4657). Il vaut la piste entière tant
    /// que l'auteur n'a pas touché une poignée — la sélection par défaut est
    /// « tout », jamais un rognage qu'on n'a pas demandé.
    @State var trimRange: ClosedRange<TimeInterval> = 0...0
    /// L'éditeur de transcription manuelle — le repli « Rédiger » (#4657).
    @State var showManualTranscription = false
    /// La suppression se CONFIRME : un son enregistré est unique, et un doigt
    /// posé de travers ne doit pas l'effacer.
    @State var showDeleteConfirmation = false
    /// **Et « Refaire » aussi** (#4702). Il DÉTRUIT le fichier
    /// (`resetToIdle` appelle `removeItem`), et la moitié basse de la bande de
    /// rognage tombe dessus : mesuré au simulateur, un doigt qui vise la
    /// poignée gauche perd la prise, son rognage et sa description.
    @State var showRedoConfirmation = false
    @State private var isExportingTrim = false
    /// **Où en est le rapatriement de la piste** (#4667). `direct` pour un
    /// enregistrement ou un import — leur fichier est déjà là.
    @State var acquisition: AudioTrackAcquisition = .direct
    /// Le son emprunté que « Réessayer » relance. Distinct de `borrowedSound`,
    /// qui reste posé pendant l'échec : celui-ci dit ce qu'il faut RETENTER.
    @State private var pendingBorrowedDownload: APISound?

    enum ComposerPhase {
        case idle, recording, transcribing, preview
    }

    // Washes sombres intentionnels — pas de token MeeshyColors equivalent
    private let darkCanvasTop = MeeshyColors.surfaceDarkDeep
    private let darkCanvasBase = MeeshyColors.surfaceDarkRaised

    var isDark: Bool { theme.isDark }

    // MARK: - Body

    var body: some View {
        NavigationStack {
            ZStack {
                background

                ScrollView(.vertical, showsIndicators: false) {
                    VStack(spacing: MeeshySpacing.xxl) {
                        if phase == .idle || phase == .recording {
                            // « Créer un son » EN TÊTE (#23057) : la capture est
                            // la surface principale de la page, la bibliothèque
                            // et les fichiers viennent ensuite.
                            //
                            // LA feuille unifiée d'enregistrement (partagée avec
                            // le composer de story) : record/stop/cancel,
                            // waveform live, durée sans plafond. La strip de
                            // langue est masquée — ce composer possède son propre
                            // sélecteur de locale de transcription, plus riche
                            // (disponibilité on-device + picker complet).
                            AudioRecorderSheet(
                                recorder: audioRecorder,
                                preferredLanguage: Self.shortDisplayName(for: selectedLocale).lowercased(),
                                showsLanguageStrip: false,
                                onRecordComplete: { url, _ in
                                    acceptRecording(url: url, mimeType: "audio/mp4")
                                }
                            )
                            // Rétréci: ce carré
                            // porte UN bouton et un compteur ; la place qu'il
                            // prenait est celle dont le placement et le rognage
                            // ont besoin, plus bas.
                            .frame(minHeight: 220)
                            if phase == .idle {
                                soundLibrary
                            }
                        } else {
                            AudioPostStatusCard(
                                phase: phase,
                                borrowedSound: borrowedSound, recordedURL: recordedURL, mimeType: recordedMimeType,
                                isDark: isDark,
                                formattedDuration: formattedDuration,
                                spokenDuration: spokenDuration
                            )
                        }
                        // **Le placement suit immédiatement le carré du son**
                        // c'est la décision qui
                        // dit ce que la publication DEVIENT, et elle se prend en
                        // regardant ce qu'on vient d'enregistrer — pas en bas
                        // d'un écran qu'il faut faire défiler.
                        if let placement, recordedURL != nil || borrowedSound != nil {
                            AudioPostPlacementSection(
                                placement: placement,
                                isBorrowed: borrowedSound != nil,
                                foregroundDestination: foregroundDestination
                            )
                        }
                        if offersTranscription {
                            languageSelector
                        }
                        contentPanel
                        AudioPostTrimZone(
                            acquisition: acquisition,
                            recordedURL: recordedURL,
                            recordedDuration: recordedDuration,
                            trimRange: $trimRange,
                            onRetry: retryBorrowedDownload
                        )
                        // `safeAreaInset` ci-dessous retranche la hauteur RÉELLE
                        // de la barre, mesurée par SwiftUI — jamais un nombre
                        // écrit à la main, qui mentirait au premier changement de
                        // Dynamic Type. Ce ressort n'est donc PAS une réserve de
                        // hauteur : c'est la RESPIRATION entre le dernier bloc et
                        // la barre.
                        //
                        // Portée de `md` à `xxl` (#4676) : mesuré à l'écran, les
                        // pilules « Refaire » / « Ajouter » venaient au contact
                        // des poignées de rognage et rognaient leur arrondi bas.
                        // L'inset réservait bien la place — il ne laissait aucun
                        // air, et un contrôle collé à un autre se lit comme un
                        // recouvrement.
                        Color.clear.frame(height: MeeshySpacing.xxl)
                    }
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.top, MeeshySpacing.lg)
                }
                .fileImporter(isPresented: $showAudioImporter,
                              allowedContentTypes: [.audio]) { result in
                    if case .success(let url) = result {
                        Task { await importAudioFile(from: url) }
                    }
                }
                // **La barre d'action RÉSERVE sa place, sur le DÉFILEMENT**
                // (#4657). En overlay dans le `ZStack`, elle recouvrait le
                // dernier bloc dès que le contenu ne défilait pas — un ressort
                // au bas du défilement ne réserve rien quand il n'y a rien à
                // faire défiler.
                //
                // Et l'inset se pose ICI, pas sur le `ZStack` : posé sur le
                // conteneur, il en emportait la LARGEUR avec lui et tout le
                // contenu se décalait, bords gauche et droit rognés — mesuré à
                // l'écran, pas déduit.
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    // La confirmation se monte sur la BARRE, pas sur le bouton :
                    // `actionBar` change de branche avec `phase`, et une feuille
                    // attachée à une branche disparaît avec elle (#4697).
                    redoConfirmation(actionBar)
                        .padding(.horizontal, MeeshySpacing.xl)
                        .padding(.top, MeeshySpacing.md)
                        .padding(.bottom, MeeshySpacing.lg)
                        .background(alignment: .top) { actionBarBackdrop }
                }

            }
            .task { adopterAudioInitial() }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarColorScheme(appearance, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) {
                        cancelAndDismiss()
                    }
                    .foregroundColor(theme.textSecondary)
                }
                ToolbarItem(placement: .destructiveAction) { deleteButton }
            }
        }
        .adaptiveOnChange(of: audioRecorder.isRecording) { _, isRecording in
            // La feuille unifiée possède le flux record/stop ; le composer ne
            // fait que suivre pour griser son sélecteur de langue.
            if phase == .idle || phase == .recording {
                phase = isRecording ? .recording : .idle
            }
        }
        .adaptiveOnChange(of: colorScheme) { _, newScheme in
            guard appearance == nil else { return }
            ThemeManager.shared.syncWithSystem(newScheme)
        }
        .environment(\.colorScheme, appearance ?? colorScheme)
        .environment(\.themePalette, theme)
        .onDisappear {
            // Swipe-down interactif de la sheet : contourne le bouton Annuler
            // (`cancelAndDismiss`). On coupe micro + transcription — idempotent,
            // et on ne supprime PAS le fichier : le chemin publish vient de le
            // remettre au parent pour upload.
            if audioRecorder.isRecording {
                audioRecorder.cancelRecording()
            }
            if EdgeTranscriptionService.shared.isTranscribing {
                EdgeTranscriptionService.shared.cancel()
            }
        }
    }

    // MARK: - Background

    private var backgroundBaseColor: Color {
        isDark ? darkCanvasBase : MeeshyColors.indigo50
    }

    private var background: some View {
        LinearGradient(
            colors: isDark
                ? [darkCanvasTop, darkCanvasBase, MeeshyColors.indigo950.opacity(MeeshyOpacity.intense)]
                : [MeeshyColors.indigo50, MeeshyColors.indigo100, MeeshyColors.indigo200.opacity(MeeshyOpacity.strong)],
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
        .ignoresSafeArea()
    }

    // MARK: - Action Bar

    /// **Un fond PLEIN sous la barre** : un dégradé qui partait du transparent
    /// laissait le crédit et les langues défiler SOUS « Refaire », lisibles à
    /// travers. Le fondu se pose AU-DESSUS de la barre, jamais derrière elle.
    private var actionBarBackdrop: some View {
        backgroundBaseColor
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .top) {
                LinearGradient(colors: [Color.clear, backgroundBaseColor], startPoint: .top, endPoint: .bottom)
                    .frame(height: MeeshySpacing.xl)
                    .offset(y: -MeeshySpacing.xl)
                    .allowsHitTesting(false)
            }
    }

    @ViewBuilder
    private var actionBar: some View {
        switch phase {
        case .preview:
            HStack(spacing: MeeshySpacing.md) {
                Button(action: demanderRefaire) {
                    Label(
                        String(localized: "common.redo", defaultValue: "Refaire"),
                        systemImage: "arrow.counterclockwise"
                    )
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(theme.textPrimary)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.vertical, MeeshySpacing.mdPlus)
                    .background(
                        Capsule()
                            .fill(.ultraThinMaterial)
                            .overlay(
                                Capsule()
                                    .stroke(MeeshyColors.indigo300.opacity(0.4), lineWidth: 1)
                            )
                    )
                }

                // **« Ajouter », pas « Publier »**. Cette feuille ne publie rien: elle remet un son
                // au composer, qui publiera plus tard. Un bouton qui dit
                // « Publier » promet un envoi que le tap ne déclenche pas — et
                // c'est le genre de promesse qui fait fermer l'app en croyant
                // avoir posté.
                // **Il ATTEND la piste** (#4667). Valider pendant le
                // rapatriement posait le son ENTIER : `needsExport` refuse de
                // découper une durée encore nulle, donc les poignées — que
                // l'auteur n'a pas encore pu bouger — n'auraient rien changé.
                // Un bouton grisé pendant deux secondes dit ce qui se passe ;
                // un bouton qui répond en ignorant l'intention ne le dit pas.
                let attend = acquisition != .direct
                Button(action: publish) {
                    Text(String(localized: "composer.audio.confirm",
                                defaultValue: "Ajouter", bundle: .main))
                        .font(.callout.weight(.bold))
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, MeeshySpacing.mdPlus)
                        .background(
                            Capsule()
                                .fill(MeeshyColors.brandGradient)
                                .shadow(color: MeeshyColors.indigo500.opacity(0.4), radius: 12, y: 4)
                        )
                        .opacity(attend ? 0.5 : 1)
                }
                .disabled(attend)
            }
        case .transcribing:
            Button(action: cancelTranscription) {
                Label(
                    String(localized: "composer.audio.transcription.cancel", defaultValue: "Annuler la transcription"),
                    systemImage: "xmark.circle.fill"
                )
                .font(.subheadline.weight(.semibold))
                .foregroundColor(MeeshyColors.error)
                .frame(maxWidth: .infinity)
                .padding(.vertical, MeeshySpacing.mdPlus)
                .background(
                    Capsule()
                        .fill(.ultraThinMaterial)
                        .overlay(
                            Capsule().stroke(MeeshyColors.error.opacity(0.4), lineWidth: 1)
                        )
                )
            }
        case .idle, .recording:
            // Le bouton record vit dans la feuille unifiée — plus de doublon.
            EmptyView()
        }
    }

    // MARK: - Helpers

    /// **La bibliothèque, SUR la page** (#23057) — plus une seconde feuille
    /// par-dessus celle-ci. Choisir un son l'adopte ici même : la page passe à
    /// son aperçu, son placement et son rognage, sans navigation.
    ///
    /// « Parcourir… » vit dans l'en-tête de la bibliothèque : les fichiers sont
    /// la troisième source, et l'en-tête les garde joignables quelle que soit
    /// la longueur de la liste qui se charge sous lui.
    private var soundLibrary: some View {
        SoundLibraryBrowser(onPick: { sound in adopterSonEmprunte(sound) }) {
            Button { showAudioImporter = true } label: {
                Label {
                    Text(String(localized: "composer.files.browse", defaultValue: "Parcourir…", bundle: .main))
                } icon: {
                    if isImportingAudio {
                        MeeshyProgressRing(progress: nil, label: nil, diameter: MeeshyIconSize.xl)
                    } else {
                        Image(systemName: "folder")
                    }
                }
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(theme.textSecondary)
            .disabled(isImportingAudio)
            .accessibilityValue(isImportingAudio ? AttachmentPreparationStage.loading.spokenLabel : "")
        }
    }

    private static func initialLocale() -> Locale {
        let user = AuthManager.shared.currentUser
        if let lang = user?.systemLanguage {
            return EdgeTranscriptionService.normalizedLocale(for: Locale(identifier: lang))
        }
        if let kbd = UITextInputMode.activeInputModes.first?.primaryLanguage {
            return EdgeTranscriptionService.normalizedLocale(
                for: Locale(identifier: String(kbd.prefix(2)))
            )
        }
        return Locale(identifier: "fr-FR")
    }

    private var elapsedSeconds: TimeInterval {
        borrowedSound?.durationSeconds ?? recordedDuration
    }

    private var formattedDuration: String {
        MediaFormat.duration(elapsedSeconds)
    }

    /// Ce que VoiceOver ENTEND — « 34 secondes », jamais l'horloge « 0:34 »,
    /// que le synthétiseur lirait comme une heure.
    private var spokenDuration: String {
        MediaFormat.duration(elapsedSeconds, style: .spoken)
    }

    /// Entrée UNIQUE des fichiers audio propres — enregistrement (feuille
    /// unifiée) comme import Fichiers : durée native lue de l'asset (même
    /// méthode que le composer de story), puis transcription on-device.
    /// **Adopter un son déjà acquis** — l'entrée « je viens juste rogner ».
    ///
    /// Elle ne transcrit pas : l'appelant qui remet une piste l'a déjà, et lui
    /// faire repayer une reconnaissance vocale qu'il n'a pas demandée serait du
    /// travail chaud pour rien. Elle ne s'exécute qu'UNE fois — `phase` sort de
    /// `.idle` et la garde tombe, ce qui la rend sûre sous un `task` que SwiftUI
    /// peut rejouer.
    private func adopterAudioInitial() {
        guard let initialAudio, phase == .idle, recordedURL == nil else { return }
        acquisition = .direct
        recordedURL = initialAudio.url
        recordedMimeType = initialAudio.mimeType
        recordedDuration = initialAudio.duration
        trimRange = 0...max(0.001, initialAudio.duration)
        transcription = Self.adopt(initialAudio.transcription)
        phase = .preview
    }

    /// **Rapatrier un son de la bibliothèque pour le rendre ROGNABLE**
    ///
    /// Le rognage se règle à l'oreille : il faut ENTENDRE le segment qu'on
    /// délimite, et une bande dessinée depuis `sound.waveform` sans fichier
    /// derrière ne se joue pas. On copie donc la piste dans le dossier
    /// temporaire — la même matière que pour un enregistrement ou un import,
    /// donc le MÊME composant sans cas particulier.
    ///
    /// Ce fichier ne PART jamais : il ne sert qu'à écouter et à viser. Ce qui
    /// voyage à la publication reste le `soundId` et l'intervalle
    /// (`sourceStart`/`sourceEnd`), qui préservent le crédit de l'auteur.
    ///
    /// Un échec de téléchargement n'est pas fatal : la vue retombe sur ce
    /// qu'elle faisait avant — le son est adopté, non rognable — plutôt que de
    /// refuser un emprunt qui marchait.
    private func adopterSonEmprunte(_ sound: APISound) {
        borrowedSound = sound
        // Le premier plan lui est refusé : le laisser SÉLECTIONNÉ afficherait
        // un choix que la publication ne peut pas honorer.
        if placement?.wrappedValue == .foreground { placement?.wrappedValue = .background }
        recordedURL = nil
        transcription = nil
        transcriptionError = nil
        phase = .preview
        let duree = sound.durationSeconds ?? 0
        recordedDuration = duree
        trimRange = 0...max(0.001, duree)

        rapatrier(sound)
    }

    /// **Le rapatriement, et ses trois issues NOMMÉES** (#4667).
    ///
    /// Il n'en avait qu'une avant : un `return` muet, servi aussi bien pour une
    /// URL irrésolue que pour un réseau coupé ou un fichier vide. L'écran
    /// affichait alors ce qu'il affiche quand il n'y a rien à rogner — et le
    /// porteur en a conclu, à raison, que le rognage ne marchait pas.
    ///
    /// Ce fichier ne PART jamais : il ne sert qu'à écouter et à viser. Ce qui
    /// voyage à la publication reste le `soundId` et l'intervalle
    /// (`sourceStart`/`sourceEnd`), qui préservent le crédit de l'auteur.
    private func rapatrier(_ sound: APISound) {
        pendingBorrowedDownload = sound
        guard let distante = MeeshyConfig.resolveMediaURL(sound.fileUrl) else {
            acquisition = .failed
            return
        }
        acquisition = .loading
        Task {
            guard let (transit, _) = try? await URLSession.shared.download(from: distante) else {
                acquisition = .failed
                return
            }
            let extension_ = distante.pathExtension.isEmpty ? "m4a" : distante.pathExtension
            let locale = FileManager.default.temporaryDirectory
                .appendingPathComponent("meeshy-borrowed-\(sound.id).\(extension_)")
            try? FileManager.default.removeItem(at: locale)
            try? FileManager.default.moveItem(at: transit, to: locale)
            guard let taille = (try? FileManager.default.attributesOfItem(atPath: locale.path))?[.size] as? Int,
                  taille > 0 else {
                acquisition = .failed
                return
            }
            // **L'auteur a pu changer de son pendant le téléchargement.**
            // Écrire la piste d'un son qu'il ne regarde plus lui ferait rogner
            // le mauvais extrait, sans que rien ne le dise.
            guard borrowedSound?.id == sound.id else { return }
            recordedURL = locale
            recordedMimeType = Self.mimeType(forExtension: extension_)
            if let secondes = try? await AVURLAsset(url: locale).load(.duration).seconds,
               secondes.isFinite, secondes > 0 {
                recordedDuration = secondes
                trimRange = 0...secondes
            }
            acquisition = .direct
        }
    }

    /// « Réessayer » relance le MÊME son — celui que l'échec a retenu.
    private func retryBorrowedDownload() {
        guard let sound = pendingBorrowedDownload else { return }
        rapatrier(sound)
    }

    private func acceptRecording(url: URL, mimeType: String) {
        transcription = nil
        transcriptionError = nil
        borrowedSound = nil
        // Un enregistrement n'a rien à rapatrier : son fichier vient d'être
        // écrit. Sans cette remise à zéro, l'échec d'un emprunt PRÉCÉDENT
        // masquerait les poignées d'une piste pourtant présente.
        pendingBorrowedDownload = nil
        acquisition = .direct
        recordedURL = url
        recordedMimeType = mimeType
        recordedDuration = audioRecorder.duration
        // La sélection par défaut est la piste ENTIÈRE : un rognage qu'on n'a
        // pas demandé serait une perte silencieuse (#4657).
        trimRange = 0...max(0.001, audioRecorder.duration)
        phase = .transcribing
        Task {
            if let seconds = try? await AVURLAsset(url: url).load(.duration).seconds,
               seconds.isFinite, seconds > 0 {
                recordedDuration = seconds
                trimRange = 0...seconds
            }
            runTranscription(url: url)
        }
    }

    /// Import depuis Fichiers : copie locale (l'URL security-scoped du picker
    /// ne survit pas à la feuille), MIME dérivé de l'extension. La copie se fait
    /// hors du fil principal, et n'écrase pas une prise commencée entre-temps.
    private func importAudioFile(from pickedURL: URL) async {
        isImportingAudio = true
        defer { isImportingAudio = false }
        let accessing = pickedURL.startAccessingSecurityScopedResource()
        defer { if accessing { pickedURL.stopAccessingSecurityScopedResource() } }
        let localURL = Self.importedCopyURL(of: pickedURL)
        try? FileManager.default.removeItem(at: localURL)
        let copied = await ComposerPhotoLibraryStaging.copy(pickedURL, to: localURL)
        guard phase == .idle else {
            try? FileManager.default.removeItem(at: localURL)
            return
        }
        guard copied else {
            transcriptionError = String(localized: "composer.audio.import.error", defaultValue: "Import du fichier audio impossible")
            phase = .preview
            return
        }
        acceptRecording(url: localURL, mimeType: Self.mimeType(forExtension: localURL.pathExtension))
        HapticFeedback.light()
    }

    /// La copie porte le nom choisi : c'est lui que la file relit pour le
    /// serveur (#11166). Sans extension, le fichier passe pour un m4a.
    static func importedCopyURL(of pickedURL: URL) -> URL {
        let name = pickedURL.lastPathComponent
        let chosenName = pickedURL.pathExtension.isEmpty ? name + ".m4a" : name
        return FileManager.default.temporaryDirectory
            .appendingPathComponent(ImportedCopyName.copyName(of: chosenName, through: .composerSound))
    }

    private static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "aac": return "audio/aac"
        case "ogg", "oga": return "audio/ogg"
        default: return "audio/mp4"
        }
    }

    func retryTranscription() {
        guard let url = recordedURL else { return }
        transcriptionError = nil
        phase = .transcribing
        runTranscription(url: url)
    }

    func runTranscription(url: URL) {
        Task {
            do {
                let result = try await EdgeTranscriptionService.shared.transcribe(
                    audioURL: url,
                    locale: selectedLocale
                )
                transcription = result
                transcriptionError = nil
                phase = .preview
            } catch let error as EdgeTranscriptionError {
                transcriptionError = error.errorDescription
                phase = .preview
            } catch {
                transcriptionError = error.localizedDescription
                phase = .preview
            }
        }
    }

    func cancelTranscription() {
        EdgeTranscriptionService.shared.cancel()
        transcriptionError = String(
            localized: "composer.audio.transcription.cancelled", defaultValue: "Transcription annulée"
        )
        phase = .preview
    }

    func resetToIdle() {
        audioRecorder.cancelRecording()
        if let url = recordedURL {
            try? FileManager.default.removeItem(at: url)
        }
        recordedURL = nil
        borrowedSound = nil
        transcription = nil
        transcriptionError = nil
        // Sans cette remise à zéro, un échec de rapatriement survivrait à
        // « Refaire » et masquerait les poignées de l'enregistrement suivant.
        pendingBorrowedDownload = nil
        acquisition = .direct
        phase = .idle
    }

    private func cancelAndDismiss() {
        if audioRecorder.isRecording {
            audioRecorder.cancelRecording()
        }
        if EdgeTranscriptionService.shared.isTranscribing {
            EdgeTranscriptionService.shared.cancel()
        }
        if let url = recordedURL {
            try? FileManager.default.removeItem(at: url)
        }
        MeeshySheetClose.perform(host: hostClose, system: { dismiss() })
    }

    /// **Publier applique le ROGNAGE.**
    ///
    /// Sans cette étape, les poignées seraient un contrôle inerte : l'auteur
    /// déplace deux bornes, voit la sélection changer, et publie la piste
    /// entière. `AudioSegmentExporter` rend l'URL d'origine quand rien n'est
    /// rogné — ne pas ré-encoder pour rien n'est pas une optimisation, c'est ce
    /// qui empêche la durée annoncée de bouger de quelques trames.
    ///
    /// Une découpe NÉCESSAIRE qui échoue fait renoncer : publier la piste
    /// entière ne serait pas ce que l'auteur a demandé, et rien à l'écran ne le
    /// lui dirait.
    private func publish() {
        if let borrowedSound {
            // Rogné ou non : c'est `needsExport` qui tranche, la même règle que
            // pour un fichier local. `nil` ⇒ le son part entier, comme avant.
            let rogne = AudioSegmentExporter.needsExport(range: trimRange, fullDuration: recordedDuration)
            onPublishBorrowed(borrowedSound, rogne ? trimRange : nil)
            return
        }
        guard let url = recordedURL, !isExportingTrim else { return }
        let payload = transcription.map { buildPayload($0) }
        let intervalle = trimRange
        let dureeTotale = recordedDuration

        guard AudioSegmentExporter.needsExport(range: intervalle, fullDuration: dureeTotale) else {
            onPublish(url, recordedMimeType, Int(dureeTotale * 1000), payload)
            return
        }

        isExportingTrim = true
        Task {
            let decoupee = await AudioSegmentExporter.export(
                url: url, range: intervalle, fullDuration: dureeTotale
            )
            isExportingTrim = false
            guard let decoupee else {
                transcriptionError = String(localized: "composer.audio.trim.error",
                                            defaultValue: "Le rognage a échoué", bundle: .main)
                return
            }
            let dureeRognee = intervalle.upperBound - intervalle.lowerBound
            onPublish(Self.keepingChosenName(decoupee, of: url), "audio/mp4", Int(dureeRognee * 1000), payload)
        }
    }

    /// Un fichier importé puis ROGNÉ reste le fichier choisi : la découpe reprend son nom (#21810). Sans lui, la
    /// publication le prendrait pour une prise du micro. Une prise garde le nom de sa découpe.
    static func keepingChosenName(_ trimmed: URL, of source: URL) -> URL {
        guard let chosen = ImportedCopyName.chosenName(in: source.lastPathComponent) else { return trimmed }
        let stem = (chosen as NSString).deletingPathExtension
        let named = trimmed.deletingLastPathComponent()
            .appendingPathComponent(ImportedCopyName.copyName(of: "\(stem).\(trimmed.pathExtension)", through: .composerSound))
        guard (try? FileManager.default.moveItem(at: trimmed, to: named)) != nil else { return trimmed }
        return named
    }

    func buildPayload(_ t: OnDeviceTranscription) -> MobileTranscriptionPayload {
        let segments = t.segments.map { seg in
            MobileTranscriptionSegment(
                text: seg.text,
                start: seg.timestamp,
                end: seg.timestamp + seg.duration
            )
        }
        return MobileTranscriptionPayload(
            text: t.text,
            language: t.language,
            confidence: t.confidence,
            segments: segments
        )
    }
}
