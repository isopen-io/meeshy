import { logger } from './messages-shared';
import type { RawMessageRow } from './messages-list-query-types';

/**
 * Diagnostic audio verbeux (par message, par pièce jointe) de la liste des messages : coûteux sur ce chemin très
 * emprunté, donc gardé derrière `LOG_AUDIO_DIAG=true` et muet par défaut.
 */
export function logAudioDiagnostic(conversationId: string, messages: readonly RawMessageRow[]): void {
  if (process.env.LOG_AUDIO_DIAG !== 'true' || messages.length === 0) return;
  logger.debug(`audio-diag: loading ${messages.length} messages for conversation ${conversationId}`);

  // Compter les messages avec attachments audio
  let audioAttachmentCount = 0;
  let audioWithTranscriptionCount = 0;
  let audioWithTranslatedAudiosCount = 0;

  messages.forEach((msg) => {
    if (msg.attachments && msg.attachments.length > 0) {
      msg.attachments.forEach((att) => {
        // Vérifier si c'est un audio
        if (att.mimeType && att.mimeType.startsWith('audio/')) {
          audioAttachmentCount++;

          // Vérifier si l'audio a une transcription
          if (att.transcription) {
            audioWithTranscriptionCount++;
            const rawTranscriptionText = att.transcription.text || att.transcription.transcribedText || '';
            const transcriptionText = rawTranscriptionText ? `${rawTranscriptionText.substring(0, 50)}...` : '(vide)';

            // Vérifier speakerAnalysis AVANT nettoyage
            let speakerAnalysisInfo = '';
            if (att.transcription.speakerAnalysis) {
              const speakers = att.transcription.speakerAnalysis.speakers || [];
              const voices = speakers.flatMap(({ sid, voiceCharacteristics: voice }) => (voice ? [{ sid, voice }] : []));
              speakerAnalysisInfo = ` | speakerAnalysis: ${speakers.length} speaker(s), voiceChars: ${voices.length}/${speakers.length}`;
              if (voices.length > 0) {
                const [{ sid, voice }] = voices;
                speakerAnalysisInfo += `, firstSpeaker: sid=${sid}, pitch=${voice.pitch?.mean_hz}Hz, gender=${voice.classification?.estimated_gender}`;
              }
            } else {
              speakerAnalysisInfo = ' | ⚠️ AUCUN speakerAnalysis';
            }

            logger.debug(`audio-diag: msg=${msg.id} attachmentId=${att.id} text="${transcriptionText}" lang=${att.transcription.language} confidence=${att.transcription.confidence} source=${att.transcription.source} model=${att.transcription.model} durationMs=${att.transcription.durationMs || att.transcription.audioDurationMs} segments=${att.transcription.segments?.length || 0} speakerCount=${att.transcription.speakerCount} hasTranslations=${!!att.translations}${speakerAnalysisInfo}`);
          } else {
            logger.debug(`audio-diag: msg=${msg.id} attachmentId=${att.id} no-transcription mimeType=${att.mimeType}`);
          }

          // Vérifier les traductions audio (champ V2: translations au lieu de translatedAudios)
          const { translations } = att;
          if (translations && typeof translations === 'object' && Object.keys(translations).length > 0) {
            audioWithTranslatedAudiosCount++;
            const langs = Object.keys(translations);
            const translationsInfo = langs.map(lang => {
              const trans = translations[lang];
              return `${lang}(url="${trans?.url || '⚠️ VIDE'}", cloned=${trans?.cloned}, segments=${trans?.segments?.length || 0})`;
            }).join(', ');
            logger.info(`🌍 [CONVERSATIONS] Message ${msg.id} - Audio traductions: attachmentId=${att.id}, ${langs.length} traduction(s) [${translationsInfo}]`);
          }
        }
      });
    }
  });

  const transcriptionRate = audioAttachmentCount > 0 ? `${(audioWithTranscriptionCount / audioAttachmentCount * 100).toFixed(1)}%` : '0%';
  logger.info(`📊 [CONVERSATIONS] Statistiques audio: totalMessages=${messages.length}, audioAttachments=${audioAttachmentCount}, audioWithTranscription=${audioWithTranscriptionCount}, audioWithTranslatedAudios=${audioWithTranslatedAudiosCount}, transcriptionRate=${transcriptionRate}`);
}
