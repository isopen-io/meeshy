#!/usr/bin/env python3
"""
Test 26 - Translation Pipeline Service Tests
Comprehensive unit tests for the TranslationPipelineService (translation_pipeline_service.py)
Target: >65% code coverage

Tests cover:
- JobStatus and JobPriority enums
- TranslationJob dataclass
- PipelineResult dataclass
- TranslationPipelineService (singleton, initialization, workers, jobs, queue)
- Pipeline steps (validate, transcribe, clone, translate, TTS)
- Error handling and edge cases
- Webhook callbacks
- Statistics and cleanup
"""

import re
import sys
import os
import logging
import asyncio
import pytest
import json
import time
import uuid
import base64
import tempfile
from pathlib import Path
from datetime import datetime, timedelta
from unittest.mock import MagicMock, AsyncMock, patch, PropertyMock
from dataclasses import dataclass

# Add src directory to path
sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

# Configure logging
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


# ============================================================================
# FIXTURES
# ============================================================================

@pytest.fixture
def reset_singleton():
    """Reset the singleton instance before and after each test"""
    from services.translation_pipeline_service import TranslationPipelineService
    # Save original
    original_instance = TranslationPipelineService._instance
    # Reset before test
    TranslationPipelineService._instance = None
    yield
    # Restore after test
    TranslationPipelineService._instance = original_instance


@pytest.fixture
def mock_transcription_service():
    """Mock transcription service for testing"""
    service = MagicMock()

    @dataclass
    class MockTranscription:
        text: str = "Hello world"
        language: str = "en"
        duration_ms: int = 3000
        confidence: float = 0.95

    service.transcribe = AsyncMock(return_value=MockTranscription())
    return service


@pytest.fixture
def mock_voice_clone_service():
    """Mock voice clone service for testing"""
    service = MagicMock()

    @dataclass
    class MockVoiceModel:
        quality_score: float = 0.92
        version: int = 1
        profile_id: str = "profile_123"

    service.get_or_create_voice_model = AsyncMock(return_value=MockVoiceModel())
    return service


@pytest.fixture
def mock_tts_service():
    """Mock TTS service for testing"""
    service = MagicMock()

    @dataclass
    class MockTTSResult:
        audio_path: str = "/tmp/test_audio.mp3"
        audio_url: str = "http://example.com/audio.mp3"
        duration_ms: int = 3500
        voice_cloned: bool = True

    service.synthesize_with_voice = AsyncMock(return_value=MockTTSResult())
    service.synthesize = AsyncMock(return_value=MockTTSResult())
    return service


@pytest.fixture
def mock_translation_service():
    """Mock translation service for testing"""
    service = MagicMock()

    async def mock_translate(**kwargs):
        return {
            'translated_text': f"[FR] {kwargs.get('text', '')}",
            'confidence': 0.95,
            'detected_language': 'en'
        }

    service.translate_with_structure = AsyncMock(side_effect=mock_translate)
    return service


@pytest.fixture
def temp_audio_dir():
    """Create a temporary directory for audio output"""
    with tempfile.TemporaryDirectory() as tmpdir:
        yield tmpdir


@pytest.fixture
def pipeline_service(reset_singleton, temp_audio_dir, mock_transcription_service,
                     mock_voice_clone_service, mock_tts_service, mock_translation_service):
    """Create a pipeline service with all mocked dependencies"""
    from services.translation_pipeline_service import TranslationPipelineService

    service = TranslationPipelineService(
        max_concurrent_jobs=2,
        audio_output_dir=temp_audio_dir,
        transcription_service=mock_transcription_service,
        voice_clone_service=mock_voice_clone_service,
        tts_service=mock_tts_service,
        translation_service=mock_translation_service
    )
    return service


# ============================================================================
# TEST ENUMS
# ============================================================================

class TestJobStatusEnum:
    """Tests for JobStatus enum"""

    def test_job_status_values(self):
        """Test JobStatus enum values"""
        logger.info("Test 26.1: JobStatus enum values")
        from services.translation_pipeline_service import JobStatus

        assert JobStatus.PENDING.value == "pending"
        assert JobStatus.PROCESSING.value == "processing"
        assert JobStatus.COMPLETED.value == "completed"
        assert JobStatus.FAILED.value == "failed"
        assert JobStatus.CANCELLED.value == "cancelled"
        logger.info("JobStatus values OK")

    def test_job_status_str_inheritance(self):
        """Test JobStatus inherits from str"""
        from services.translation_pipeline_service import JobStatus

        # Should be able to use as string
        assert isinstance(JobStatus.PENDING, str)
        assert JobStatus.PENDING == "pending"


class TestJobPriorityEnum:
    """Tests for JobPriority enum"""

    def test_job_priority_values(self):
        """Test JobPriority enum values"""
        logger.info("Test 26.2: JobPriority enum values")
        from services.translation_pipeline_service import JobPriority

        assert JobPriority.LOW.value == 0
        assert JobPriority.NORMAL.value == 1
        assert JobPriority.HIGH.value == 2
        assert JobPriority.URGENT.value == 3
        logger.info("JobPriority values OK")

    def test_job_priority_comparison(self):
        """Test JobPriority comparison"""
        from services.translation_pipeline_service import JobPriority

        assert JobPriority.LOW < JobPriority.NORMAL
        assert JobPriority.NORMAL < JobPriority.HIGH
        assert JobPriority.HIGH < JobPriority.URGENT


# ============================================================================
# TEST TRANSLATION JOB DATACLASS
# ============================================================================

class TestTranslationJob:
    """Tests for TranslationJob dataclass"""

    def test_job_creation_minimal(self):
        """Test TranslationJob creation with minimal fields"""
        logger.info("Test 26.3: TranslationJob minimal creation")
        from services.translation_pipeline_service import TranslationJob, JobStatus, JobPriority

        job = TranslationJob(
            id="job_123",
            user_id="user_456"
        )

        assert job.id == "job_123"
        assert job.user_id == "user_456"
        assert job.status == JobStatus.PENDING
        assert job.priority == JobPriority.NORMAL
        assert job.progress == 0
        assert job.target_languages == []
        logger.info("TranslationJob minimal OK")

    def test_job_creation_full(self):
        """Test TranslationJob creation with all fields"""
        logger.info("Test 26.4: TranslationJob full creation")
        from services.translation_pipeline_service import TranslationJob, JobStatus, JobPriority

        job = TranslationJob(
            id="job_full",
            user_id="user_full",
            status=JobStatus.PROCESSING,
            priority=JobPriority.HIGH,
            audio_path="/path/to/audio.wav",
            audio_url="http://example.com/audio.wav",
            audio_base64="YXVkaW9fZGF0YQ==",
            source_language="en",
            target_languages=["fr", "es", "de"],
            generate_voice_clone=True,
            webhook_url="http://webhook.example.com",
            callback_metadata={"key": "value"},
            progress=50,
            current_step="translate_text"
        )

        assert job.status == JobStatus.PROCESSING
        assert job.priority == JobPriority.HIGH
        assert len(job.target_languages) == 3
        assert job.generate_voice_clone is True
        assert job.webhook_url == "http://webhook.example.com"
        assert job.callback_metadata == {"key": "value"}
        logger.info("TranslationJob full OK")

    def test_job_to_dict(self):
        """Test TranslationJob to_dict method"""
        logger.info("Test 26.5: TranslationJob to_dict")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        job = TranslationJob(
            id="job_dict",
            user_id="user_dict",
            target_languages=["fr"],
            webhook_url="http://example.com/webhook"
        )

        job_dict = job.to_dict()

        assert job_dict['id'] == "job_dict"
        assert job_dict['user_id'] == "user_dict"
        assert job_dict['status'] == "pending"
        assert job_dict['priority'] == 1
        assert job_dict['progress'] == 0
        assert job_dict['target_languages'] == ["fr"]
        assert job_dict['webhook_url'] == "http://example.com/webhook"
        assert 'created_at' in job_dict
        logger.info("TranslationJob to_dict OK")

    def test_job_to_dict_with_timestamps(self):
        """Test TranslationJob to_dict with started_at and completed_at"""
        from services.translation_pipeline_service import TranslationJob, JobStatus

        job = TranslationJob(
            id="job_timestamps",
            user_id="user_timestamps",
            started_at=datetime.now(),
            completed_at=datetime.now()
        )

        job_dict = job.to_dict()

        assert job_dict['started_at'] is not None
        assert job_dict['completed_at'] is not None


