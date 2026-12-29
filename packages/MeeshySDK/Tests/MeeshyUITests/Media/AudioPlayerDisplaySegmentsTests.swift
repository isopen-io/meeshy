import Testing
@testable import MeeshyUI
@testable import MeeshySDK

@Suite("AudioPlayerView.resolveDisplaySegments")
struct AudioPlayerDisplaySegmentsTests {

    private func makeTranscription(text: String, segments: [MessageTranscriptionSegment], durationMs: Int) -> MessageTranscription {
        MessageTranscription(attachmentId: "att_1", text: text, language: "fr",
                             confidence: 0.9, durationMs: durationMs, segments: segments)
    }

    private func makeTranslatedAudio(lang: String, transcription: String, segments: [MessageTranscriptionSegment]) -> MessageTranslatedAudio {
        MessageTranslatedAudio(id: "ta_1", attachmentId: "att_1", targetLanguage: lang,
                               url: "https://x/a.mp3", transcription: transcription,
                               durationMs: 1800, format: "mp3", cloned: false,
                               quality: 0.8, ttsModel: "chatterbox", segments: segments)
    }

    @Test("original branch: empty segments + non-empty text -> one synthesized segment")
    func test_resolveDisplaySegments_originalEmptySegments_synthesizesOne() {
        let stubSegments = [
            MessageTranscriptionSegment(text: "", startTime: 0, endTime: 0),
            MessageTranscriptionSegment(text: "", startTime: 0, endTime: 0),
        ]
        let transcription = makeTranscription(text: "bonjour le monde", segments: stubSegments, durationMs: 1600)
        let result = AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: "orig", transcription: transcription, translatedAudios: [])
        #expect(result.count == 1)
        #expect(result.first?.text == "bonjour le monde")
        #expect(result.first?.endTime == 1.6)
    }

    @Test("translated branch: empty segments + non-empty translated.transcription -> one synthesized segment")
    func test_resolveDisplaySegments_translatedEmptySegments_synthesizesOne() {
        let stubSegments = [MessageTranscriptionSegment(text: "", startTime: 0, endTime: 0)]
        let translated = makeTranslatedAudio(lang: "en", transcription: "hello world", segments: stubSegments)
        let transcription = makeTranscription(text: "bonjour le monde",
            segments: [MessageTranscriptionSegment(text: "bonjour le monde", startTime: 0, endTime: 1.6)],
            durationMs: 1600)
        let result = AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: "en", transcription: transcription, translatedAudios: [translated])
        #expect(result.count == 1)
        #expect(result.first?.text == "hello world")
    }

    @Test("translated branch: non-empty segments are used directly")
    func test_resolveDisplaySegments_translatedRealSegments_usesThem() {
        let realSegments = [
            MessageTranscriptionSegment(text: "hello", startTime: 0, endTime: 0.8),
            MessageTranscriptionSegment(text: "world", startTime: 0.8, endTime: 1.8),
        ]
        let translated = makeTranslatedAudio(lang: "en", transcription: "hello world", segments: realSegments)
        let transcription = makeTranscription(text: "bonjour",
            segments: [MessageTranscriptionSegment(text: "bonjour", startTime: 0, endTime: 1)],
            durationMs: 1000)
        let result = AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: "en", transcription: transcription, translatedAudios: [translated])
        #expect(result.map(\.text) == ["hello", "world"])
    }

    @Test("original branch: non-empty segments are used directly")
    func test_resolveDisplaySegments_originalRealSegments_usesThem() {
        let realSegments = [MessageTranscriptionSegment(text: "bonjour", startTime: 0, endTime: 1)]
        let transcription = makeTranscription(text: "bonjour", segments: realSegments, durationMs: 1000)
        let result = AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: "orig", transcription: transcription, translatedAudios: [])
        #expect(result.map(\.text) == ["bonjour"])
    }

    @Test("no transcription, orig selected -> empty")
    func test_resolveDisplaySegments_noTranscription_returnsEmpty() {
        let result = AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: "orig", transcription: nil, translatedAudios: [])
        #expect(result.isEmpty)
    }
}

