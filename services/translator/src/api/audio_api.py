"""
Meeshy Audio Processing API - FastAPI Routes
Endpoints REST pour transcription, TTS et clonage vocal
Compatible avec le format OpenAI API
"""

from fastapi import APIRouter, Depends, File, UploadFile, Form, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
import logging
import asyncio
import uuid
import os
from pathlib import Path
import base64
import binascii
import tempfile
import shutil

from api.service_auth import require_service_token
from utils.audio_file_guard import find_served_audio_file
from utils.served_audio_response import ServedAudioResponse
from utils.served_audio_root import SERVED_AUDIO_SUBDIRS, served_audio_root
from services.voice_profile_handler import ACCEPTED_AUDIO_FORMATS
from utils.voice_cache_guard import INVALID_USER_ID_DETAIL, VoiceCacheIdRejected, guard_voice_cache_id

logger = logging.getLogger(__name__)

TRANSCRIPTION_FAILED_DETAIL = "Transcription failed"
TTS_FAILED_DETAIL = "Speech synthesis failed"
VOICE_REGISTRATION_FAILED_DETAIL = "Voice registration failed"
VOICE_MESSAGE_FAILED_DETAIL = "Voice message processing failed"
INVALID_AUDIO_BASE64_DETAIL = "Invalid audio_base64"
INVALID_AUDIO_FORMAT_DETAIL = "Unsupported audio_format"
ALLOWED_BASE64_AUDIO_FORMATS = ACCEPTED_AUDIO_FORMATS


def _admitted_audio_format(raw: Optional[str]) -> str:
    normalized = (raw or "").lower()
    if normalized not in ALLOWED_BASE64_AUDIO_FORMATS:
        raise HTTPException(status_code=400, detail=INVALID_AUDIO_FORMAT_DETAIL)
    return normalized


def _decoded_audio_base64(raw: str) -> bytes:
    try:
        return base64.b64decode("".join(raw.split()), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail=INVALID_AUDIO_BASE64_DETAIL) from None


def _admitted_id(raw: str) -> str:
    try:
        return guard_voice_cache_id(raw)
    except VoiceCacheIdRejected:
        raise HTTPException(status_code=400, detail=INVALID_USER_ID_DETAIL) from None


# ===== MODÈLES PYDANTIC =====

class TranscriptionResponse(BaseModel):
    """Réponse de transcription (format OpenAI)"""
    text: str
    language: str
    confidence: float = 0.0
    duration_ms: int = 0
    source: str = "whisper"


class TranslationRequest(BaseModel):
    """Requête de traduction texte"""
    text: str = Field(..., min_length=1)
    source_language: str
    target_language: str


class TranslationResponse(BaseModel):
    """Réponse de traduction"""
    translated_text: str
    source_language: str
    target_language: str


class TTSRequest(BaseModel):
    """Requête TTS avec clonage"""
    text: str
    language: str = "en"
    voice_id: Optional[str] = None  # User ID for voice cloning


class VoiceRegistrationResponse(BaseModel):
    """Réponse d'enregistrement de voix"""
    user_id: str
    voice_embedding_id: str
    quality_score: float
    audio_count: int
    status: str


class VoiceMessageRequest(BaseModel):
    """Requête pipeline complet"""
    target_language: str
    generate_voice_clone: bool = False


class VoiceMessageResponse(BaseModel):
    """Réponse pipeline complet"""
    original_text: str
    original_language: str
    translated_text: str
    target_language: str
    audio_url: Optional[str] = None
    processing_time_ms: int


# ===== ROUTEUR AUDIO =====