# ============================================================================
# TEST PIPELINE RESULT DATACLASS
# ============================================================================

class TestPipelineResult:
    """Tests for PipelineResult dataclass"""

    def test_result_creation_minimal(self):
        """Test PipelineResult creation with minimal fields"""
        logger.info("Test 26.6: PipelineResult minimal creation")
        from services.translation_pipeline_service import PipelineResult

        result = PipelineResult(job_id="job_123")

        assert result.job_id == "job_123"
        assert result.success is True
        assert result.original_text == ""
        assert result.translations == {}
        logger.info("PipelineResult minimal OK")

    def test_result_creation_full(self):
        """Test PipelineResult creation with all fields"""
        logger.info("Test 26.7: PipelineResult full creation")
        from services.translation_pipeline_service import PipelineResult

        result = PipelineResult(
            job_id="job_full",
            success=True,
            original_text="Hello world",
            original_language="en",
            original_duration_ms=3000,
            transcription_confidence=0.95,
            translations={"fr": {"text": "Bonjour monde"}},
            voice_cloned=True,
            voice_quality=0.92,
            voice_model_version=1,
            processing_time_ms=5000
        )

        assert result.original_text == "Hello world"
        assert result.voice_cloned is True
        assert result.voice_quality == 0.92
        assert result.processing_time_ms == 5000
        logger.info("PipelineResult full OK")

    def test_result_to_dict(self):
        """Test PipelineResult to_dict method (Gateway VoiceTranslationResult format)"""
        logger.info("Test 26.8: PipelineResult to_dict")
        from services.translation_pipeline_service import PipelineResult

        result = PipelineResult(
            job_id="job_dict",
            original_text="Test",
            original_language="en",
            translations={"fr": {"translated_text": "Test FR", "audio_base64": "abc", "duration_ms": 2000, "voice_cloned": True, "voice_quality": 0.9}},
            voice_cloned=True,
            processing_time_ms=1000
        )

        result_dict = result.to_dict()

        # New Gateway format: VoiceTranslationResult
        assert result_dict['translationId'] == "job_dict"
        assert result_dict['originalAudio']['transcription'] == "Test"
        assert result_dict['originalAudio']['language'] == "en"
        assert result_dict['voiceProfile'] is not None  # voice_cloned=True
        assert result_dict['processingTimeMs'] == 1000

        # translations is now an array of translation entries
        assert isinstance(result_dict['translations'], list)
        assert len(result_dict['translations']) == 1
        assert result_dict['translations'][0]['targetLanguage'] == "fr"
        assert result_dict['translations'][0]['translatedText'] == "Test FR"
        logger.info("PipelineResult to_dict OK")


# ============================================================================
# TEST PIPELINE RESULT ROUNDTRIP (REGRESSION: translationId kwarg crash)
# ============================================================================

class TestPipelineResultRoundtrip:
    """
    Regression tests for the production crash:
        TypeError: PipelineResult.__init__() got an unexpected keyword argument 'translationId'

    Root cause: _process_job stored result.to_dict() (Gateway format with camelCase keys)
    into job.result, then translate_sync rebuilt the dataclass via
    `PipelineResult(**job.result)`, but the dataclass __init__ only accepts the internal
    snake_case fields (job_id, original_text, ...).

    Fix: keep job.result in Gateway format for the ZMQ publish path (voice_translation_completed),
    but stash the original PipelineResult instance in a private TranslationJob field so
    translate_sync can return it without round-tripping through kwargs.
    """

    def test_to_dict_output_breaks_kwargs_constructor(self):
        """Gateway-format dict (to_dict()) MUST crash when fed back as kwargs.

        This locks the symptom we observed in prod and prevents anyone from
        reintroducing `PipelineResult(**job.result)` after job.result was set
        from `to_dict()`.
        """
        from services.translation_pipeline_service import PipelineResult

        result = PipelineResult(
            job_id="job_repro",
            original_text="Hello",
            original_language="en",
            translations={
                "fr": {
                    "translated_text": "Salut",
                    "duration_ms": 1000,
                    "voice_cloned": True,
                    "voice_quality": 0.9,
                }
            },
            voice_cloned=True,
            processing_time_ms=42,
        )

        gateway_dict = result.to_dict()
        # Sanity: Gateway format uses camelCase + translationId (NOT job_id).
        assert "translationId" in gateway_dict
        assert "job_id" not in gateway_dict

        with pytest.raises(TypeError) as exc_info:
            PipelineResult(**gateway_dict)
        assert "translationId" in str(exc_info.value)

    def test_pipeline_result_kwargs_compat_with_asdict(self):
        """asdict(PipelineResult) MUST round-trip cleanly via the kwargs constructor."""
        from dataclasses import asdict
        from services.translation_pipeline_service import PipelineResult

        original = PipelineResult(
            job_id="job_round",
            original_text="Hello",
            original_language="en",
            original_duration_ms=3000,
            transcription_confidence=0.95,
            translations={"fr": {"translated_text": "Salut"}},
            voice_cloned=True,
            voice_quality=0.92,
            voice_model_version=1,
            processing_time_ms=42,
        )

        stored = asdict(original)
        restored = PipelineResult(**stored)

        assert restored.job_id == original.job_id
        assert restored.original_text == original.original_text
        assert restored.original_language == original.original_language
        assert restored.translations == original.translations
        assert restored.voice_cloned == original.voice_cloned
        assert restored.voice_quality == original.voice_quality
        assert restored.processing_time_ms == original.processing_time_ms

    def test_translation_job_carries_pipeline_result_reference(self):
        """TranslationJob exposes a private `_pipeline_result` slot so translate_sync can
        return the original PipelineResult without rebuilding it from a Gateway-format dict.
        """
        from services.translation_pipeline_service import (
            TranslationJob,
            JobStatus,
            JobPriority,
            PipelineResult,
        )

        job = TranslationJob(
            id="job_xyz",
            user_id="u_1",
            audio_base64=None,
            target_languages=["fr"],
            source_language="en",
            status=JobStatus.PROCESSING,
            priority=JobPriority.NORMAL,
        )

        # _pipeline_result must exist as a field (default None), not blow up on access.
        assert hasattr(job, "_pipeline_result")
        assert job._pipeline_result is None

        # Assigning a PipelineResult must round-trip identically.
        pr = PipelineResult(job_id=job.id, original_text="hi")
        job._pipeline_result = pr
        assert job._pipeline_result is pr

    @pytest.mark.asyncio
    async def test_translate_sync_returns_pipeline_result_from_private_ref(
        self, reset_singleton, temp_audio_dir
    ):
        """translate_sync must return the PipelineResult stored in `_pipeline_result`,
        not crash by feeding the Gateway-format job.result back through kwargs.
        """
        from services.translation_pipeline_service import (
            TranslationPipelineService,
            TranslationJob,
            JobStatus,
            JobPriority,
            PipelineResult,
        )

        service = TranslationPipelineService(
            max_concurrent_jobs=1,
            audio_output_dir=temp_audio_dir,
        )

        # Stub a completed job WITHOUT running the actual ML pipeline. This is
        # what _process_job is responsible for setting up in production.
        pr = PipelineResult(
            job_id="stub_job",
            original_text="bonjour",
            original_language="fr",
            translations={
                "en": {
                    "translated_text": "hello",
                    "duration_ms": 500,
                    "voice_cloned": False,
                    "voice_quality": 0.0,
                }
            },
            processing_time_ms=1234,
        )

        job = TranslationJob(
            id="stub_job",
            user_id="u_1",
            audio_base64=None,
            target_languages=["en"],
            source_language="fr",
            status=JobStatus.COMPLETED,
            priority=JobPriority.NORMAL,
        )
        job.result = pr.to_dict()           # Gateway format (what ZMQ publishes)
        job._pipeline_result = pr           # Private ref (used by translate_sync)
        job.completed_at = datetime.now()

        async with service._jobs_lock:
            service._jobs[job.id] = job

        # Bypass submit_job by patching it to return our pre-completed job.
        async def fake_submit_job(**_kwargs):
            return job

        service.submit_job = fake_submit_job  # type: ignore[assignment]

        returned = await service.translate_sync(
            user_id="u_1",
            audio_path="/tmp/does_not_matter.wav",
            target_languages=["en"],
            source_language="fr",
        )

        assert isinstance(returned, PipelineResult)
        assert returned.job_id == pr.job_id
        assert returned.original_text == pr.original_text
        assert returned.translations == pr.translations
        assert returned.processing_time_ms == pr.processing_time_ms
        # Le texte est parti dans la réponse : rien n'en reste en mémoire.
        assert await service.get_job(job.id) is None


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - SINGLETON
# ============================================================================

