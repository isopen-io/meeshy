package me.meeshy.sdk.suggestedreplies

import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation

/**
 * Gemini Nano par l'API Prompt d'ML Kit GenAI (`com.google.mlkit:genai-prompt`), servi par AICore. Disponible seulement
 * quand [FeatureStatus.AVAILABLE] : un modèle téléchargeable, en cours de téléchargement ou absent rend la session
 * indisponible, et rien n'est jamais téléchargé d'ici. AICore refuse l'usage en arrière-plan : l'échec est alors lu comme
 * « rien » par [LocalModelSuggestedReplyEngine].
 */
internal class GeminiNanoPromptSession : LocalPromptSession {

    private val model = Generation.getClient()

    override suspend fun isAvailable(): Boolean = model.checkStatus() == FeatureStatus.AVAILABLE

    override suspend fun generate(prompt: String): String? = model.generateContent(prompt).candidates.firstOrNull()?.text

    override fun close() {
        model.close()
    }
}