def create_audio_router(
    transcription_service=None,
    voice_clone_service=None,
    tts_service=None,
    translation_service=None,
    audio_pipeline=None
) -> APIRouter:
    """
    Crée le routeur FastAPI pour les endpoints audio.

    Args:
        transcription_service: Service de transcription Whisper
        voice_clone_service: Service de clonage vocal OpenVoice
        tts_service: Service TTS XTTS
        translation_service: Service de traduction ML
        audio_pipeline: Pipeline audio complet
    """
    router = APIRouter(prefix="/v1", tags=["Audio"], dependencies=[Depends(require_service_token)])

    # Répertoires temporaires
    # Use relative paths for local dev, /app for Docker
    base_dir = Path(__file__).parent.parent.parent  # services/translator/
    default_upload_dir = str(base_dir / 'uploads')
    UPLOAD_DIR = Path(os.getenv('UPLOAD_DIR', default_upload_dir))
    OUTPUT_DIR = served_audio_root()
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Transcription (Compatible OpenAI API + Base64)
    # ─────────────────────────────────────────────────────
    @router.post("/audio/transcriptions", response_model=TranscriptionResponse)
    async def transcribe_audio(
        file: Optional[UploadFile] = File(None, description="Audio file to transcribe"),
        audio_base64: Optional[str] = Form(None, description="Audio encoded in base64 (alternative to file)"),
        audio_format: Optional[str] = Form("wav", description="Audio format when using base64: wav, mp3, ogg, webm, m4a"),
        model: str = Form("large-v3", description="Whisper model to use"),
        language: Optional[str] = Form(None, description="Source language (auto-detect if not provided)")
    ):
        """
        Transcribe audio to text using Whisper (OpenAI-compatible format).

        Supports two input modes:
        - **File upload**: Standard OpenAI-compatible multipart/form-data (file parameter)
        - **Base64**: Audio encoded in base64 with audio_format specified

        Args:
            file: Audio file via multipart/form-data (OpenAI-compatible)
            audio_base64: Audio data encoded in base64 (alternative to file)
            audio_format: Format of base64 audio: wav, mp3, ogg, webm, m4a (default: wav)
            model: Whisper model name (default: large-v3)
            language: Source language code (auto-detect if not provided)

        Returns:
            TranscriptionResponse with:
            - text: Transcribed text
            - language: Detected or specified language
            - confidence: Transcription confidence score
            - duration_ms: Audio duration in milliseconds
            - source: Transcription engine used

        Example:
            ```
            # OpenAI-compatible file upload
            curl -X POST /v1/audio/transcriptions \\
              -F "file=@audio.m4a" \\
              -F "model=large-v3"

            # Using base64
            curl -X POST /v1/audio/transcriptions \\
              -F "audio_base64=<base64_data>" \\
              -F "audio_format=wav"
            ```
        """
        if not transcription_service:
            raise HTTPException(status_code=503, detail="Transcription service not available")

        # Validation: au moins un mode d'input requis
        if not file and not audio_base64:
            raise HTTPException(
                status_code=400,
                detail="Either file or audio_base64 is required"
            )

        uploaded = bool(file and file.filename)
        base64_format = None if uploaded else _admitted_audio_format(audio_format)
        audio_bytes = None if uploaded or not audio_base64 else _decoded_audio_base64(audio_base64)

        temp_path = None
        try:
            # Mode 1: Fichier uploadé (OpenAI-compatible)
            if uploaded:
                suffix = Path(file.filename).suffix
                temp_path = UPLOAD_DIR / f"temp_{uuid.uuid4()}{suffix}"
                with open(temp_path, "wb") as f:
                    content = await file.read()
                    f.write(content)
            # Mode 2: Base64
            elif audio_bytes is not None:
                temp_path = UPLOAD_DIR / f"temp_{uuid.uuid4()}.{base64_format}"
                with open(temp_path, "wb") as f:
                    f.write(audio_bytes)

            # Transcrire
            result = await transcription_service.transcribe(
                audio_path=str(temp_path),
                mobile_transcription=None,
                return_timestamps=False
            )

            return TranscriptionResponse(
                text=result.text,
                language=result.language,
                confidence=result.confidence,
                duration_ms=result.duration_ms,
                source=result.source
            )

        except Exception as e:
            logger.error(f"[TRANSLATOR] Erreur transcription: {type(e).__name__}")
            raise HTTPException(status_code=500, detail=TRANSCRIPTION_FAILED_DETAIL)

        finally:
            if temp_path and temp_path.exists():
                temp_path.unlink()

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Text-to-Speech avec clonage vocal
    # ─────────────────────────────────────────────────────
    @router.post("/tts")
    async def synthesize_voice(
        text: str = Form(..., description="Text to synthesize"),
        language: str = Form("en", description="Target language"),
        voice_id: Optional[str] = Form(None, description="User ID for voice cloning"),
        voice_embedding: Optional[UploadFile] = File(None, description="Voice embedding file")
    ):
        """
        Synthesize speech from text with optional voice cloning.

        Converts text to speech using the configured TTS engine (Chatterbox/MMS).
        Optionally clones a user's voice for personalized output.

        Args:
            text: Text content to synthesize
            language: Target language code (default: en)
            voice_id: User ID to load cached voice model for cloning
            voice_embedding: Voice embedding file for direct voice cloning

        Returns:
            Audio file (binary) with synthesized speech in MP3 format

        Voice Cloning Priority:
            1. If voice_id provided: Uses cached voice model
            2. If voice_embedding provided: Uses uploaded embedding directly
            3. Otherwise: Uses default TTS voice

        Example:
            ```
            # Basic TTS
            curl -X POST /v1/tts \\
              -F "text=Hello world" \\
              -F "language=en" \\
              --output speech.mp3

            # With voice cloning
            curl -X POST /v1/tts \\
              -F "text=Hello world" \\
              -F "voice_id=user_123" \\
              --output cloned_speech.mp3
            ```
        """
        if not tts_service:
            raise HTTPException(status_code=503, detail="TTS service not available")
        if voice_id:
            voice_id = _admitted_id(voice_id)

        try:
            voice_model = None

            # Récupérer le modèle de voix si disponible
            if voice_id and voice_clone_service:
                try:
                    voice_model = await voice_clone_service.get_or_create_voice_model(
                        user_id=voice_id
                    )
                except Exception as e:
                    logger.warning(f"[TRANSLATOR] Impossible de charger le modèle de voix: {type(e).__name__}")

            # Synthétiser
            if voice_model:
                result = await tts_service.synthesize_with_voice(
                    text=text,
                    voice_model=voice_model,
                    target_language=language,
                    output_format="mp3"
                )
            else:
                result = await tts_service.synthesize(
                    text=text,
                    language=language,
                    output_format="mp3"
                )

            # Retourner le fichier audio
            return FileResponse(
                result.audio_path,
                media_type="audio/mpeg",
                filename=f"synthesized_{uuid.uuid4()}.mp3"
            )

        except Exception as e:
            logger.error(f"[TRANSLATOR] Erreur TTS: {type(e).__name__}")
            raise HTTPException(status_code=500, detail=TTS_FAILED_DETAIL)

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Enregistrement de voix utilisateur
    # ─────────────────────────────────────────────────────
    @router.post("/register-voice", response_model=VoiceRegistrationResponse)
    async def register_user_voice(
        audio: UploadFile = File(..., description="Audio sample for voice cloning"),
        user_id: str = Form(..., description="User ID to associate with voice")
    ):
        """
        Register a user's voice for cloning.
        Extracts and stores voice embedding for future use.
        """
        if not voice_clone_service:
            raise HTTPException(status_code=503, detail="Voice clone service not available")
        user_id = _admitted_id(user_id)

        temp_path = None
        try:
            # Sauvegarder le fichier
            suffix = Path(audio.filename).suffix if audio.filename else ".m4a"
            temp_path = UPLOAD_DIR / f"voice_{user_id}_{uuid.uuid4()}{suffix}"

            with open(temp_path, "wb") as f:
                content = await audio.read()
                f.write(content)

            # Extraire et sauvegarder l'embedding
            voice_model = await voice_clone_service.get_or_create_voice_model(
                user_id=user_id,
                current_audio_path=str(temp_path)
            )

            return VoiceRegistrationResponse(
                user_id=user_id,
                voice_embedding_id=voice_model.embedding_path,
                quality_score=voice_model.quality_score,
                audio_count=voice_model.audio_count,
                status="registered"
            )

        except Exception as e:
            logger.error(f"[TRANSLATOR] Erreur enregistrement voix: {type(e).__name__}")
            raise HTTPException(status_code=500, detail=VOICE_REGISTRATION_FAILED_DETAIL)

        finally:
            if temp_path and temp_path.exists():
                temp_path.unlink()

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Pipeline complet (Transcription + Traduction + TTS)
    # ─────────────────────────────────────────────────────
    @router.post("/voice-message", response_model=VoiceMessageResponse)
    async def process_voice_message(
        audio: UploadFile = File(..., description="Voice message audio"),
        user_id: str = Form(..., description="Sender user ID"),
        conversation_id: str = Form("", description="Conversation ID"),
        target_language: str = Form(..., description="Target language for translation"),
        generate_voice_clone: bool = Form(False, description="Clone sender's voice")
    ):
        """
        Process a voice message through the complete translation pipeline.

        Full pipeline: Transcription → Translation → TTS with voice cloning.
        Ideal for real-time voice message translation in chat applications.

        Args:
            audio: Voice message audio file (supports wav, mp3, m4a, ogg, webm)
            user_id: Sender's user ID for voice profile lookup
            conversation_id: Conversation ID for context (optional)
            target_language: Target language code for translation
            generate_voice_clone: Clone sender's voice for TTS (default: False)

        Returns:
            VoiceMessageResponse with:
            - original_text: Transcribed text from source audio
            - original_language: Detected source language
            - translated_text: Translated text
            - target_language: Target language code
            - audio_url: URL to download translated audio
            - processing_time_ms: Total processing time

        Example:
            ```
            curl -X POST /v1/voice-message \\
              -F "audio=@voice_message.m4a" \\
              -F "user_id=user_123" \\
              -F "conversation_id=conv_456" \\
              -F "target_language=fr" \\
              -F "generate_voice_clone=true"
            ```
        """
        if not audio_pipeline:
            raise HTTPException(status_code=503, detail="Audio pipeline not available")
        user_id = _admitted_id(user_id)

        temp_path = None
        try:
            # Sauvegarder le fichier
            suffix = Path(audio.filename).suffix if audio.filename else ".m4a"
            temp_path = UPLOAD_DIR / f"msg_{uuid.uuid4()}{suffix}"

            with open(temp_path, "wb") as f:
                content = await audio.read()
                f.write(content)

            # Exécuter le pipeline
            message_id = str(uuid.uuid4())
            attachment_id = str(uuid.uuid4())

            result = await audio_pipeline.process_audio_message(
                audio_path=str(temp_path),
                audio_url=f"/uploads/{temp_path.name}",
                sender_id=user_id,
                conversation_id=conversation_id,
                message_id=message_id,
                attachment_id=attachment_id,
                target_languages=[target_language],
                generate_voice_clone=generate_voice_clone
            )

            # Récupérer la traduction pour la langue cible
            translation = result.translations.get(target_language)
            if not translation:
                raise HTTPException(
                    status_code=500,
                    detail=f"Translation failed for language: {target_language}"
                )

            return VoiceMessageResponse(
                original_text=result.original.transcription,
                original_language=result.original.language,
                translated_text=translation.translated_text,
                target_language=target_language,
                audio_url=translation.audio_url,
                processing_time_ms=result.processing_time_ms
            )

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"[TRANSLATOR] Erreur pipeline audio: {type(e).__name__}")
            raise HTTPException(status_code=500, detail=VOICE_MESSAGE_FAILED_DETAIL)

        finally:
            # Note: On garde le fichier temp car il pourrait être utilisé
            # pour améliorer le modèle de voix
            pass

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Statistiques du service audio
    # ─────────────────────────────────────────────────────
    @router.get("/audio/stats")
    async def get_audio_stats():
        """
        Get statistics for all audio services.
        """
        stats = {
            "transcription": None,
            "voice_clone": None,
            "tts": None,
            "pipeline": None
        }

        if transcription_service:
            stats["transcription"] = await transcription_service.get_stats()
        if voice_clone_service:
            stats["voice_clone"] = await voice_clone_service.get_stats()
        if tts_service:
            stats["tts"] = await tts_service.get_stats()
        if audio_pipeline:
            stats["pipeline"] = await audio_pipeline.get_stats()

        return stats

    # ─────────────────────────────────────────────────────
    # ENDPOINT: Récupérer un fichier audio généré
    # ─────────────────────────────────────────────────────
    @router.get("/audio/{filename}")
    async def get_audio_file(filename: str):
        """
        Retrieve a generated audio file.
        """
        served = find_served_audio_file(OUTPUT_DIR, SERVED_AUDIO_SUBDIRS, filename)

        if served is None:
            raise HTTPException(status_code=404, detail="Audio file not found")

        return ServedAudioResponse(served, filename=filename, media_type="audio/mpeg")

    return router
