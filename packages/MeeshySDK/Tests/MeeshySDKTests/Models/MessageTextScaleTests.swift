import Testing
@testable import MeeshySDK

/// La taille du texte envoyé (#23152) : un palier de −2 à +4 rangé sur trois
/// bits libres de l'axe persistant (20 à 22), lu par les trois clients.
struct MessageTextScaleTests {

    @Test func aMessageWithoutStep_readsTheDefaultStep() {
        #expect(MessageEffectFlags([]).textScaleStep == 0)
        #expect(MessageEffectFlags([.glow, .ephemeral]).textScaleStep == 0)
    }

    @Test func everyStepSurvivesTheBitfield_andLeavesTheOtherEffectsAlone() {
        for step in MessageTextScale.steps {
            var flags: MessageEffectFlags = [.glow, .blurred]
            flags.textScaleStep = step
            #expect(flags.textScaleStep == step)
            #expect(flags.contains(.glow) && flags.contains(.blurred))
        }
    }

    @Test func settingTheDefaultStep_clearsTheThreeBits() {
        var flags: MessageEffectFlags = [.sparkle]
        flags.textScaleStep = 3
        flags.textScaleStep = 0
        #expect(flags == [.sparkle])
    }

    @Test func aStepOutOfBounds_isClamped() {
        var flags: MessageEffectFlags = []
        flags.textScaleStep = 9
        #expect(flags.textScaleStep == MessageTextScale.maxStep)
        flags.textScaleStep = -7
        #expect(flags.textScaleStep == MessageTextScale.minStep)
    }

    @Test func theReservedCode_readsAsTheDefaultStep() {
        #expect(MessageEffectFlags(rawValue: 0b111 << 20).textScaleStep == 0)
    }

    /// Le palier n'est pas un EFFET : seul, il n'arme ni pastille ni plan d'effet.
    @Test func aTextScaleAlone_isNotAnEffect() {
        var flags: MessageEffectFlags = []
        flags.textScaleStep = 2
        #expect(!flags.hasAnyEffect)
        #expect(!MessageEffects(flags: flags).hasAnyEffect)
        #expect(flags.effectCount == 0)
    }

    @Test func theFactor_growsWithTheStep_andIsOneByDefault() {
        #expect(MessageTextScale.factor(0) == 1)
        let factors = MessageTextScale.steps.map(MessageTextScale.factor)
        #expect(factors == factors.sorted())
        #expect(MessageTextScale.factor(-2) < 1 && MessageTextScale.factor(4) > 2)
    }

    /// Le geste : glisser vers le HAUT agrandit, vers le BAS réduit, un palier tous les `stepDistance` points.
    @Test func theDrag_mapsUpToBiggerAndDownToSmaller() {
        #expect(MessageTextScale.step(forVerticalTranslation: 0) == 0)
        #expect(MessageTextScale.step(forVerticalTranslation: -MessageTextScale.stepDistance) == 1)
        #expect(MessageTextScale.step(forVerticalTranslation: MessageTextScale.stepDistance) == -1)
        #expect(MessageTextScale.step(forVerticalTranslation: -1000) == MessageTextScale.maxStep)
        #expect(MessageTextScale.step(forVerticalTranslation: 1000) == MessageTextScale.minStep)
    }
}

/// L'envoi transmet un palier SEUL (#23152) : sans effet, il doit tout de même partir.
struct MessageTextScaleSendTests {
    @Test func aTextScaleAlone_isCarriedByTheSend() {
        var effects = MessageEffects.none
        effects.flags.textScaleStep = 1
        #expect(effects.carriesFlags)
        #expect(!MessageEffects.none.carriesFlags)
    }
}

/// Un commentaire porte la taille du texte À DEMI-ÉCART (#24745, directive porteur
/// du 2026-12-19) : l'écart à la taille de base est la moitié de celui d'un message.
struct CommentTextScaleTests {
    @Test func everyStep_isHalfTheMessageDistanceFromTheBase() {
        for step in MessageTextScale.steps {
            let message = MessageTextScale.factor(step)
            #expect(abs(MessageTextScale.commentFactor(step) - (1 + (message - 1) / 2)) < 0.0001)
        }
    }

    @Test func theBounds_areThoseOfTheSharedLaw() {
        #expect(MessageTextScale.commentFactor(0) == 1)
        #expect(abs(MessageTextScale.commentFactor(MessageTextScale.minStep) - 0.9) < 0.0001)
        #expect(abs(MessageTextScale.commentFactor(MessageTextScale.maxStep) - 1.75) < 0.0001)
        #expect(abs(MessageTextScale.commentFactor(99) - 1.75) < 0.0001)
    }
}