class TestTranslationPipelineServiceSingleton:
    """Tests for TranslationPipelineService singleton pattern"""

    def test_singleton_pattern(self, reset_singleton, temp_audio_dir):
        """Test that service uses singleton pattern"""
        logger.info("Test 26.9: Singleton pattern")
        from services.translation_pipeline_service import TranslationPipelineService

        service1 = TranslationPipelineService(
            max_concurrent_jobs=2,
            audio_output_dir=temp_audio_dir
        )
        service2 = TranslationPipelineService(
            max_concurrent_jobs=5,  # Different config
            audio_output_dir=temp_audio_dir
        )

        # Should be the same instance
        assert service1 is service2
        # Config should not change after first init
        assert service1.max_concurrent_jobs == 2
        logger.info("Singleton pattern OK")

    def test_get_translation_pipeline_service(self, reset_singleton):
        """Test get_translation_pipeline_service helper function"""
        logger.info("Test 26.10: get_translation_pipeline_service")
        from services.translation_pipeline_service import (
            TranslationPipelineService,
            get_translation_pipeline_service
        )

        service = get_translation_pipeline_service()

        assert service is not None
        assert isinstance(service, TranslationPipelineService)
        logger.info("get_translation_pipeline_service OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - INITIALIZATION
# ============================================================================

class TestTranslationPipelineServiceInit:
    """Tests for TranslationPipelineService initialization"""

    def test_service_init_defaults(self, reset_singleton):
        """Test service initialization with default values"""
        logger.info("Test 26.11: Service init defaults")
        from services.translation_pipeline_service import TranslationPipelineService

        service = TranslationPipelineService()

        assert service.max_concurrent_jobs > 0
        assert service.audio_output_dir.exists()
        assert service.is_initialized is False
        assert service._running is False
        logger.info("Service init defaults OK")

    def test_service_init_custom_config(self, reset_singleton, temp_audio_dir):
        """Test service initialization with custom config"""
        logger.info("Test 26.12: Service init custom config")
        from services.translation_pipeline_service import TranslationPipelineService

        mock_trans = MagicMock()
        mock_voice = MagicMock()
        mock_tts = MagicMock()
        mock_translation = MagicMock()

        service = TranslationPipelineService(
            max_concurrent_jobs=5,
            audio_output_dir=temp_audio_dir,
            transcription_service=mock_trans,
            voice_clone_service=mock_voice,
            tts_service=mock_tts,
            translation_service=mock_translation
        )

        assert service.max_concurrent_jobs == 5
        assert str(service.audio_output_dir) == temp_audio_dir
        assert service.transcription_service == mock_trans
        assert service.voice_clone_service == mock_voice
        assert service.tts_service == mock_tts
        assert service.translation_service == mock_translation
        logger.info("Service init custom config OK")

    def test_set_services(self, reset_singleton, temp_audio_dir):
        """Test set_services method"""
        logger.info("Test 26.13: set_services")
        from services.translation_pipeline_service import TranslationPipelineService

        service = TranslationPipelineService(
            audio_output_dir=temp_audio_dir
        )

        mock_trans = MagicMock()
        mock_voice = MagicMock()
        mock_tts = MagicMock()
        mock_translation = MagicMock()

        service.set_services(
            transcription_service=mock_trans,
            voice_clone_service=mock_voice,
            tts_service=mock_tts,
            translation_service=mock_translation
        )

        assert service.transcription_service == mock_trans
        assert service.voice_clone_service == mock_voice
        assert service.tts_service == mock_tts
        assert service.translation_service == mock_translation
        logger.info("set_services OK")

    @pytest.mark.asyncio
    async def test_initialize(self, reset_singleton, temp_audio_dir):
        """Test initialize method"""
        logger.info("Test 26.14: initialize")
        from services.translation_pipeline_service import TranslationPipelineService

        service = TranslationPipelineService(
            max_concurrent_jobs=2,
            audio_output_dir=temp_audio_dir
        )

        result = await service.initialize()

        assert result is True
        assert service.is_initialized is True
        assert service._running is True
        assert service._job_queue is not None
        assert service._worker_semaphore is not None
        assert len(service._workers) == 2

        # Clean up
        await service.close()
        logger.info("initialize OK")

    @pytest.mark.asyncio
    async def test_initialize_already_initialized(self, reset_singleton, temp_audio_dir):
        """Test initialize when already initialized"""
        logger.info("Test 26.15: initialize already initialized")
        from services.translation_pipeline_service import TranslationPipelineService

        service = TranslationPipelineService(
            max_concurrent_jobs=2,
            audio_output_dir=temp_audio_dir
        )

        await service.initialize()

        # Second call should return True immediately
        result = await service.initialize()

        assert result is True

        # Clean up
        await service.close()
        logger.info("initialize already initialized OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - JOB SUBMISSION
# ============================================================================

class TestTranslationPipelineServiceJobSubmission:
    """Tests for job submission"""

    @pytest.mark.asyncio
    async def test_submit_job_basic(self, pipeline_service):
        """Test basic job submission"""
        logger.info("Test 26.16: submit_job basic")

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_123",
            audio_path="/tmp/test.wav",
            target_languages=["fr"]
        )

        assert job is not None
        assert job.user_id == "user_123"
        assert job.audio_path == "/tmp/test.wav"
        assert job.target_languages == ["fr"]
        assert "mshy_" in job.id

        await pipeline_service.close()
        logger.info("submit_job basic OK")

    @pytest.mark.asyncio
    async def test_submit_job_with_base64(self, pipeline_service):
        """Test job submission with base64 audio"""
        logger.info("Test 26.17: submit_job with base64")

        await pipeline_service.initialize()

        audio_base64 = base64.b64encode(b"fake_audio_data").decode('utf-8')

        job = await pipeline_service.submit_job(
            user_id="user_base64",
            audio_base64=audio_base64,
            target_languages=["es"]
        )

        assert job.audio_base64 == audio_base64

        await pipeline_service.close()
        logger.info("submit_job with base64 OK")

    @pytest.mark.asyncio
    async def test_submit_job_with_url(self, pipeline_service):
        """Test job submission with audio URL"""
        logger.info("Test 26.18: submit_job with URL")

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_url",
            audio_url="http://example.com/audio.wav",
            target_languages=["de"]
        )

        assert job.audio_url == "http://example.com/audio.wav"

        await pipeline_service.close()
        logger.info("submit_job with URL OK")

    @pytest.mark.asyncio
    async def test_submit_job_no_audio(self, pipeline_service):
        """Test job submission with no audio raises error"""
        logger.info("Test 26.19: submit_job no audio")

        await pipeline_service.initialize()

        with pytest.raises(ValueError, match="Au moins un input audio requis"):
            await pipeline_service.submit_job(
                user_id="user_no_audio",
                target_languages=["fr"]
            )

        await pipeline_service.close()
        logger.info("submit_job no audio OK")

    @pytest.mark.asyncio
    async def test_submit_job_default_languages(self, pipeline_service):
        """Test job submission with default target languages"""
        logger.info("Test 26.20: submit_job default languages")

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_default",
            audio_path="/tmp/test.wav"
            # No target_languages specified
        )

        assert job.target_languages == ["en"]

        await pipeline_service.close()
        logger.info("submit_job default languages OK")

    @pytest.mark.asyncio
    async def test_submit_job_with_webhook(self, pipeline_service, monkeypatch):
        """Test job submission with an allowed webhook (#18772)"""
        monkeypatch.setenv("TRANSLATOR_WEBHOOK_ALLOWED_HOSTS", "webhook.example.com")
        logger.info("Test 26.21: submit_job with webhook")

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_webhook",
            audio_path="/tmp/test.wav",
            target_languages=["fr"],
            webhook_url="https://webhook.example.com/callback",
            callback_metadata={"request_id": "req_123"}
        )

        assert job.webhook_url == "https://webhook.example.com/callback"
        assert job.callback_metadata == {"request_id": "req_123"}

        await pipeline_service.close()
        logger.info("submit_job with webhook OK")

    @pytest.mark.asyncio
    async def test_submit_job_with_priority(self, pipeline_service):
        """Test job submission with priority"""
        logger.info("Test 26.22: submit_job with priority")
        from services.translation_pipeline_service import JobPriority

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_priority",
            audio_path="/tmp/test.wav",
            target_languages=["fr"],
            priority=JobPriority.URGENT
        )

        assert job.priority == JobPriority.URGENT

        await pipeline_service.close()
        logger.info("submit_job with priority OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - JOB MANAGEMENT
# ============================================================================

class TestTranslationPipelineServiceJobManagement:
    """Tests for job management"""

    @pytest.mark.asyncio
    async def test_get_job(self, pipeline_service):
        """Test getting a job by ID"""
        logger.info("Test 26.23: get_job")

        await pipeline_service.initialize()

        job = await pipeline_service.submit_job(
            user_id="user_get",
            audio_path="/tmp/test.wav",
            target_languages=["fr"]
        )

        retrieved_job = await pipeline_service.get_job(job.id)

        assert retrieved_job is not None
        assert retrieved_job.id == job.id

        await pipeline_service.close()
        logger.info("get_job OK")

    @pytest.mark.asyncio
    async def test_get_job_not_found(self, pipeline_service):
        """Test getting a non-existent job"""
        logger.info("Test 26.24: get_job not found")

        await pipeline_service.initialize()

        job = await pipeline_service.get_job("non_existent_job_id")

        assert job is None

        await pipeline_service.close()
        logger.info("get_job not found OK")

    @pytest.mark.asyncio
    async def test_cancel_job_pending(self, pipeline_service):
        """Test cancelling a pending job"""
        logger.info("Test 26.25: cancel_job pending")
        from services.translation_pipeline_service import JobStatus

        await pipeline_service.initialize()

        # Submit job but don't process it yet
        job = await pipeline_service.submit_job(
            user_id="user_cancel",
            audio_path="/tmp/test.wav",
            target_languages=["fr"]
        )

        # Cancel before processing
        result = await pipeline_service.cancel_job(job.id)

        # Note: The job might already be processing by workers, so check both cases
        if result:
            cancelled_job = await pipeline_service.get_job(job.id)
            assert cancelled_job.status == JobStatus.CANCELLED

        await pipeline_service.close()
        logger.info("cancel_job pending OK")

    @pytest.mark.asyncio
    async def test_cancel_job_not_found(self, pipeline_service):
        """Test cancelling a non-existent job"""
        logger.info("Test 26.26: cancel_job not found")

        await pipeline_service.initialize()

        result = await pipeline_service.cancel_job("non_existent_job_id")

        assert result is False

        await pipeline_service.close()
        logger.info("cancel_job not found OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - AUDIO INPUT PREPARATION
# ============================================================================

class TestTranslationPipelineServiceAudioInput:
    """Tests for audio input preparation"""

    @pytest.mark.asyncio
    async def test_prepare_audio_input_path(self, pipeline_service, temp_audio_dir):
        """Test preparing audio from file path"""
        logger.info("Test 26.27: prepare_audio_input path")
        from services.translation_pipeline_service import TranslationJob

        # Create a test audio file
        audio_path = Path(temp_audio_dir) / "test_audio.wav"
        audio_path.write_bytes(b"fake_audio_data")

        job = TranslationJob(
            id="job_path",
            user_id="user_path",
            audio_path=str(audio_path)
        )

        result = await pipeline_service._prepare_audio_input(job)

        assert result == str(audio_path)
        logger.info("prepare_audio_input path OK")

    @pytest.mark.asyncio
    async def test_prepare_audio_input_base64(self, pipeline_service, temp_audio_dir):
        """Test preparing audio from base64"""
        logger.info("Test 26.28: prepare_audio_input base64")
        from services.translation_pipeline_service import TranslationJob

        audio_data = b"fake_audio_data"
        audio_base64 = base64.b64encode(audio_data).decode('utf-8')

        job = TranslationJob(
            id="job_base64",
            user_id="user_base64",
            audio_base64=audio_base64
        )

        result = await pipeline_service._prepare_audio_input(job)

        assert result is not None
        assert Path(result).exists()
        assert Path(result).read_bytes() == audio_data
        logger.info("prepare_audio_input base64 OK")

    @pytest.mark.asyncio
    async def test_prepare_audio_input_url(self, pipeline_service):
        """Test preparing audio from URL (not implemented)"""
        logger.info("Test 26.29: prepare_audio_input URL")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_url",
            user_id="user_url",
            audio_url="http://example.com/audio.wav"
        )

        # URL download not implemented, should return None
        result = await pipeline_service._prepare_audio_input(job)

        assert result is None
        logger.info("prepare_audio_input URL OK")

    @pytest.mark.asyncio
    async def test_prepare_audio_input_no_input(self, pipeline_service):
        """Test preparing audio with no input"""
        logger.info("Test 26.30: prepare_audio_input no input")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_none",
            user_id="user_none"
        )

        result = await pipeline_service._prepare_audio_input(job)

        assert result is None
        logger.info("prepare_audio_input no input OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - JOB PROGRESS
# ============================================================================

class TestTranslationPipelineServiceProgress:
    """Tests for job progress updates"""

    @pytest.mark.asyncio
    async def test_update_job_progress(self, pipeline_service):
        """Test updating job progress"""
        logger.info("Test 26.31: update_job_progress")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_progress",
            user_id="user_progress"
        )

        await pipeline_service._update_job_progress(job, "validate_input", 10)

        assert job.current_step == "validate_input"
        assert job.progress == 10
        assert "validate_input" in job.steps_completed
        logger.info("update_job_progress OK")

    @pytest.mark.asyncio
    async def test_update_job_progress_multiple_steps(self, pipeline_service):
        """Test updating job progress with multiple steps"""
        logger.info("Test 26.32: update_job_progress multiple")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_multi",
            user_id="user_multi"
        )

        await pipeline_service._update_job_progress(job, "step1", 25)
        await pipeline_service._update_job_progress(job, "step2", 50)
        await pipeline_service._update_job_progress(job, "step3", 75)

        assert job.progress == 75
        assert len(job.steps_completed) == 3
        assert "step1" in job.steps_completed
        assert "step2" in job.steps_completed
        assert "step3" in job.steps_completed
        logger.info("update_job_progress multiple OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - OUTPUT FILENAME
# ============================================================================

class TestTranslationPipelineServiceFilename:
    """Tests for output filename generation"""

    def test_generate_output_filename_basic(self, pipeline_service):
        """Test generating output filename basic"""
        logger.info("Test 26.33: generate_output_filename basic")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_12345678",
            user_id="user_12345678"
        )

        filename = pipeline_service._generate_output_filename(
            job=job,
            target_lang="fr"
        )

        assert filename.endswith(".mp3")
        assert "fr" in filename
        assert "mshy_gen_v1" in filename
        logger.info("generate_output_filename basic OK")

    def test_generate_output_filename_with_metadata(self, pipeline_service):
        """Test generating output filename with metadata"""
        logger.info("Test 26.34: generate_output_filename with metadata")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_12345678",
            user_id="user_12345678",
            callback_metadata={
                "message_id": "msg_12345678",
                "attachment_id": "att_12345678"
            }
        )

        filename = pipeline_service._generate_output_filename(
            job=job,
            target_lang="es",
            profile_id="prof_12345678"
        )

        assert "msg" in filename
        assert "att" in filename
        assert "prof" in filename
        logger.info("generate_output_filename with metadata OK")

    def test_generate_output_filename_custom_ext(self, pipeline_service):
        """Test generating output filename with custom extension"""
        logger.info("Test 26.35: generate_output_filename custom ext")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_ext",
            user_id="user_ext"
        )

        filename = pipeline_service._generate_output_filename(
            job=job,
            target_lang="de",
            ext="wav"
        )

        assert filename.endswith(".wav")
        logger.info("generate_output_filename custom ext OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - JOB ID GENERATION
# ============================================================================

class TestTranslationPipelineServiceJobId:
    """Tests for job ID generation"""

    def test_generate_job_id(self, pipeline_service):
        """Test generating job ID"""
        logger.info("Test 26.36: generate_job_id")

        job_id = pipeline_service._generate_job_id()

        assert job_id.startswith("mshy_")
        assert re.fullmatch(r"mshy_[0-9a-f]{32}", job_id)
        assert len(job_id) >= len("mshy_") + 32
        logger.info("generate_job_id OK")

    def test_generate_job_id_unique(self, pipeline_service):
        """Test that generated job IDs are unique"""
        logger.info("Test 26.37: generate_job_id unique")

        ids = set()
        for _ in range(100):
            job_id = pipeline_service._generate_job_id()
            ids.add(job_id)

        assert len(ids) == 100
        logger.info("generate_job_id unique OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - QUEUE STATUS
# ============================================================================

class TestTranslationPipelineServiceQueueStatus:
    """Tests for queue status"""

    @pytest.mark.asyncio
    async def test_get_queue_status(self, pipeline_service):
        """Test getting queue status"""
        logger.info("Test 26.38: get_queue_status")

        await pipeline_service.initialize()

        status = await pipeline_service.get_queue_status()

        assert 'queue_size' in status
        assert 'processing' in status
        assert 'completed_total' in status
        assert 'failed_total' in status
        assert 'workers_active' in status
        assert 'workers_max' in status

        await pipeline_service.close()
        logger.info("get_queue_status OK")

    @pytest.mark.asyncio
    async def test_get_stats(self, pipeline_service):
        """Test getting service statistics"""
        logger.info("Test 26.39: get_stats")

        await pipeline_service.initialize()

        stats = await pipeline_service.get_stats()

        assert stats['service'] == "TranslationPipelineService"
        assert 'initialized' in stats
        assert 'running' in stats
        assert 'jobs_created' in stats
        assert 'jobs_completed' in stats

        await pipeline_service.close()
        logger.info("get_stats OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - CLEANUP
# ============================================================================

class TestTranslationPipelineServiceCleanup:
    """Tests for job cleanup"""

    @pytest.mark.asyncio
    async def test_cleanup_old_jobs(self, pipeline_service):
        """Test cleaning up old jobs"""
        logger.info("Test 26.40: cleanup_old_jobs")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Manually add an old completed job
        old_job = TranslationJob(
            id="old_job",
            user_id="old_user",
            status=JobStatus.COMPLETED,
            completed_at=datetime.now() - timedelta(hours=48)  # 48 hours old
        )
        pipeline_service._jobs["old_job"] = old_job

        # Set TTL to 24 hours
        pipeline_service._job_ttl_hours = 24

        await pipeline_service.cleanup_old_jobs()

        # Job should be removed
        assert "old_job" not in pipeline_service._jobs

        await pipeline_service.close()
        logger.info("cleanup_old_jobs OK")

    @pytest.mark.asyncio
    async def test_cleanup_keeps_recent_jobs(self, pipeline_service):
        """Test that cleanup keeps recent jobs"""
        logger.info("Test 26.41: cleanup keeps recent")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Add a recent completed job
        recent_job = TranslationJob(
            id="recent_job",
            user_id="recent_user",
            status=JobStatus.COMPLETED,
            completed_at=datetime.now() - timedelta(hours=1)  # 1 hour old
        )
        pipeline_service._jobs["recent_job"] = recent_job

        await pipeline_service.cleanup_old_jobs()

        # Job should still exist
        assert "recent_job" in pipeline_service._jobs

        await pipeline_service.close()
        logger.info("cleanup keeps recent OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - CLOSE
# ============================================================================

class TestTranslationPipelineServiceClose:
    """Tests for service shutdown"""

    @pytest.mark.asyncio
    async def test_close(self, pipeline_service):
        """Test closing the service"""
        logger.info("Test 26.42: close")

        await pipeline_service.initialize()

        assert pipeline_service.is_initialized is True
        assert pipeline_service._running is True

        await pipeline_service.close()

        assert pipeline_service.is_initialized is False
        assert pipeline_service._running is False
        assert len(pipeline_service._workers) == 0
        logger.info("close OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - PROCESS SINGLE LANGUAGE
# ============================================================================

class TestTranslationPipelineServiceTranslationStage:
    """Tests for translation stage delegation (replaces removed _process_single_language)"""

    @pytest.mark.asyncio
    async def test_translation_stage_called_with_voice(self, pipeline_service, temp_audio_dir):
        """Test that _process_job delegates to translation_stage.process_languages with voice model"""
        logger.info("Test 26.43: translation_stage called with voice model")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Create test audio file
        audio_path = Path(temp_audio_dir) / "voice_test.wav"
        audio_path.write_bytes(b"fake_audio_data")

        # Mock the translation_stage.process_languages to return a result dict
        mock_translated_audio = MagicMock()
        mock_translated_audio.translated_text = "Bonjour monde"
        mock_translated_audio.audio_path = str(audio_path)
        mock_translated_audio.audio_url = "http://example.com/audio.mp3"
        mock_translated_audio.duration_ms = 3500
        mock_translated_audio.voice_cloned = True
        mock_translated_audio.voice_quality = 0.92
        mock_translated_audio.segments = None

        pipeline_service.translation_stage.process_languages = AsyncMock(
            return_value={"fr": mock_translated_audio}
        )
        # Mock create_voice_model to return a voice model
        mock_voice_model = MagicMock()
        mock_voice_model.quality_score = 0.92
        mock_voice_model.version = 1
        pipeline_service.translation_stage.create_voice_model = AsyncMock(
            return_value=(mock_voice_model, "user_voice")
        )

        job = TranslationJob(
            id="job_voice",
            user_id="user_voice",
            audio_path=str(audio_path),
            target_languages=["fr"],
            generate_voice_clone=True
        )
        pipeline_service._jobs["job_voice"] = job

        await pipeline_service._process_job("job_voice", 0)

        # Verify translation_stage.process_languages was called
        pipeline_service.translation_stage.process_languages.assert_called_once()
        call_kwargs = pipeline_service.translation_stage.process_languages.call_args[1]
        assert call_kwargs['target_languages'] == ["fr"]
        assert call_kwargs['voice_model'] == mock_voice_model

        result_job = await pipeline_service.get_job("job_voice")
        assert result_job.status == JobStatus.COMPLETED

        await pipeline_service.close()
        logger.info("translation_stage called with voice model OK")

    @pytest.mark.asyncio
    async def test_translation_stage_called_without_voice(self, pipeline_service, temp_audio_dir):
        """Test that _process_job delegates to translation_stage.process_languages without voice"""
        logger.info("Test 26.44: translation_stage called without voice model")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        audio_path = Path(temp_audio_dir) / "no_voice_test.wav"
        audio_path.write_bytes(b"fake_audio_data")

        mock_translated_audio = MagicMock()
        mock_translated_audio.translated_text = "Hola mundo"
        mock_translated_audio.audio_path = str(audio_path)
        mock_translated_audio.audio_url = "http://example.com/audio.mp3"
        mock_translated_audio.duration_ms = 3500
        mock_translated_audio.voice_cloned = False
        mock_translated_audio.voice_quality = 0.0
        mock_translated_audio.segments = None

        pipeline_service.translation_stage.process_languages = AsyncMock(
            return_value={"es": mock_translated_audio}
        )

        job = TranslationJob(
            id="job_no_voice",
            user_id="user_no_voice",
            audio_path=str(audio_path),
            target_languages=["es"],
            generate_voice_clone=False
        )
        pipeline_service._jobs["job_no_voice"] = job

        await pipeline_service._process_job("job_no_voice", 0)

        # Verify process_languages was called with voice_model=None
        pipeline_service.translation_stage.process_languages.assert_called_once()
        call_kwargs = pipeline_service.translation_stage.process_languages.call_args[1]
        assert call_kwargs['target_languages'] == ["es"]
        assert call_kwargs['voice_model'] is None

        result_job = await pipeline_service.get_job("job_no_voice")
        assert result_job.status == JobStatus.COMPLETED

        await pipeline_service.close()
        logger.info("translation_stage called without voice model OK")

    @pytest.mark.asyncio
    async def test_translation_stage_same_language_filtered(self, pipeline_service, temp_audio_dir):
        """Test that when source equals target, process_languages receives the same language"""
        logger.info("Test 26.45: translation_stage same language")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        audio_path = Path(temp_audio_dir) / "same_lang_test.wav"
        audio_path.write_bytes(b"fake_audio_data")

        # When source == target, process_languages is still called with the language.
        # The translation stage handles same-language cases internally.
        mock_translated_audio = MagicMock()
        mock_translated_audio.translated_text = "Hello world"
        mock_translated_audio.audio_path = str(audio_path)
        mock_translated_audio.audio_url = "http://example.com/audio.mp3"
        mock_translated_audio.duration_ms = 3000
        mock_translated_audio.voice_cloned = False
        mock_translated_audio.voice_quality = 0.0
        mock_translated_audio.segments = None

        pipeline_service.translation_stage.process_languages = AsyncMock(
            return_value={"en": mock_translated_audio}
        )

        job = TranslationJob(
            id="job_same",
            user_id="user_same",
            audio_path=str(audio_path),
            target_languages=["en"],
            generate_voice_clone=False
        )
        pipeline_service._jobs["job_same"] = job

        await pipeline_service._process_job("job_same", 0)

        # process_languages should have been called with target_languages=["en"]
        pipeline_service.translation_stage.process_languages.assert_called_once()
        call_kwargs = pipeline_service.translation_stage.process_languages.call_args[1]
        assert call_kwargs['target_languages'] == ["en"]

        result_job = await pipeline_service.get_job("job_same")
        assert result_job.status == JobStatus.COMPLETED

        await pipeline_service.close()
        logger.info("translation_stage same language OK")

    @pytest.mark.asyncio
    async def test_translation_stage_error_handling(self, pipeline_service, temp_audio_dir):
        """Test error handling when translation_stage.process_languages raises"""
        logger.info("Test 26.46: translation_stage error handling")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        audio_path = Path(temp_audio_dir) / "error_test.wav"
        audio_path.write_bytes(b"fake_audio_data")

        # Make process_languages raise an exception
        pipeline_service.translation_stage.process_languages = AsyncMock(
            side_effect=Exception("Translation stage failed")
        )

        job = TranslationJob(
            id="job_error",
            user_id="user_error",
            audio_path=str(audio_path),
            target_languages=["fr"],
            generate_voice_clone=False
        )
        pipeline_service._jobs["job_error"] = job

        await pipeline_service._process_job("job_error", 0)

        # Job should complete with error fallback entries in translations
        result_job = await pipeline_service.get_job("job_error")
        assert result_job.status == JobStatus.COMPLETED
        assert result_job.result is not None

        # The error fallback creates entries with success: False in result.translations
        translations = result_job.result.get('translations', [])
        assert len(translations) >= 1
        # Find the fr entry - translations is now an array
        fr_entry = next((t for t in translations if t.get('targetLanguage') == 'fr'), None)
        assert fr_entry is not None
        # The error fallback in to_dict creates entries from the error dict
        # which may not have translatedText but should have the error info

        await pipeline_service.close()
        logger.info("translation_stage error handling OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - SYNC TRANSLATION
# ============================================================================

class TestTranslationPipelineServiceSyncTranslation:
    """Tests for synchronous translation"""

    @pytest.mark.asyncio
    async def test_translate_sync_job_submission(self, pipeline_service, temp_audio_dir):
        """Test that translate_sync properly submits a job"""
        logger.info("Test 26.47: translate_sync job submission")
        from services.translation_pipeline_service import JobStatus, JobPriority

        await pipeline_service.initialize()

        # Create a test audio file
        audio_path = Path(temp_audio_dir) / "test_sync.wav"
        audio_path.write_bytes(b"fake_audio_data")

        # Submit a job via translate_sync but don't wait for completion
        # Just verify that job submission works correctly
        job = await pipeline_service.submit_job(
            user_id="user_sync",
            audio_path=str(audio_path),
            target_languages=["fr"],
            generate_voice_clone=False,
            priority=JobPriority.HIGH
        )

        assert job is not None
        assert job.user_id == "user_sync"
        assert job.priority == JobPriority.HIGH

        await pipeline_service.close()
        logger.info("translate_sync job submission OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - WEBHOOK
# ============================================================================

class TestTranslationPipelineServiceWebhook:
    """Tests for webhook functionality"""

    @pytest.mark.asyncio
    async def test_send_webhook_no_url(self, pipeline_service):
        """Test send_webhook with no URL"""
        logger.info("Test 26.48: send_webhook no URL")
        from services.translation_pipeline_service import TranslationJob

        job = TranslationJob(
            id="job_no_webhook",
            user_id="user_no_webhook",
            webhook_url=None
        )

        # Should not raise even with no URL
        await pipeline_service._send_webhook(job)
        logger.info("send_webhook no URL OK")

    @pytest.mark.asyncio
    async def test_send_webhook_success(self, pipeline_service, monkeypatch):
        """Test send_webhook success to an allowed host (#18772)"""
        logger.info("Test 26.49: send_webhook success")
        from services.translation_pipeline_service import TranslationJob, JobStatus
        monkeypatch.setenv("TRANSLATOR_WEBHOOK_ALLOWED_HOSTS", "webhook.example.com")

        job = TranslationJob(
            id="job_webhook",
            user_id="user_webhook",
            status=JobStatus.COMPLETED,
            webhook_url="https://webhook.example.com/callback",
            callback_metadata={"test": "data"}
        )

        with patch('aiohttp.ClientSession') as mock_session:
            mock_response = MagicMock()
            mock_response.status = 200

            mock_context = AsyncMock()
            mock_context.__aenter__.return_value = mock_response

            mock_session_instance = MagicMock()
            mock_session_instance.post.return_value = mock_context
            mock_session_instance.__aenter__ = AsyncMock(return_value=mock_session_instance)
            mock_session_instance.__aexit__ = AsyncMock(return_value=None)
            mock_session.return_value = mock_session_instance

            await pipeline_service._send_webhook(job)

            # Verify post was called
            mock_session_instance.post.assert_called_once()

        logger.info("send_webhook success OK")

    @pytest.mark.asyncio
    async def test_send_webhook_error(self, pipeline_service):
        """Test send_webhook with HTTP error"""
        logger.info("Test 26.50: send_webhook error")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        job = TranslationJob(
            id="job_webhook_err",
            user_id="user_webhook_err",
            status=JobStatus.FAILED,
            webhook_url="http://webhook.example.com/callback"
        )

        with patch('aiohttp.ClientSession') as mock_session:
            mock_response = MagicMock()
            mock_response.status = 500

            mock_context = AsyncMock()
            mock_context.__aenter__.return_value = mock_response

            mock_session_instance = MagicMock()
            mock_session_instance.post.return_value = mock_context
            mock_session_instance.__aenter__ = AsyncMock(return_value=mock_session_instance)
            mock_session_instance.__aexit__ = AsyncMock(return_value=None)
            mock_session.return_value = mock_session_instance

            # Should not raise on error
            await pipeline_service._send_webhook(job)

        logger.info("send_webhook error OK")

    @pytest.mark.asyncio
    async def test_send_webhook_exception(self, pipeline_service):
        """Test send_webhook with exception"""
        logger.info("Test 26.51: send_webhook exception")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        job = TranslationJob(
            id="job_webhook_exc",
            user_id="user_webhook_exc",
            status=JobStatus.COMPLETED,
            webhook_url="http://webhook.example.com/callback"
        )

        with patch('aiohttp.ClientSession', side_effect=Exception("Connection error")):
            # Should not raise on exception
            await pipeline_service._send_webhook(job)

        logger.info("send_webhook exception OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - WORKER LOOP
# ============================================================================

class TestTranslationPipelineServiceWorkerLoop:
    """Tests for worker loop functionality"""

    @pytest.mark.asyncio
    async def test_worker_loop_processes_job(self, pipeline_service, temp_audio_dir):
        """Test that worker loop processes jobs"""
        logger.info("Test 26.52: worker_loop processes job")
        from services.translation_pipeline_service import JobStatus

        await pipeline_service.initialize()

        # Create test audio file
        audio_path = Path(temp_audio_dir) / "worker_test.wav"
        audio_path.write_bytes(b"fake_audio_data")

        # Submit a job
        job = await pipeline_service.submit_job(
            user_id="user_worker",
            audio_path=str(audio_path),
            target_languages=["fr"],
            generate_voice_clone=False
        )

        # Wait for processing (with timeout)
        start_time = time.time()
        while time.time() - start_time < 5.0:
            current_job = await pipeline_service.get_job(job.id)
            if current_job.status in [JobStatus.COMPLETED, JobStatus.FAILED]:
                break
            await asyncio.sleep(0.1)

        await pipeline_service.close()
        logger.info("worker_loop processes job OK")


# ============================================================================
# TEST TRANSLATION PIPELINE SERVICE - PROCESS JOB
# ============================================================================

class TestTranslationPipelineServiceProcessJob:
    """Tests for job processing"""

    @pytest.mark.asyncio
    async def test_process_job_cancelled(self, pipeline_service):
        """Test processing cancelled job"""
        logger.info("Test 26.53: process_job cancelled")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Create a cancelled job
        cancelled_job = TranslationJob(
            id="cancelled_job",
            user_id="cancelled_user",
            status=JobStatus.CANCELLED
        )
        pipeline_service._jobs["cancelled_job"] = cancelled_job

        # Process should return early
        await pipeline_service._process_job("cancelled_job", 0)

        # Job should still be cancelled
        job = await pipeline_service.get_job("cancelled_job")
        assert job.status == JobStatus.CANCELLED

        await pipeline_service.close()
        logger.info("process_job cancelled OK")

    @pytest.mark.asyncio
    async def test_process_job_not_found(self, pipeline_service):
        """Test processing non-existent job"""
        logger.info("Test 26.54: process_job not found")

        await pipeline_service.initialize()

        # Should not raise
        await pipeline_service._process_job("non_existent", 0)

        await pipeline_service.close()
        logger.info("process_job not found OK")

    @pytest.mark.asyncio
    async def test_process_job_no_transcription_service(self, reset_singleton, temp_audio_dir):
        """Test processing job without transcription service"""
        logger.info("Test 26.55: process_job no transcription")
        from services.translation_pipeline_service import (
            TranslationPipelineService, TranslationJob, JobStatus, VOICE_JOB_FAILED
        )

        service = TranslationPipelineService(
            max_concurrent_jobs=2,
            audio_output_dir=temp_audio_dir,
            transcription_service=None
        )

        await service.initialize()

        # Create test audio
        audio_path = Path(temp_audio_dir) / "no_trans.wav"
        audio_path.write_bytes(b"fake_audio")

        # Create job
        job = TranslationJob(
            id="no_trans_job",
            user_id="no_trans_user",
            audio_path=str(audio_path),
            target_languages=["fr"]
        )
        service._jobs["no_trans_job"] = job

        # Process should fail due to missing service
        await service._process_job("no_trans_job", 0)

        result_job = await service.get_job("no_trans_job")
        assert result_job.status == JobStatus.FAILED
        assert result_job.error == VOICE_JOB_FAILED
        assert result_job.error_code == "ValueError"

        await service.close()
        logger.info("process_job no transcription OK")

    @pytest.mark.asyncio
    async def test_process_job_audio_preparation_fails(self, pipeline_service):
        """Test processing job when audio preparation fails"""
        logger.info("Test 26.56: process_job audio prep fails")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Create job with non-existent audio path
        job = TranslationJob(
            id="bad_audio_job",
            user_id="bad_audio_user",
            audio_path="/non/existent/path.wav",
            target_languages=["fr"]
        )
        pipeline_service._jobs["bad_audio_job"] = job

        await pipeline_service._process_job("bad_audio_job", 0)

        result_job = await pipeline_service.get_job("bad_audio_job")
        assert result_job.status == JobStatus.FAILED

        await pipeline_service.close()
        logger.info("process_job audio prep fails OK")

    @pytest.mark.asyncio
    async def test_process_job_voice_clone_fails(self, reset_singleton, temp_audio_dir, mock_transcription_service):
        """Test processing job when voice cloning fails"""
        logger.info("Test 26.57: process_job voice clone fails")
        from services.translation_pipeline_service import (
            TranslationPipelineService, TranslationJob, JobStatus
        )

        # Create voice clone service that fails
        mock_voice = MagicMock()
        mock_voice.get_or_create_voice_model = AsyncMock(side_effect=Exception("Voice clone failed"))

        service = TranslationPipelineService(
            max_concurrent_jobs=2,
            audio_output_dir=temp_audio_dir,
            transcription_service=mock_transcription_service,
            voice_clone_service=mock_voice
        )

        await service.initialize()

        # Create test audio
        audio_path = Path(temp_audio_dir) / "voice_fail.wav"
        audio_path.write_bytes(b"fake_audio")

        job = TranslationJob(
            id="voice_fail_job",
            user_id="voice_fail_user",
            audio_path=str(audio_path),
            target_languages=["fr"],
            generate_voice_clone=True
        )
        service._jobs["voice_fail_job"] = job

        await service._process_job("voice_fail_job", 0)

        # Job should still complete (voice clone is optional)
        result_job = await service.get_job("voice_fail_job")
        # Status could be COMPLETED or FAILED depending on TTS fallback

        await service.close()
        logger.info("process_job voice clone fails OK")

    @pytest.mark.asyncio
    async def test_process_job_translation_fails_for_language(self, pipeline_service, temp_audio_dir, mock_transcription_service):
        """Test processing job when translation_stage.process_languages raises for all languages"""
        logger.info("Test 26.58: process_job translation fails for language")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Mock translation_stage.process_languages to raise an exception
        pipeline_service.translation_stage.process_languages = AsyncMock(
            side_effect=Exception("Translation to German failed")
        )

        # Create test audio
        audio_path = Path(temp_audio_dir) / "multi_lang.wav"
        audio_path.write_bytes(b"fake_audio")

        job = TranslationJob(
            id="multi_lang_job",
            user_id="multi_lang_user",
            audio_path=str(audio_path),
            target_languages=["fr", "de", "es"],
            generate_voice_clone=False
        )
        pipeline_service._jobs["multi_lang_job"] = job

        await pipeline_service._process_job("multi_lang_job", 0)

        result_job = await pipeline_service.get_job("multi_lang_job")
        # When process_languages raises, the fallback creates error entries for all languages
        assert result_job.status == JobStatus.COMPLETED
        assert result_job.result is not None

        # translations is now an array from to_dict()
        translations = result_job.result.get('translations', [])
        assert len(translations) == 3

        # Each entry should have the error info (success: False in the internal dict
        # gets converted to the array format by to_dict with empty translatedText)
        target_langs_in_result = [t.get('targetLanguage') for t in translations]
        assert 'fr' in target_langs_in_result
        assert 'de' in target_langs_in_result
        assert 'es' in target_langs_in_result

        await pipeline_service.close()
        logger.info("process_job translation fails for language OK")


# ============================================================================
# TEST PIPELINE STEPS
# ============================================================================

class TestPipelineSteps:
    """Tests for pipeline step constants"""

    def test_pipeline_steps_defined(self):
        """Test that pipeline steps are properly defined"""
        logger.info("Test 26.59: pipeline steps defined")
        from services.translation_pipeline_service import TranslationPipelineService

        expected_steps = [
            "validate_input",
            "transcribe_audio",
            "detect_language",
            "translate_text",
            "clone_voice",
            "synthesize_audio",
            "encode_output",
            "cleanup"
        ]

        assert TranslationPipelineService.PIPELINE_STEPS == expected_steps
        logger.info("pipeline steps defined OK")


# ============================================================================
# TEST STATS UPDATE
# ============================================================================

class TestStatsUpdate:
    """Tests for statistics updates"""

    @pytest.mark.asyncio
    async def test_stats_job_created(self, pipeline_service):
        """Test stats update on job creation"""
        logger.info("Test 26.60: stats job created")

        await pipeline_service.initialize()

        initial_count = pipeline_service._stats['jobs_created']

        await pipeline_service.submit_job(
            user_id="stats_user",
            audio_path="/tmp/stats.wav",
            target_languages=["fr"]
        )

        assert pipeline_service._stats['jobs_created'] == initial_count + 1

        await pipeline_service.close()
        logger.info("stats job created OK")

    @pytest.mark.asyncio
    async def test_stats_job_cancelled(self, pipeline_service):
        """Test stats update on job cancellation"""
        logger.info("Test 26.61: stats job cancelled")
        from services.translation_pipeline_service import TranslationJob, JobStatus

        await pipeline_service.initialize()

        # Create a pending job manually
        job = TranslationJob(
            id="cancel_stats_job",
            user_id="cancel_stats_user",
            status=JobStatus.PENDING
        )
        pipeline_service._jobs["cancel_stats_job"] = job

        initial_cancelled = pipeline_service._stats['jobs_cancelled']

        await pipeline_service.cancel_job("cancel_stats_job")

        assert pipeline_service._stats['jobs_cancelled'] == initial_cancelled + 1

        await pipeline_service.close()
        logger.info("stats job cancelled OK")


# ============================================================================
# MAIN EXECUTION
# ============================================================================

if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