// MARK: - Ce qui se lit d'une transcription repliée (#26780)

/// La coupe elle-même est une loi partagée par les trois apps (`VoiceTranscriptLaw.fold`, éprouvée par ses vecteurs).
/// Ici, ce que le lecteur en fait : le karaoké surligne des SEGMENTS, donc un texte coupé garde son rang et ses bornes.
@Suite("AudioPlayerView.excerpt")
struct AudioPlayerTranscriptExcerptTests {

    private func seg(_ text: String, from: Double = 0, to: Double = 1) -> TranscriptionDisplaySegment {
        TranscriptionDisplaySegment(text: text, startTime: from, endTime: to, speakerId: "s1", speakerColor: "08D9D6")
    }

    private func folded(_ segments: [TranscriptionDisplaySegment]) -> [TranscriptionDisplaySegment] {
        AudioPlayerView.excerpt(of: segments, showing: VoiceTranscriptLaw.fold(segments.map(\.text)).shown)
    }

    @Test("courte : la transcription passe intacte")
    func test_aShortTranscriptIsUntouched() {
        let segments = [seg("bonjour tout"), seg("le monde")]
        #expect(folded(segments).map(\.text) == ["bonjour tout", "le monde"])
    }

    @Test("longue : un segment par mot, l'ellipse sur le dernier gardé, et ce qui se lit est bien un début")
    func test_aLongTranscriptKeepsItsBeginning() {
        let segments = (1...100).map { seg("mot\($0)", from: Double($0), to: Double($0) + 1) }
        let shown = folded(segments)
        #expect(shown.count < segments.count)
        #expect(shown.last?.text.hasSuffix("…") == true)
        #expect(shown.dropLast().map(\.text) == segments.prefix(shown.count - 1).map(\.text))
    }

    @Test("le segment coupé garde son rang, ses bornes et son locuteur : le karaoké et le toucher s'y ancrent")
    func test_theCutSegmentKeepsItsAnchors() {
        let long = Array(repeating: "mot", count: 100).joined(separator: " ")
        let shown = folded([seg("un début", from: 0, to: 1.5), seg(long, from: 1.5, to: 42.25)])
        #expect(shown.count == 2)
        #expect(shown[1].text.hasSuffix("…"))
        #expect(shown[1].text.count < long.count)
        #expect(shown[1].startTime == 1.5)
        #expect(shown[1].endTime == 42.25)
        #expect(shown[1].speakerId == "s1")
    }
}

/// Le repli vit dans le PLAN de tenue (#26780) : la bulle et la rangée plate déplient sur place, au même endroit. La
/// rangée plate coupait à trente mots et renvoyait au plein écran sans le dire.
@Suite("AudioPlayerChromePlan.foldsTranscription")
struct AudioPlayerChromeFoldTests {

    @Test("la carte et la rangée plate complète se replient et se déplient")
    func test_cardAndFocusedFlatRow_fold() {
        #expect(AudioPlayerChromePlan.plan(for: .card).foldsTranscription)
        #expect(AudioPlayerChromePlan.plan(for: .card).unframed().foldsTranscription)
        #expect(AudioPlayerChromePlan.plan(for: .flatFocused).foldsTranscription)
        #expect(AudioPlayerChromePlan.plan(for: .flatFocused).flatTranscriptionLineLimit == nil)
    }

    @Test("la tenue minimale garde sa citation à 2 lignes : rien à déplier")
    func test_flatMinimal_keepsItsQuote() {
        #expect(!AudioPlayerChromePlan.plan(for: .flatMinimal).foldsTranscription)
        #expect(AudioPlayerChromePlan.plan(for: .flatMinimal).flatTranscriptionLineLimit == 2)
    }

    @Test("une note d'avancement ne montre pas de texte, donc rien à déplier")
    func test_progressOnly_neverFolds() {
        #expect(!AudioPlayerChromePlan.plan(for: .card).progressOnly().foldsTranscription)
        #expect(!AudioPlayerChromePlan.plan(for: .flatFocused).progressOnly().foldsTranscription)
    }
}
