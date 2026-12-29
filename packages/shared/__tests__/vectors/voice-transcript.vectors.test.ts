/**
 * Vecteurs inter-plateformes de la transcription d'un vocal (#26780) : les
 * langues que sa rangée de drapeaux offre, la marque que ces drapeaux effacent, et
 * ce qu'on lit d'elle repliée.
 *
 * Rejoués par iOS (`VoiceTranscriptLawVectorTests`) et Android
 * (`VoiceTranscriptLawVectorsTest`, `:core:model`), par chemin relatif.
 */
import { foldTranscript, voiceFlagsOffer, voiceLanguages, type FoldedTranscript, type VoiceFlagsInput, type VoiceLanguagesInput } from '../../utils/voice-transcript.js';
import { runVectors } from './harness.js';

runVectors<VoiceLanguagesInput, readonly string[]>('voice-languages', voiceLanguages);

runVectors<VoiceFlagsInput, boolean>('voice-flags-offer', voiceFlagsOffer);

runVectors<{ readonly segments: readonly string[] }, FoldedTranscript>('transcript-fold', ({ segments }) => foldTranscript(segments));
