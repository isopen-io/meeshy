"""
Service de pipeline de traduction avec queue async - Singleton
Orchestre: Transcription → Traduction → Clonage → TTS avec jobs asynchrones
Support webhooks, progression, annulation
"""

import os
import logging
import time
import asyncio
import threading
import uuid
import json
from typing import Optional, List, Dict, Any, Callable
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from enum import Enum
from collections import OrderedDict
import base64

from utils.audio_format import mime_type_for, read_audio_bytes
from utils.media_input import write_recording
from utils.served_time import served_utc

from .job_webhook import admitted_webhook_url, send_job_webhook

# Configuration du logging
logger = logging.getLogger(__name__)

VOICE_JOB_FAILED = "Voice translation job failed"
VOICE_LANGUAGE_FAILED = "Voice translation failed for this language"


class EveryLanguageFailed(Exception):
    """Aucune langue demandée n'a été traduite."""


class JobStatus(str, Enum):
    """États possibles d'un job"""
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class JobPriority(int, Enum):
    """Priorités des jobs"""
    LOW = 0
    NORMAL = 1
    HIGH = 2
    URGENT = 3


@dataclass
class TranslationJob:
    """Job de traduction asynchrone"""
    id: str
    user_id: str
    status: JobStatus = JobStatus.PENDING
    priority: JobPriority = JobPriority.NORMAL

    # Input
    audio_path: Optional[str] = None
    audio_url: Optional[str] = None
    audio_base64: Optional[str] = None
    owns_audio: bool = False  # Fichier écrit pour cette seule tâche : effacé avec elle (#26330)
    forgets_tracks: bool = False  # Les pistes partent vers le Gateway, qui les garde : rien n'en reste ici (#26330)
    source_language: Optional[str] = None
    target_languages: List[str] = field(default_factory=list)
    generate_voice_clone: bool = False
    original_sender_id: Optional[str] = None  # L'auteur de la voix, quand il n'est pas le demandeur (#26323)

    # Options
    webhook_url: Optional[str] = None
    callback_metadata: Dict[str, Any] = field(default_factory=dict)
    announces_to: Optional[Dict[str, str]] = None  # messageId et attachmentId, posés par le Gateway seul (#26330)
    mobile_transcription: Optional[Dict[str, Any]] = None  # Transcription existante pour optimisation

    # Progress
    progress: int = 0  # 0-100
    current_step: str = ""
    steps_completed: List[str] = field(default_factory=list)

    # Result
    result: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    error_code: Optional[str] = None

    # Timing
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    # Versioning
    model_version: str = "mshy_gen_v1"
    embedding_type: str = "openvoice_v2"

    # Private in-process reference to the PipelineResult instance produced by
    # _process_job. Kept separately from `result` (which is the Gateway-format
    # dict published via ZMQ) so that translate_sync can return the dataclass
    # directly without round-tripping through `PipelineResult(**job.result)` —
    # that round-trip used to crash with
    #   TypeError: PipelineResult.__init__() got an unexpected keyword argument 'translationId'
    # because to_dict() emits camelCase Gateway keys, not the dataclass field names.
    _pipeline_result: Optional[Any] = field(default=None, repr=False, compare=False)

    def to_dict(self) -> Dict[str, Any]:
        """Convertit en dictionnaire"""
        return {
            "id": self.id,
            "user_id": self.user_id,
            "status": self.status.value,
            "priority": self.priority.value,
            "progress": self.progress,
            "current_step": self.current_step,
            "steps_completed": self.steps_completed,
            "result": self.result,
            "error": self.error,
            "error_code": self.error_code,
            "created_at": served_utc(self.created_at),
            "started_at": served_utc(self.started_at),
            "completed_at": served_utc(self.completed_at),
            "target_languages": self.target_languages,
            "webhook_url": self.webhook_url,
            "model_version": self.model_version,
            "embedding_type": self.embedding_type
        }


def webhook_payload(job: TranslationJob) -> Dict[str, Any]:
    """Charge du webhook (#19254) : l'identifiant et l'état du job, jamais son contenu."""
    return {
        "event": "translation_completed" if job.status == JobStatus.COMPLETED else "translation_failed",
        "job": {"id": job.id, "status": job.status.value},
        "job_id": job.id,
        "metadata": job.callback_metadata,
    }


