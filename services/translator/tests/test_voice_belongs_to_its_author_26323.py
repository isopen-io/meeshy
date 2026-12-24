"""La voix d'un audio se range sous son AUTEUR (#26323).

Le modèle de voix se nommait par qui DEMANDE la traduction, ou par qui TRANSFÈRE le vocal :
la voix d'une personne devenait celle du compte d'une autre. Et une piste clonée gardée en
cache se resservait après le retrait de l'accord.
"""

import asyncio
from collections import defaultdict
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from src.services.audio_pipeline.multi_speaker_processor import temp_speaker_cache_id
from src.services.audio_pipeline.translation_stage import TranslationStage
from src.services.translation_pipeline_service import TranslationJob, TranslationPipelineService
from src.services.voice_api.operation_handlers import OperationHandlers
from src.services.voice_api.voice_api_handler import VoiceAPIHandler
from src.utils.voice_cache_guard import guard_voice_cache_id

AUTHOR, OTHER = "author", "other"
MODEL = SimpleNamespace(quality_score=0.9, version=1, embedding=None)


def stage(gateway_model=None):
    subject = TranslationStage.__new__(TranslationStage)
    subject._initialized = True
    subject.voice_clone_service = MagicMock(
        get_or_create_voice_model=AsyncMock(return_value=MODEL),
        create_voice_model_from_gateway_profile=AsyncMock(return_value=gateway_model),
    )
    return subject


async def model_owner(subject, **kwargs):
    _, owner = await subject.create_voice_model(sender_id=OTHER, audio_path="/a", audio_duration_ms=1, **kwargs)
    return owner, subject.voice_clone_service.get_or_create_voice_model.await_args.kwargs["user_id"]


@pytest.mark.unit
class TestVoiceModelOwner:
    async def test_un_vocal_transfere_sans_profil_se_range_sous_l_auteur(self):
        assert await model_owner(stage(), original_sender_id=AUTHOR) == (AUTHOR, AUTHOR)

    async def test_un_profil_recu_inutilisable_ne_se_replie_pas_sur_qui_transfere(self):
        assert await model_owner(stage(), original_sender_id=AUTHOR, existing_voice_profile={"embedding": "x"}) == (AUTHOR, AUTHOR)

    async def test_un_vocal_direct_reste_a_qui_l_envoie(self):
        assert await model_owner(stage()) == (OTHER, OTHER)


@pytest.mark.unit
class TestJobVoiceOwner:
    @pytest.mark.parametrize("wire,method", [("_handle_translate", "translate_sync"), ("_handle_translate_async", "submit_job")])
    async def test_l_auteur_traverse_la_voice_api(self, wire, method):
        pipeline = MagicMock(translate_sync=AsyncMock(return_value={}), submit_job=AsyncMock(return_value=SimpleNamespace(id="j")))
        handler = VoiceAPIHandler.__new__(VoiceAPIHandler)
        handler.request_handler = MagicMock()
        handler.request_handler.validate_translate_request.return_value = (True, None, None)
        handler.request_handler.save_audio_base64 = AsyncMock(return_value="/a")
        handler.request_handler.temp_audio_file.return_value.__aenter__ = AsyncMock(return_value="/a")
        handler.request_handler.temp_audio_file.return_value.__aexit__ = AsyncMock(return_value=False)
        handler.operation_handlers = OperationHandlers.__new__(OperationHandlers)
        handler.operation_handlers.translation_pipeline = pipeline

        result = await getattr(handler, wire)({
            "userId": OTHER, "originalSenderId": AUTHOR, "audioBase64": "YQ==", "targetLanguages": ["fr"], "generateVoiceClone": True,
        })

        assert result.success
        assert getattr(pipeline, method).await_args.kwargs["original_sender_id"] == AUTHOR

    async def test_le_travail_modelise_la_voix_de_l_auteur_pas_du_demandeur(self):
        service = TranslationPipelineService.__new__(TranslationPipelineService)
        service.voice_clone_service = MagicMock()
        service.transcription_service = MagicMock(transcribe=AsyncMock(return_value=SimpleNamespace(
            text="bonjour", language="fr", duration_ms=1, confidence=1.0, segments=None, speaker_count=1)))
        service.translation_stage = MagicMock(
            create_voice_model=AsyncMock(return_value=(None, AUTHOR)), process_languages=AsyncMock(return_value={}))
        service._update_job_progress = AsyncMock()
        service._prepare_audio_input = AsyncMock(return_value="/a")
        service.on_job_completed = None
        service._stats = defaultdict(int)
        service._jobs_lock = asyncio.Lock()
        job = TranslationJob(id="j", user_id=OTHER, original_sender_id=AUTHOR, target_languages=["en"], generate_voice_clone=True)
        service._jobs = {"j": job}

        await service._process_job(job.id, 0)

        assert service.translation_stage.create_voice_model.await_args.kwargs["original_sender_id"] == AUTHOR


@pytest.mark.unit
class TestClonedCache:
    async def _served(self, cached, voice_model):
        subject = stage()
        subject.audio_cache = MagicMock(get_all_translated_audio_by_hash=AsyncMock(return_value={"fr": cached}))
        subject._load_cached_audio = AsyncMock(return_value="cached")
        subject._process_languages_parallel = AsyncMock(return_value={"fr": "fresh"})
        served = await subject.process_languages(
            target_languages=["fr"], source_text="a", source_language="en", audio_hash="h",
            voice_model=voice_model, message_id="m", attachment_id="a")
        return served["fr"]

    async def test_une_piste_clonee_ne_se_ressert_pas_sans_clone_autorise(self):
        assert await self._served({"voice_cloned": True}, None) == "fresh"

    async def test_une_piste_clonee_se_ressert_quand_le_clone_est_autorise(self):
        assert await self._served({"voice_cloned": True}, MODEL) == "cached"

    async def test_une_voix_generique_se_ressert_toujours(self):
        assert await self._served({"voice_cloned": False}, None) == "cached"


@pytest.mark.unit
class TestTempSpeakerCacheId:
    def test_le_meme_locuteur_de_deux_audios_n_a_pas_la_meme_voix(self):
        assert temp_speaker_cache_id("m1", "a1", "s0") != temp_speaker_cache_id("m2", "a2", "s0")
        assert temp_speaker_cache_id("m1", "a1", "s0") != temp_speaker_cache_id("m1", "a1", "s1")
        assert temp_speaker_cache_id("m1", "a1", "s0") == temp_speaker_cache_id("m1", "a1", "s0")

    def test_l_identifiant_passe_la_garde_du_cache(self):
        speaker = temp_speaker_cache_id("m", "a", "SPEAKER_00")
        assert guard_voice_cache_id(speaker) == speaker
