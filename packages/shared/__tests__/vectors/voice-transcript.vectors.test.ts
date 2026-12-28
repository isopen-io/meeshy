/**
 * Vecteurs inter-plateformes de la transcription d'un vocal (#26780) : les
 * langues que sa rangée de drapeaux offre, et ce qu'on en lit repliée.
 *
 * Rejoués par iOS (`VoiceTranscriptLawVectorTests`) et Android
 * (`VoiceTranscriptLawVectorsTest`, `:core:model`), par chemin relatif.
 */
import { foldTranscript, voiceLanguages, type FoldedTranscript, type VoiceLanguagesInput } from '../../utils/voice-transcript.js';
import { runVectors } from './harness.js';

runVectors<VoiceLanguagesInput, readonly string[]>('voice-languages', voiceLanguages);

runVectors<{ readonly segments: readonly string[] }, FoldedTranscript>('transcript-fold', ({ segments }) => foldTranscript(segments));