@dataclass
class PipelineResult:
    """Résultat d'une traduction complète"""
    job_id: str
    success: bool = True

    # Original
    original_text: str = ""
    original_language: str = ""
    original_duration_ms: int = 0
    transcription_confidence: float = 0.0
    transcription_segments: Optional[List[Dict[str, Any]]] = None  # ✅ Segments de transcription

    # Traductions
    translations: Dict[str, Dict[str, Any]] = field(default_factory=dict)

    # Voice
    voice_cloned: bool = False
    voice_quality: float = 0.0
    voice_model_version: int = 0

    # Timing
    processing_time_ms: int = 0
    timestamp: datetime = field(default_factory=datetime.now)

    def to_dict(self) -> Dict[str, Any]:
        """
        Convertit en dictionnaire au format attendu par le Gateway.

        Format TypeScript attendu: VoiceTranslationResult
        """
        # Convertir translations dict en array pour le Gateway
        translations_array = []
        for lang, translation_data in self.translations.items():
            if translation_data.get("success") is False:
                continue
            translation_entry = {
                "targetLanguage": lang,
                "translatedText": translation_data.get("translated_text", ""),
                "audioUrl": translation_data.get("audio_url"),
                "audioBase64": translation_data.get("audio_base64"),
                "durationMs": translation_data.get("duration_ms", 0),
                "voiceCloned": translation_data.get("voice_cloned", False),
                "voiceQuality": translation_data.get("voice_quality", 0.0)
            }

            # ✅ Ajouter les segments traduits si disponibles
            if translation_data.get("segments"):
                translation_entry["segments"] = translation_data.get("segments")

            translations_array.append(translation_entry)

        # Construire originalAudio avec segments si disponibles
        original_audio = {
            "transcription": self.original_text,
            "language": self.original_language,
            "durationMs": self.original_duration_ms,
            "confidence": self.transcription_confidence
        }

        # ✅ Ajouter segments si disponibles
        if self.transcription_segments:
            original_audio["segments"] = self.transcription_segments

        return {
            # Format Gateway: VoiceTranslationResult
            "translationId": self.job_id,
            "originalAudio": original_audio,
            "translations": translations_array,  # Array, pas dict
            "voiceProfile": {
                "profileId": f"voice_{self.job_id}",
                "quality": self.voice_quality,
                "isNew": self.voice_model_version == 0
            } if self.voice_cloned else None,
            "processingTimeMs": self.processing_time_ms
        }

    def to_published_dict(self) -> Dict[str, Any]:
        """Le résultat publié vers le Gateway, son compris : lui seul peut servir la piste (#26330)."""
        published = self.to_dict()
        for entry in published["translations"]:
            translation = self.translations[entry["targetLanguage"]]
            audio = read_audio_bytes(audio_path=translation.get("audio_path"))
            if audio:
                entry["audioBase64"] = base64.b64encode(audio).decode("ascii")
                entry["audioMimeType"] = translation.get("audio_mime_type") or mime_type_for(None)
        return published

    def forget_tracks(self) -> None:
        for translation in self.translations.values():
            if translation.get("audio_path"):
                Path(translation["audio_path"]).unlink(missing_ok=True)


