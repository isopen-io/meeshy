"""La voix d'un audio se range sous son AUTEUR (#26323).

Le modèle de voix se nommait par qui DEMANDE la traduction, ou par qui TRANSFÈRE le vocal :
la voix d'une personne devenait celle du compte d'une autre. Et une piste clonée gardée en
cache se resservait après le retrait de l'accord.
"""

import asyncio
from collections import defaultdict
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from src.services.audio_pipeline import multi_speaker_processor as processor
from src.services.audio_pipeline.translation_stage import TranslationStage
from src.services.audio_pipeline.voice_cloning_guards import voice_owner_is_the_only_or_main_speaker
from src.services.translation_pipeline_service import TranslationJob, TranslationPipelineService
from src.services.voice_api.operation_handlers import OperationHandlers
from src.services.voice_api.voice_api_handler import VoiceAPIHandler
from src.services.voice_clone_service import VoiceCloneService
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
    _, owner = await subject.create_voice_model(sender_id=OTHER, audio_path="/a", audio_duration_ms=1, generate_voice_clone=True, **kwargs)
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

    async def test_le_travail_differe_garde_l_auteur(self):
        service = TranslationPipelineService.__new__(TranslationPipelineService)
        service._jobs, service._stats, service._jobs_lock, service._job_queue = {}, defaultdict(int), asyncio.Lock(), asyncio.Queue()
        job = await service.submit_job(user_id=OTHER, original_sender_id=AUTHOR, audio_path="/a", target_languages=["en"])
        assert (job.user_id, job.original_sender_id) == (OTHER, AUTHOR)

    @pytest.mark.parametrize("speakers,learned", [(1, True), (2, False)])
    async def test_le_travail_modelise_la_voix_de_l_auteur_pas_du_demandeur(self, speakers, learned):
        service = TranslationPipelineService.__new__(TranslationPipelineService)
        service.voice_clone_service = MagicMock()
        service.transcription_service = MagicMock(transcribe=AsyncMock(return_value=SimpleNamespace(
            text="bonjour", language="fr", duration_ms=1, confidence=1.0, segments=None,
            speaker_count=speakers, sender_speaker_id=None, primary_speaker_id="s0")))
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
        assert service.translation_stage.create_voice_model.await_args.kwargs["learn_from_audio"] is learned
        assert service.translation_stage.create_voice_model.await_args.kwargs["generate_voice_clone"] is True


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
class TestTemporarySpeakers:
    """Chaque locuteur d'un audio à plusieurs voix : jamais celle d'un autre audio, jamais gardée."""

    SEGMENTS = [{"speaker_id": "s0", "text": "a", "start_ms": 0, "end_ms": 9}, {"speaker_id": "s1", "text": "b", "start_ms": 9, "end_ms": 18}]

    async def _run(self, service, turns=()):
        with patch.object(processor, "cleanup_wav_cache"), \
             patch.object(processor, "_extract_speaker_audio", AsyncMock(return_value="/a")), \
             patch.object(processor, "_merge_similar_speakers", AsyncMock(return_value={"s0": "s0", "s1": "s1"})), \
             patch.object(processor, "_create_turns_of_speech", return_value=list(turns)):
            return await processor.process_multi_speaker_audio(
                translation_stage=MagicMock(), voice_clone_service=service, segments=self.SEGMENTS, source_audio_path="/a",
                target_languages=["en"], source_language="fr", message_id="m", attachment_id="a", generate_voice_clone=True)

    def _service(self, create=None):
        return MagicMock(get_or_create_voice_model=create or AsyncMock(return_value=MODEL), forget_voice_model=AsyncMock())

    def _created(self, service):
        return [call.kwargs["user_id"] for call in service.get_or_create_voice_model.await_args_list]

    def _forgotten(self, service):
        return [call.args[0] for call in service.forget_voice_model.await_args_list]

    async def test_deux_audios_ne_partagent_aucun_modele(self):
        service = self._service()
        await self._run(service)
        await self._run(service)
        ids = self._created(service)
        assert len(ids) == 4 and len(set(ids)) == 4
        assert [guard_voice_cache_id(i) for i in ids] == ids

    async def test_chaque_voix_temporaire_s_efface(self):
        service = self._service()
        await self._run(service)
        assert self._forgotten(service) == self._created(service)

    async def test_elle_s_efface_aussi_quand_le_traitement_echoue(self):
        service = self._service(AsyncMock(side_effect=[MODEL, RuntimeError("stop")]))
        with pytest.raises(RuntimeError):
            await self._run(service)
        assert self._forgotten(service) == self._created(service) and len(self._created(service)) == 2

    async def test_oublier_une_voix_efface_ses_fichiers_et_son_profil(self, tmp_path):
        service = VoiceCloneService.__new__(VoiceCloneService)
        service.voice_cache_dir = tmp_path
        service._audio_cache = MagicMock(delete_voice_profile=AsyncMock())
        speaker = processor.temp_speaker_cache_id()
        (tmp_path / speaker).mkdir()
        (tmp_path / speaker / "primary_a.wav").write_bytes(b"x")
        (tmp_path / "author").mkdir()

        await service.forget_voice_model(speaker)

        assert not (tmp_path / speaker).exists() and (tmp_path / "author").exists()
        service._audio_cache.delete_voice_profile.assert_awaited_once_with(speaker)


@pytest.mark.unit
class TestSeveralVoices:
    """À plusieurs voix, le locuteur principal n'est peut-être pas l'auteur."""

    @pytest.mark.parametrize("count,sender,primary,learned", [
        (None, None, None, True), (1, None, "s0", True), (2, None, "s0", False), (2, "s1", "s0", False), (2, "s0", "s0", True)])
    def test_la_voix_ne_s_apprend_que_si_c_est_l_auteur(self, count, sender, primary, learned):
        assert voice_owner_is_the_only_or_main_speaker(count, sender, primary) is learned

    async def test_sans_certitude_aucune_voix_n_est_apprise(self):
        subject = stage()
        assert await subject.create_voice_model(sender_id=AUTHOR, audio_path="/a", audio_duration_ms=1, learn_from_audio=False) == (None, AUTHOR)
        subject.voice_clone_service.get_or_create_voice_model.assert_not_awaited()

    async def test_un_profil_deja_enregistre_sert_toujours(self):
        subject = stage(gateway_model=MODEL)
        model, _ = await subject.create_voice_model(
            sender_id=AUTHOR, audio_path="/a", audio_duration_ms=1, generate_voice_clone=True, learn_from_audio=False, existing_voice_profile={"embedding": "x"})
        assert model is MODEL