class TranslationPipelineService:
    """
    Service de pipeline de traduction avec queue async - Singleton

    Fonctionnalités:
    - Queue de jobs avec priorités
    - Workers concurrents configurables
    - Callbacks webhook
    - Progression en temps réel
    - Annulation de jobs
    - Retry automatique
    """

    _instance = None
    _lock = threading.Lock()

    # Pipeline steps
    PIPELINE_STEPS = [
        "validate_input",
        "transcribe_audio",
        "detect_language",
        "translate_text",
        "clone_voice",
        "synthesize_audio",
        "encode_output",
        "cleanup"
    ]

    def __new__(cls, *args, **kwargs):
        """Singleton pattern"""
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._initialized = False
        return cls._instance

    def __init__(
        self,
        max_concurrent_jobs: int = None,
        audio_output_dir: str = None,
        transcription_service=None,
        voice_clone_service=None,
        tts_service=None,
        translation_service=None,
        on_job_completed=None
    ):
        if self._initialized:
            return

        # Configuration
        self.max_concurrent_jobs = max_concurrent_jobs or int(os.getenv('MAX_CONCURRENT_JOBS', '10'))
        # ROBUSTESSE: Limiter la queue pour éviter OOM en cas de pic de trafic
        self.max_queue_size = int(os.getenv('MAX_QUEUE_SIZE', '1000'))
        self.audio_output_dir = Path(audio_output_dir or os.getenv('AUDIO_OUTPUT_DIR', './audio_output'))
        self.audio_output_dir.mkdir(parents=True, exist_ok=True)

        # Services (injection de dépendances)
        self.transcription_service = transcription_service
        self.voice_clone_service = voice_clone_service
        self.tts_service = tts_service
        self.translation_service = translation_service

        # ═══════════════════════════════════════════════════════════════
        # TRANSLATION STAGE: Architecture réutilisable mono/multi-speaker
        # ═══════════════════════════════════════════════════════════════
        from .audio_pipeline.translation_stage import create_translation_stage

        self.translation_stage = create_translation_stage(
            translation_service=translation_service,
            tts_service=tts_service,
            voice_clone_service=voice_clone_service
        )
        logger.info("[PIPELINE] TranslationStage créé (architecture réutilisable)")

        # CRITIQUE: Callback pour notifier quand un job est complété
        # Utilisé pour publier via ZMQ PUB vers le Gateway
        self.on_job_completed = on_job_completed
        self.on_text_ready = None

        # Queue de jobs (OrderedDict pour maintenir l'ordre)
        self._jobs: OrderedDict[str, TranslationJob] = OrderedDict()
        self._jobs_lock = asyncio.Lock()

        # Workers
        self._workers: List[asyncio.Task] = []
        self._running = False
        self._job_queue: asyncio.Queue = None
        self._worker_semaphore: asyncio.Semaphore = None

        # État
        self.is_initialized = False
        self._init_lock = asyncio.Lock()

        # Stats
        self._stats = {
            "jobs_created": 0,
            "jobs_completed": 0,
            "jobs_failed": 0,
            "jobs_cancelled": 0,
            "total_processing_time_ms": 0,
            "avg_processing_time_ms": 0
        }

        # Cleanup old jobs
        self._max_job_history = 1000
        self._job_ttl_hours = 24

        logger.info(
            f"[PIPELINE] Service créé: max_workers={self.max_concurrent_jobs}, "
            f"output_dir={self.audio_output_dir}"
        )
        self._initialized = True

    def set_services(
        self,
        transcription_service=None,
        voice_clone_service=None,
        tts_service=None,
        translation_service=None
    ):
        """Injecte les services dépendants"""
        if transcription_service:
            self.transcription_service = transcription_service
        if voice_clone_service:
            self.voice_clone_service = voice_clone_service
        if tts_service:
            self.tts_service = tts_service
        if translation_service:
            self.translation_service = translation_service
            # ✅ Mettre à jour translation_stage aussi
            if hasattr(self, 'translation_stage') and self.translation_stage:
                self.translation_stage.translation_service = translation_service

    async def initialize(self) -> bool:
        """Initialise le service et démarre les workers"""
        if self.is_initialized:
            return True

        async with self._init_lock:
            if self.is_initialized:
                return True

            logger.info("[PIPELINE] 🔄 Initialisation du pipeline...")

            # Créer la queue et le semaphore
            # ROBUSTESSE: Queue limitée pour éviter OOM (Out Of Memory) si pic de trafic
            self._job_queue = asyncio.Queue(maxsize=self.max_queue_size)
            self._worker_semaphore = asyncio.Semaphore(self.max_concurrent_jobs)

            logger.info(
                f"[PIPELINE] 📊 Queue configurée: max_size={self.max_queue_size}, "
                f"max_workers={self.max_concurrent_jobs}"
            )

            # Démarrer les workers
            self._running = True
            for i in range(self.max_concurrent_jobs):
                worker = asyncio.create_task(self._worker_loop(i))
                self._workers.append(worker)

            self.is_initialized = True
            logger.info(f"[PIPELINE] ✅ Pipeline initialisé avec {self.max_concurrent_jobs} workers")
            return True

    async def _worker_loop(self, worker_id: int):
        """Boucle principale d'un worker"""
        logger.info(f"[PIPELINE] 🔧 Worker {worker_id} démarré")

        while self._running:
            try:
                # Attendre un job
                try:
                    job_id = await asyncio.wait_for(
                        self._job_queue.get(),
                        timeout=1.0
                    )
                except asyncio.TimeoutError:
                    continue

                # Traiter le job
                async with self._worker_semaphore:
                    await self._process_job(job_id, worker_id)

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[PIPELINE] ❌ Worker {worker_id} erreur: {e}")
                await asyncio.sleep(1)

        logger.info(f"[PIPELINE] 🛑 Worker {worker_id} arrêté")

    async def submit_job(
        self,
        user_id: str,
        audio_path: Optional[str] = None,
        audio_url: Optional[str] = None,
        audio_base64: Optional[str] = None,
        source_language: Optional[str] = None,
        target_languages: List[str] = None,
        generate_voice_clone: bool = False,
        webhook_url: Optional[str] = None,
        priority: JobPriority = JobPriority.NORMAL,
        callback_metadata: Dict[str, Any] = None,
        mobile_transcription: Optional[Dict[str, Any]] = None,
        original_sender_id: Optional[str] = None,
        job_id: Optional[str] = None,
        owns_audio: bool = False,
        forgets_tracks: bool = False,
        announces_to: Optional[Dict[str, str]] = None
    ) -> TranslationJob:
        """
        Soumet un nouveau job de traduction async.

        Args:
            user_id: ID de l'utilisateur
            audio_path: Chemin vers le fichier audio local
            audio_url: URL de l'audio à télécharger
            audio_base64: Audio encodé en base64
            source_language: Langue source (auto-detect si None)
            target_languages: Liste des langues cibles
            generate_voice_clone: Cloner la voix
            webhook_url: URL pour callback à la fin
            priority: Priorité du job
            callback_metadata: Métadonnées pour le webhook
            original_sender_id: Compte de l'auteur de la voix (défaut : le demandeur)
            job_id: Identifiant choisi par le demandeur, un UUID ; tout autre est remplacé
            owns_audio: `audio_path` n'appartient qu'à cette tâche et s'efface avec elle
            forgets_tracks: les pistes s'effacent une fois publiées vers le Gateway
            announces_to: la pièce à qui annoncer chaque texte traduit avant sa voix

        Returns:
            TranslationJob créé
        """
        # Validation
        if not any([audio_path, audio_url, audio_base64]):
            raise ValueError("Au moins un input audio requis (path, url, ou base64)")

        if not target_languages:
            target_languages = ["en"]

        # Créer le job
        job = TranslationJob(
            id=self._requested_job_id(job_id) or self._generate_job_id(),
            user_id=user_id,
            audio_path=audio_path,
            audio_url=audio_url,
            audio_base64=audio_base64,
            owns_audio=owns_audio,
            forgets_tracks=forgets_tracks,
            source_language=source_language,
            target_languages=target_languages,
            generate_voice_clone=generate_voice_clone,
            webhook_url=admitted_webhook_url(webhook_url),
            priority=priority,
            callback_metadata=callback_metadata or {},
            announces_to=announces_to,
            mobile_transcription=mobile_transcription,
            original_sender_id=original_sender_id
        )

        # Ajouter à la queue
        async with self._jobs_lock:
            if job.id in self._jobs:
                return self._jobs[job.id]
            self._jobs[job.id] = job
            self._stats["jobs_created"] += 1

        # Ajouter à la queue de processing
        await self._job_queue.put(job.id)

        logger.info(
            f"[PIPELINE] 📋 Job créé: {job.id} (langues: {target_languages}, "
            f"webhook={'yes' if job.webhook_url else 'none'})"
        )

        return job

    async def get_job(self, job_id: str) -> Optional[TranslationJob]:
        """Récupère un job par son ID"""
        async with self._jobs_lock:
            return self._jobs.get(job_id)

    async def cancel_job(self, job_id: str) -> bool:
        """Annule un job en attente"""
        async with self._jobs_lock:
            job = self._jobs.get(job_id)
            if not job:
                return False

            if job.status == JobStatus.PENDING:
                job.status = JobStatus.CANCELLED
                job.completed_at = datetime.now(timezone.utc)
                self._stats["jobs_cancelled"] += 1
                logger.info(f"[PIPELINE] ❌ Job annulé: {job_id}")
                return True

            return False

    async def _process_job(self, job_id: str, worker_id: int):
        """Traite un job de traduction, puis efface le son qui n'était qu'à lui"""
        job = await self.get_job(job_id)
        if not job:
            return
        try:
            if job.status != JobStatus.CANCELLED:
                await self._run_job(job, worker_id)
        finally:
            self._discard_owned_audio(job)

    def _announce_text(self, job: TranslationJob):
        """L'annonce d'un texte traduit avant sa voix ; la voix, elle, voyage avec la fin de la tâche."""
        if not (self.on_text_ready and job.announces_to):
            return None

        async def announce(translation: Dict[str, Any]) -> None:
            if translation.get('sound_follows'):
                await self.on_text_ready(job, translation)

        return announce

    def _discard_owned_audio(self, job: TranslationJob) -> None:
        job.audio_base64 = None
        if not job.owns_audio or not job.audio_path:
            return
        try:
            Path(job.audio_path).unlink(missing_ok=True)
        except OSError as e:
            logger.error(f"[PIPELINE] ❌ Son d'entrée non effacé pour {job.id}: {type(e).__name__}")

    async def _run_job(self, job: TranslationJob, worker_id: int):
        start_time = time.time()
        job_id = job.id

        logger.info(f"[PIPELINE] 🚀 Worker {worker_id} traite job {job_id}")

        try:
            # Marquer comme en cours
            job.status = JobStatus.PROCESSING
            job.started_at = datetime.now(timezone.utc)

            result = PipelineResult(job_id=job_id)

            # ═══════════════════════════════════════════════════════════════
            # ÉTAPE 1: VALIDER L'INPUT
            # ═══════════════════════════════════════════════════════════════
            await self._update_job_progress(job, "validate_input", 5)

            audio_path = await self._prepare_audio_input(job)
            if not audio_path:
                raise ValueError("Impossible de préparer l'audio input")

            job.audio_path = audio_path

            # ═══════════════════════════════════════════════════════════════
            # ÉTAPE 2: TRANSCRIPTION
            # ═══════════════════════════════════════════════════════════════
            await self._update_job_progress(job, "transcribe_audio", 15)

            if self.transcription_service:
                # Utiliser la transcription existante si disponible (optimisation)
                # ✅ Activer return_timestamps pour obtenir les segments
                transcription = await self.transcription_service.transcribe(
                    audio_path=audio_path,
                    mobile_transcription=job.mobile_transcription,
                    return_timestamps=True  # ✅ Activer pour whisper_boost
                )
                result.original_text = transcription.text
                result.original_language = transcription.language
                result.original_duration_ms = transcription.duration_ms
                result.transcription_confidence = transcription.confidence

                # ✅ Stocker les segments si disponibles (converti en dicts pour JSON)
                if hasattr(transcription, 'segments') and transcription.segments:
                    result.transcription_segments = [
                        {
                            "text": seg.text,
                            "startMs": seg.start_ms,
                            "endMs": seg.end_ms,
                            "confidence": seg.confidence,
                            "speakerId": seg.speaker_id if hasattr(seg, 'speaker_id') and seg.speaker_id else None,
                            "voiceSimilarityScore": seg.voice_similarity_score if hasattr(seg, 'voice_similarity_score') else None
                        }
                        for seg in transcription.segments
                    ]
            else:
                raise ValueError("Transcription service non disponible")

            # ═══════════════════════════════════════════════════════════════
            # ÉTAPE 3: CLONAGE VOCAL (si activé)
            # ═══════════════════════════════════════════════════════════════
            from .audio_pipeline.voice_cloning_guards import (
                takes_multi_speaker_path,
                voice_owner_is_the_only_or_main_speaker,
            )

            voice_model = None
            voice_model_user_id = job.original_sender_id or job.user_id

            if job.generate_voice_clone and self.voice_clone_service:
                await self._update_job_progress(job, "clone_voice", 30)

                try:
                    # Utiliser la méthode de translation_stage pour créer le modèle vocal
                    voice_model, voice_model_user_id = await self.translation_stage.create_voice_model(
                        sender_id=job.user_id,
                        audio_path=audio_path,
                        audio_duration_ms=result.original_duration_ms,
                        original_sender_id=job.original_sender_id,
                        generate_voice_clone=job.generate_voice_clone,
                        existing_voice_profile=None,
                        learn_from_audio=voice_owner_is_the_only_or_main_speaker(
                            getattr(transcription, 'speaker_count', None),
                            getattr(transcription, 'sender_speaker_id', None),
                            getattr(transcription, 'primary_speaker_id', None),
                        )
                    )
                    if voice_model:
                        result.voice_cloned = True
                        result.voice_quality = voice_model.quality_score
                        result.voice_model_version = voice_model.version
                        logger.info(f"[PIPELINE] ✅ Modèle vocal créé: qualité={voice_model.quality_score:.2f}")
                except Exception as e:
                    logger.warning(f"[PIPELINE] ⚠️ Clonage vocal échoué: {e}")

            # ═══════════════════════════════════════════════════════════════
            # ÉTAPE 4: DÉTECTION MULTI-SPEAKER & ROUTING INTELLIGENT
            # ═══════════════════════════════════════════════════════════════
            await self._update_job_progress(job, "translate_audio", 40)

            # Détecter si multi-speaker à partir de la transcription
            speaker_count = getattr(transcription, 'speaker_count', None)
            segments_count = len(result.transcription_segments) if result.transcription_segments else 0

            # Log détaillé des conditions multi-speaker
            logger.info("─" * 60)
            logger.info("[PIPELINE] 🔍 VÉRIFICATION MULTI-SPEAKER:")
            logger.info(f"   ├─ speaker_count = {speaker_count} (condition: > 1)")
            logger.info(f"   ├─ segments_count = {segments_count} (condition: > 0)")
            logger.info(f"   ├─ speaker_count is not None: {speaker_count is not None}")
            logger.info(f"   ├─ speaker_count > 1: {speaker_count is not None and speaker_count > 1}")
            logger.info(f"   └─ has segments: {segments_count > 0}")

            # #17309 — un modèle de voix par locuteur : seulement si la passerelle autorise le clonage.
            is_multi_speaker = takes_multi_speaker_path(
                speaker_count=speaker_count,
                segments=result.transcription_segments,
                generate_voice_clone=job.generate_voice_clone,
            )

            logger.info(
                f"[PIPELINE] 🎤 Détection: {speaker_count or 1} speaker(s), "
                f"mode={'MULTI-SPEAKER ✅' if is_multi_speaker else 'MONO-SPEAKER ❌'}"
            )
            logger.info("─" * 60)

            try:
                if is_multi_speaker:
                    # ═══════════════════════════════════════════════════════════
                    # ROUTE A: MULTI-SPEAKER (architecture réutilisable)
                    # ═══════════════════════════════════════════════════════════
                    logger.info(f"[PIPELINE] 🎤 Traitement multi-speaker: {speaker_count} speakers")

                    from .audio_pipeline.multi_speaker_processor import process_multi_speaker_audio

                    translations = await process_multi_speaker_audio(
                        translation_stage=self.translation_stage,
                        voice_clone_service=self.voice_clone_service,
                        segments=result.transcription_segments,
                        source_audio_path=audio_path,
                        target_languages=job.target_languages,
                        source_language=result.original_language,
                        message_id=job_id,
                        attachment_id=job_id,
                        user_voice_model=voice_model,
                        sender_speaker_id=getattr(transcription, 'sender_speaker_id', None),
                        model_type="medium",
                        on_translation_ready=None,
                        diarization_speakers=getattr(transcription, 'diarization_speakers', None),
                        generate_voice_clone=job.generate_voice_clone
                    )

                    logger.info(f"[PIPELINE] ✅ Multi-speaker: {len(translations)} langues traduites")

                else:
                    # ═══════════════════════════════════════════════════════════
                    # ROUTE B: MONO-SPEAKER (architecture réutilisable)
                    # ═══════════════════════════════════════════════════════════
                    logger.info("[PIPELINE] 🎤 Traitement mono-speaker: utilisation chaîne simple")

                    translations = await self.translation_stage.process_languages(
                        target_languages=job.target_languages,
                        source_text=result.original_text,
                        source_language=result.original_language,
                        audio_hash=f"{job_id}_{result.original_duration_ms}",
                        voice_model=voice_model,
                        message_id=job_id,
                        attachment_id=job_id,
                        model_type="medium",
                        cloning_params=None,
                        max_workers=min(len(job.target_languages), 4),
                        source_audio_path=audio_path,
                        on_translation_ready=self._announce_text(job)
                    )

                    logger.info(f"[PIPELINE] ✅ Mono-speaker: {len(translations)} langues traduites")

                # ═══════════════════════════════════════════════════════════
                # Convertir TranslatedAudioVersion vers format dict attendu
                # ═══════════════════════════════════════════════════════════
                for lang, translated_audio in translations.items():
                    result.translations[lang] = {
                        "language": lang,
                        "translated_text": translated_audio.translated_text,
                        "audio_path": translated_audio.audio_path,
                        "audio_url": translated_audio.audio_url,
                        "audio_mime_type": translated_audio.audio_mime_type,
                        "duration_ms": translated_audio.duration_ms,
                        "voice_cloned": translated_audio.voice_cloned,
                        "voice_quality": translated_audio.voice_quality,
                        "segments": translated_audio.segments,
                        "success": True
                    }

            except Exception as e:
                logger.error(f"[PIPELINE] ❌ Erreur traitement audio: {e}")
                import traceback
                traceback.print_exc()

            for target_lang in job.target_languages:
                result.translations.setdefault(target_lang, {"error": VOICE_LANGUAGE_FAILED, "success": False})

            # ═══════════════════════════════════════════════════════════════
            # ÉTAPE 5: FINALISER
            # ═══════════════════════════════════════════════════════════════
            await self._update_job_progress(job, "encode_output", 95)

            processing_time = int((time.time() - start_time) * 1000)
            result.processing_time_ms = processing_time

            job._pipeline_result = result
            if not any(translation["success"] for translation in result.translations.values()):
                raise EveryLanguageFailed(VOICE_LANGUAGE_FAILED)

            # Marquer comme terminé
            job.status = JobStatus.COMPLETED
            job.progress = 100
            job.current_step = "completed"
            job.completed_at = datetime.now(timezone.utc)
            job.result = result.to_dict()

            # Stats
            self._stats["jobs_completed"] += 1
            self._stats["total_processing_time_ms"] += processing_time
            self._stats["avg_processing_time_ms"] = (
                self._stats["total_processing_time_ms"] // self._stats["jobs_completed"]
            )

            logger.info(f"[PIPELINE] ✅ Job terminé: {job_id} ({processing_time}ms)")

            # CRITIQUE: Notifier via callback (pour publier via ZMQ PUB)
            if self.on_job_completed:
                try:
                    await self.on_job_completed(job)
                    logger.debug(f"[PIPELINE] 📤 Callback de complétion appelé pour {job_id}")
                except Exception as e:
                    logger.error(f"[PIPELINE] ❌ Erreur callback complétion: {e}")

            # Webhook callback HTTP (optionnel)
            if job.webhook_url:
                await self._send_webhook(job)

        except Exception as e:
            logger.error(f"[PIPELINE] ❌ Job échoué: {job_id} - {e}")
            import traceback
            traceback.print_exc()

            job.status = JobStatus.FAILED
            every_language_failed = isinstance(e, EveryLanguageFailed)
            job.error = VOICE_LANGUAGE_FAILED if every_language_failed else VOICE_JOB_FAILED
            job.error_code = "translation_failed" if every_language_failed else type(e).__name__
            job.completed_at = datetime.now(timezone.utc)
            self._stats["jobs_failed"] += 1

            # CRITIQUE: Notifier via callback même en cas d'échec
            if self.on_job_completed:
                try:
                    await self.on_job_completed(job)
                    logger.debug(f"[PIPELINE] 📤 Callback d'échec appelé pour {job_id}")
                except Exception as callback_error:
                    logger.error(f"[PIPELINE] ❌ Erreur callback échec: {callback_error}")

            # Webhook callback HTTP (erreur, optionnel)
            if job.webhook_url:
                await self._send_webhook(job)

    # ═══════════════════════════════════════════════════════════════════════════
    # NOTE: _process_single_language() SUPPRIMÉE - OBSOLÈTE
    # ═══════════════════════════════════════════════════════════════════════════
    # Cette méthode a été remplacée par l'architecture réutilisable qui unifie
    # les deux pipelines (ZMQ et HTTP) :
    #
    # - Mono-speaker  : translation_stage.process_languages()
    # - Multi-speaker : process_multi_speaker_audio() + translation_stage
    #
    # L'architecture réutilisable :
    # 1. Évite la duplication de code
    # 2. Garantit le même comportement sur les deux APIs
    # 3. Supporte automatiquement le multi-speaker avec clonage vocal par speaker
    # 4. Inclut la re-transcription avec segments fins et timestamps
    #
    # Voir _process_job() lignes 523-640 pour la nouvelle implémentation.
    # ═══════════════════════════════════════════════════════════════════════════

    async def _prepare_audio_input(self, job: TranslationJob) -> Optional[str]:
        """Prépare l'input audio (télécharge si nécessaire)"""
        if job.audio_path and os.path.exists(job.audio_path):
            return job.audio_path

        if job.audio_base64:
            # Décoder le base64
            temp_path = self.audio_output_dir / f"input_{job.id}.wav"
            audio_data = base64.b64decode(job.audio_base64)
            job.owns_audio = True
            job.audio_path = str(temp_path)
            return await asyncio.to_thread(write_recording, temp_path, audio_data)

        if job.audio_url:
            # TODO: Télécharger depuis l'URL
            logger.warning("[PIPELINE] Téléchargement URL non implémenté")
            return None

        return None

    async def _update_job_progress(self, job: TranslationJob, step: str, progress: int):
        """Met à jour la progression d'un job"""
        job.current_step = step
        job.progress = progress
        if step not in job.steps_completed:
            job.steps_completed.append(step)

    async def _send_webhook(self, job: TranslationJob):
        """Envoie le callback webhook via le garde de #18772 (jamais d'exception)."""
        if not job.webhook_url:
            return
        await send_job_webhook(job.webhook_url, webhook_payload(job))

    @staticmethod
    def _requested_job_id(job_id: Optional[str]) -> Optional[str]:
        """L'UUID du demandeur, qui peut ainsi inscrire la tâche AVANT de l'envoyer (#26330)."""
        try:
            return str(uuid.UUID(job_id)) if job_id else None
        except (ValueError, AttributeError, TypeError):
            return None

    def _generate_job_id(self) -> str:
        """Identifiant opaque (#19292) : aucun fragment de l'utilisateur ni de l'heure."""
        return f"mshy_{uuid.uuid4().hex}"

    def _generate_output_filename(
        self,
        job: TranslationJob,
        target_lang: str,
        message_id: str = None,
        attachment_id: str = None,
        profile_id: str = None,
        ext: str = "mp3"
    ) -> str:
        """
        Génère un nom de fichier de sortie avec métadonnées.
        Format: mshy_gen_{version}_{embedding}_{userId}_{lang}_{jobId}[_msg{id}][_att{id}][_prof{id}]_{timestamp}.{ext}
        """
        msg_id = message_id or job.callback_metadata.get('message_id', '')
        att_id = attachment_id or job.callback_metadata.get('attachment_id', '')
        prof_id = profile_id or job.callback_metadata.get('profile_id', '')
        timestamp = datetime.now().strftime("%Y%m%d%H%M%S")

        # Base: model_version contient déjà "mshy_gen_v1", pas besoin de préfixe supplémentaire
        base = f"{job.model_version}_{job.embedding_type}_{job.user_id[:8]}_{target_lang}_{job.id[-8:]}"

        # Ajouter les détails d'attachement si disponibles
        details = []
        if msg_id:
            details.append(f"msg{msg_id[:8]}")
        if att_id:
            details.append(f"att{att_id[:8]}")
        if prof_id:
            details.append(f"prof{prof_id[:8]}")

        if details:
            return f"{base}_{'_'.join(details)}_{timestamp}.{ext}"
        else:
            return f"{base}_{timestamp}.{ext}"

    async def translate_sync(
        self,
        user_id: str,
        audio_path: str,
        target_languages: List[str],
        generate_voice_clone: bool = False,
        source_language: Optional[str] = None,
        mobile_transcription: Optional[Dict[str, Any]] = None,
        original_sender_id: Optional[str] = None
    ) -> PipelineResult:
        """
        Traduction synchrone (attend le résultat).

        Pour les cas où l'async n'est pas nécessaire.
        """
        # Créer un job
        job = await self.submit_job(
            user_id=user_id,
            audio_path=audio_path,
            target_languages=target_languages,
            source_language=source_language,
            generate_voice_clone=generate_voice_clone,
            priority=JobPriority.HIGH,
            mobile_transcription=mobile_transcription,
            original_sender_id=original_sender_id
        )

        # Attendre la fin. Le résultat part dans la réponse : la tâche, qui en porte
        # le texte, ne reste pas en mémoire après elle (#21818).
        job_id = job.id
        try:
            while job.status in [JobStatus.PENDING, JobStatus.PROCESSING]:
                await asyncio.sleep(0.1)
                job = await self.get_job(job_id)
        finally:
            async with self._jobs_lock:
                self._jobs.pop(job_id, None)

        if job.status == JobStatus.COMPLETED:
            # Prefer the in-process PipelineResult ref over reconstructing from the
            # Gateway-format dict (which uses camelCase keys that don't match the
            # dataclass __init__).
            if job._pipeline_result is not None:
                return job._pipeline_result
            return PipelineResult(job_id=job.id)
        else:
            raise Exception(f"Job failed: {job.error}")

    async def get_queue_status(self) -> Dict[str, Any]:
        """Retourne le status de la queue"""
        async with self._jobs_lock:
            pending = sum(1 for j in self._jobs.values() if j.status == JobStatus.PENDING)
            processing = sum(1 for j in self._jobs.values() if j.status == JobStatus.PROCESSING)
            completed = sum(1 for j in self._jobs.values() if j.status == JobStatus.COMPLETED)
            failed = sum(1 for j in self._jobs.values() if j.status == JobStatus.FAILED)

            return {
                "queue_size": pending,
                "processing": processing,
                "completed_total": completed,
                "failed_total": failed,
                "workers_active": len(self._workers),
                "workers_max": self.max_concurrent_jobs
            }

    async def get_stats(self) -> Dict[str, Any]:
        """Retourne les statistiques du service"""
        queue_status = await self.get_queue_status()
        return {
            "service": "TranslationPipelineService",
            "initialized": self.is_initialized,
            "running": self._running,
            **queue_status,
            **self._stats
        }

    async def cleanup_old_jobs(self):
        """Nettoie les vieux jobs terminés"""
        cutoff = datetime.now(timezone.utc) - timedelta(hours=self._job_ttl_hours)

        async with self._jobs_lock:
            to_remove = []
            for job_id, job in self._jobs.items():
                if job.status in [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED]:
                    if job.completed_at and job.completed_at.astimezone(timezone.utc) < cutoff:
                        to_remove.append(job_id)

            for job_id in to_remove:
                del self._jobs[job_id]

            if to_remove:
                logger.info(f"[PIPELINE] 🧹 {len(to_remove)} vieux jobs nettoyés")

    async def close(self):
        """Arrête le service proprement"""
        logger.info("[PIPELINE] 🛑 Arrêt du pipeline...")

        self._running = False

        # Annuler les workers
        for worker in self._workers:
            worker.cancel()

        # Attendre que les workers se terminent
        if self._workers:
            await asyncio.gather(*self._workers, return_exceptions=True)

        self._workers.clear()
        self.is_initialized = False
        logger.info("[PIPELINE] ✅ Pipeline arrêté")


# Fonction helper pour obtenir l'instance singleton
def get_translation_pipeline_service() -> TranslationPipelineService:
    """Retourne l'instance singleton du service de pipeline"""
    return TranslationPipelineService()
