"""
Service de clonage vocal - Singleton
Gère les modèles de voix des utilisateurs avec cache et amélioration continue.
Architecture: OpenVoice V2 pour extraction d'embedding, cache fichier pour persistance.
Fonctionne sur CPU, CUDA, et MPS (Apple Silicon).
"""

import os
import logging
import time
import asyncio
import threading
# pickle non utilisé - supprimé pour éviter risques de sécurité
import json
import hashlib
import shutil
import struct
from typing import Optional, List, Dict, Any, Tuple
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta
from pathlib import Path

# Import settings for centralized configuration
from config.settings import get_settings

# Configuration du logging
logger = logging.getLogger(__name__)

# Flags de disponibilité des dépendances
OPENVOICE_AVAILABLE = False
AUDIO_PROCESSING_AVAILABLE = False

try:
    from openvoice import se_extractor
    from openvoice.api import ToneColorConverter
    OPENVOICE_AVAILABLE = True
    logger.info("✅ [VOICE_CLONE] OpenVoice V2 disponible - extraction embeddings avancée activée")
except ImportError:
    logger.warning("⚠️ [VOICE_CLONE] OpenVoice V2 non disponible (nécessite Python 3.9-3.10)")
    logger.info("ℹ️  [VOICE_CLONE] Le clonage vocal utilisera Chatterbox Multilingual (23 langues)")

try:
    import numpy as np
    from pydub import AudioSegment
    import soundfile as sf
    AUDIO_PROCESSING_AVAILABLE = True
    logger.info("✅ [VOICE_CLONE] Audio processing disponible")
except ImportError:
    logger.warning("⚠️ [VOICE_CLONE] numpy/pydub/soundfile non disponibles")
    import numpy as np  # numpy should be available

from utils.voice_cache_guard import voice_cache_user_dir

# Import PerformanceOptimizer for device detection
try:
    from utils.performance import get_performance_optimizer
    PERF_OPTIMIZER_AVAILABLE = True
except ImportError:
    PERF_OPTIMIZER_AVAILABLE = False
    logger.debug("[VOICE_CLONE] PerformanceOptimizer not available, using manual device selection")

# Import Redis cache service for voice profile caching
import base64
from services.redis_service import get_audio_cache_service, AudioCacheService

# Import voice clone modules (refactored from this file)
from services.voice_clone.voice_fingerprint import VoiceFingerprint
from services.voice_clone.voice_metadata import (
    SpeakerInfo,
    RecordingMetadata,
    AudioQualityMetadata,
    VoiceModel,
    TemporaryVoiceProfile,
    MultiSpeakerTranslationContext,
    VoiceCharacteristics
)
from services.voice_clone.voice_analyzer import VoiceAnalyzer, get_voice_analyzer
from services.voice_clone.voice_quality_analyzer import (
    VoiceQualityAnalyzer,
    VoiceQualityMetrics,
    VoiceSimilarityResult,
    get_voice_quality_analyzer
)
from services.voice_clone.voice_clone_multi_speaker import (
    VoiceCloneMultiSpeaker,
    get_voice_clone_multi_speaker
)
from services.voice_clone.voice_clone_audio import VoiceCloneAudioProcessor
from services.voice_clone.voice_clone_cache import VoiceCloneCacheManager
from services.voice_clone.voice_clone_model_improvement import (
    VoiceCloneModelImprover,
    get_voice_clone_model_improver
)
from services.voice_clone.voice_clone_model_creation import VoiceCloneModelCreator


# NOTE: Les classes suivantes ont été déplacées vers services/voice_clone/:
# - VoiceFingerprint → voice_fingerprint.py
# - SpeakerInfo, RecordingMetadata, AudioQualityMetadata → voice_metadata.py
# - VoiceModel, TemporaryVoiceProfile, MultiSpeakerTranslationContext → voice_metadata.py
# - VoiceAnalyzer, get_voice_analyzer → voice_analyzer.py

# Les définitions originales ont été supprimées ci-dessous.
# Elles sont maintenant importées depuis les modules refactorisés.


# ==============================================================================
# VoiceCloneService - Service principal de clonage vocal
# ==============================================================================
# REFACTORISATION EN COURS:
# ✅ voice_clone_cache.py: Gestion de cache et stockage
# ✅ voice_clone_audio.py: Opérations audio et multi-locuteurs
# ✅ voice_clone_model_improvement.py: Amélioration de modèles
# TODO:
# - voice_clone_init.py: Initialisation et configuration (~200L)
# - voice_clone_model.py: Création de modèles (~200L)
# ==============================================================================


# Classes refactorisées importées ci-dessus depuis services/voice_clone/
# Anciennes définitions supprimées (1392 lignes)


class VoiceCloneService:
    """
    Service de clonage vocal - Singleton

    Fonctionnalités:
    - Création de modèles de voix à partir d'audios
    - Cache des modèles (90 jours / 3 mois)
    - Agrégation d'audios si durée insuffisante
    - Amélioration continue des modèles
    - Recalibration trimestrielle
    - Sélection du meilleur audio (le plus long, le plus clair, sans bruit)
    """

    _instance = None
    _lock = threading.Lock()

    # Configuration
    MIN_AUDIO_DURATION_MS = 10_000  # 10 secondes minimum pour clonage de qualité
    VOICE_MODEL_MAX_AGE_DAYS = 90   # Recalibration trimestrielle (3 mois)
    MAX_AUDIO_HISTORY = 20          # Nombre max d'audios à agréger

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
        voice_cache_dir: Optional[str] = None,
        device: str = "auto",
        database_service = None
    ):
        if self._initialized:
            return

        # Load centralized settings
        self._settings = get_settings()

        # Configuration - utiliser le chemin centralisé des settings
        self.voice_cache_dir = Path(voice_cache_dir or os.getenv('VOICE_MODEL_CACHE_DIR', self._settings.voice_models_path))

        # Device detection: Use PerformanceOptimizer if available, else fallback to settings
        env_device = os.getenv('VOICE_CLONE_DEVICE', self._settings.voice_clone_device)
        if env_device == "auto" and PERF_OPTIMIZER_AVAILABLE:
            perf_opt = get_performance_optimizer()
            self.device = perf_opt.device
            logger.info(f"[VOICE_CLONE] Device auto-detected: {self.device}")
        else:
            # Manual device selection or explicit device specified
            self.device = env_device if env_device != "auto" else "cpu"

        # Service de persistance MongoDB (optionnel, pour fallback)
        self.database_service = database_service

        # Service de cache Redis pour les profils vocaux
        self._audio_cache: Optional[AudioCacheService] = None

        # Cache manager (délégation)
        self._cache_manager: Optional[VoiceCloneCacheManager] = None

        # OpenVoice components
        self.tone_color_converter = None
        self.se_extractor_module = None

        # Etat
        self.is_initialized = False
        self._init_lock = asyncio.Lock()

        # Repertoire temporaire pour fichiers audio
        self.voice_cache_dir.mkdir(parents=True, exist_ok=True)

        # Service multi-speaker (délégation)
        self._multi_speaker: Optional[VoiceCloneMultiSpeaker] = None

        # Audio processor (délégation)
        self._audio_processor = VoiceCloneAudioProcessor(
            database_service=database_service,
            max_audio_history=self.MAX_AUDIO_HISTORY
        )

        # Model improver (délégation)
        self._model_improver: Optional[VoiceCloneModelImprover] = None

        # Model creator (délégation)
        self._model_creator: Optional[VoiceCloneModelCreator] = None

        logger.info(f"[VOICE_CLONE] Service cree: device={self.device}, models_path={self._settings.models_path}")
        self._initialized = True

    def set_database_service(self, database_service):
        """Injecte le service de base de donnees MongoDB (optionnel, fallback)"""
        self.database_service = database_service
        # Inject into audio processor as well
        self._audio_processor.set_database_service(database_service)

    def _get_audio_cache(self) -> AudioCacheService:
        """Retourne le service de cache audio Redis (lazy init)"""
        if self._audio_cache is None:
            self._audio_cache = get_audio_cache_service(self._settings)
        return self._audio_cache

    def _get_cache_manager(self) -> VoiceCloneCacheManager:
        """Retourne le gestionnaire de cache (lazy init)"""
        if self._cache_manager is None:
            audio_cache = self._get_audio_cache()
            self._cache_manager = VoiceCloneCacheManager(
                audio_cache=audio_cache,
                voice_cache_dir=self.voice_cache_dir
            )
        return self._cache_manager

    def _get_multi_speaker(self) -> VoiceCloneMultiSpeaker:
        """Retourne le service multi-speaker (lazy init)"""
        if self._multi_speaker is None:
            self._multi_speaker = get_voice_clone_multi_speaker(self)
        return self._multi_speaker

    def _get_model_improver(self) -> VoiceCloneModelImprover:
        """Retourne le service d'amélioration de modèles (lazy init)"""
        if self._model_improver is None:
            cache_manager = self._get_cache_manager()
            self._model_improver = get_voice_clone_model_improver(
                audio_processor=self._audio_processor,
                cache_manager=cache_manager,
                voice_cache_dir=self.voice_cache_dir,
                database_service=self.database_service
            )
        return self._model_improver

    def _get_model_creator(self) -> VoiceCloneModelCreator:
        """Retourne le service de création de modèles (lazy init)"""
        if self._model_creator is None:
            cache_manager = self._get_cache_manager()
            self._model_creator = VoiceCloneModelCreator(
                audio_processor=self._audio_processor,
                cache_manager=cache_manager,
                voice_cache_dir=self.voice_cache_dir,
                max_age_days=self.VOICE_MODEL_MAX_AGE_DAYS
            )
        return self._model_creator

    async def initialize(self) -> bool:
        """Initialise OpenVoice pour le clonage vocal"""
        if self.is_initialized:
            return True

        async with self._init_lock:
            if self.is_initialized:
                return True

            if not OPENVOICE_AVAILABLE:
                logger.info("╔═══════════════════════════════════════════════════════════════════╗")
                logger.info("║ [VOICE_CLONE] Configuration: Chatterbox Multilingual             ║")
                logger.info("║ • Clonage vocal natif (via speaker_audio_path)                   ║")
                logger.info("║ • Support de 23 langues                                          ║")
                logger.info("║ • Qualité haute fidélité                                         ║")
                logger.info("║ • Pour activer OpenVoice: ./install-openvoice.sh (Python 3.9-10) ║")
                logger.info("╚═══════════════════════════════════════════════════════════════════╝")
                self.is_initialized = True
                return True

            try:
                start_time = time.time()
                logger.info("[VOICE_CLONE] 🔄 Initialisation d'OpenVoice...")

                # Charger dans un thread pour ne pas bloquer
                loop = asyncio.get_event_loop()
                await loop.run_in_executor(None, self._load_openvoice)

                load_time = time.time() - start_time
                logger.info(f"[VOICE_CLONE] ✅ OpenVoice initialisé en {load_time:.2f}s")

                self.is_initialized = True
                return True

            except Exception as e:
                logger.error(f"[VOICE_CLONE] ❌ Erreur initialisation OpenVoice: {e}")
                import traceback
                traceback.print_exc()
                self.is_initialized = True  # Mode dégradé
                return True

    def _load_openvoice(self):
        """Charge OpenVoice (appelé dans un thread)"""
        # Utiliser le chemin centralisé depuis settings
        checkpoints_dir = self._settings.openvoice_checkpoints_path
        logger.info(f"[VOICE_CLONE] Chargement OpenVoice depuis {checkpoints_dir}")

        # Chemins des fichiers requis (OpenVoice V2 les met dans converter/)
        checkpoints_path = Path(checkpoints_dir)
        converter_path = checkpoints_path / "converter"
        config_path = converter_path / "config.json"
        checkpoint_path = converter_path / "checkpoint.pth"

        # Télécharger les checkpoints OpenVoice V2 s'ils n'existent pas
        if not config_path.exists() or not checkpoint_path.exists():
            logger.info("[VOICE_CLONE] 📥 Téléchargement des checkpoints OpenVoice V2...")
            self._download_openvoice_checkpoints(checkpoints_path)

        # Vérifier que les fichiers existent maintenant
        if not config_path.exists():
            raise FileNotFoundError(f"OpenVoice config.json non trouvé: {config_path}")

        # ToneColorConverter attend le chemin vers config.json, pas le répertoire
        self.tone_color_converter = ToneColorConverter(
            str(config_path),
            device=self.device
        )

        # Charger le checkpoint
        if checkpoint_path.exists():
            self.tone_color_converter.load_ckpt(str(checkpoint_path))
            logger.info(f"[VOICE_CLONE] ✅ Checkpoint chargé: {checkpoint_path}")

        self.se_extractor_module = se_extractor

        # Inject OpenVoice components into audio processor
        self._audio_processor.set_openvoice_components(
            se_extractor_module=self.se_extractor_module,
            tone_color_converter=self.tone_color_converter
        )

    def _download_openvoice_checkpoints(self, checkpoints_path: Path):
        """Télécharge les checkpoints OpenVoice V2 depuis MyShell S3"""
        import zipfile
        import urllib.request
        import tempfile

        OPENVOICE_V2_URL = "https://myshell-public-repo-host.s3.amazonaws.com/openvoice/checkpoints_v2_0417.zip"

        checkpoints_path.mkdir(parents=True, exist_ok=True)

        try:
            # Télécharger le zip
            with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp_file:
                tmp_path = tmp_file.name
                logger.info(f"[VOICE_CLONE] Téléchargement depuis {OPENVOICE_V2_URL}...")
                urllib.request.urlretrieve(OPENVOICE_V2_URL, tmp_path)

            # Extraire le zip
            logger.info(f"[VOICE_CLONE] Extraction vers {checkpoints_path}...")
            with zipfile.ZipFile(tmp_path, 'r') as zip_ref:
                # Le zip contient un dossier checkpoints_v2/, on extrait son contenu
                for member in zip_ref.namelist():
                    # Retirer le préfixe "checkpoints_v2/" du chemin
                    if member.startswith("checkpoints_v2/"):
                        target_path = member[len("checkpoints_v2/"):]
                        if target_path:  # Ignorer le dossier racine
                            source = zip_ref.read(member)
                            dest_path = checkpoints_path / target_path
                            dest_path.parent.mkdir(parents=True, exist_ok=True)
                            if not member.endswith('/'):  # C'est un fichier
                                dest_path.write_bytes(source)

            # Nettoyer
            Path(tmp_path).unlink(missing_ok=True)
            logger.info("[VOICE_CLONE] ✅ Checkpoints OpenVoice V2 téléchargés")

        except Exception as e:
            logger.error(f"[VOICE_CLONE] ❌ Erreur téléchargement checkpoints: {e}")
            raise

    async def get_or_create_voice_model(
        self,
        user_id: str,
        current_audio_path: Optional[str] = None,
        current_audio_duration_ms: int = 0
    ) -> VoiceModel:
        """
        Récupère ou crée un modèle de voix pour un utilisateur.

        Logique:
        1. Si modèle en cache et récent → utiliser
        2. Si modèle en cache mais ancien → améliorer avec nouvel audio
        3. Si pas de modèle et audio trop court → agréger historique
        4. Créer nouveau modèle

        Args:
            user_id: ID de l'utilisateur
            current_audio_path: Audio actuel pour le clonage (optionnel)
            current_audio_duration_ms: Durée de l'audio actuel

        Returns:
            VoiceModel prêt à l'emploi
        """
        model_creator = self._get_model_creator()
        return await model_creator.get_or_create_voice_model(
            user_id=user_id,
            current_audio_path=current_audio_path,
            current_audio_duration_ms=current_audio_duration_ms
        )

    async def forget_voice_model(self, user_id: str) -> None:
        """Efface la voix gardée sous cet identifiant : ses fichiers et son profil en cache."""
        user_dir = voice_cache_user_dir(self.voice_cache_dir, user_id)
        try:
            await asyncio.to_thread(shutil.rmtree, user_dir, ignore_errors=True)
        finally:
            await self._get_audio_cache().delete_voice_profile(user_id)

    async def create_voice_model_from_gateway_profile(
        self,
        profile_data: Dict[str, Any],
        user_id: str
    ) -> Optional[VoiceModel]:
        """
        Crée un VoiceModel à partir du profil vocal reçu de Gateway.

        Cette méthode permet à Gateway d'envoyer un profil vocal existant
        (par exemple celui de l'émetteur original d'un message transféré)
        sans que Translator ait besoin d'accéder à MongoDB.

        Args:
            profile_data: Données du profil vocal envoyées par Gateway:
                - profileId: str - ID unique du profil
                - userId: str - ID de l'utilisateur propriétaire du profil
                - embedding: str - Embedding Base64 encoded (numpy array)
                - qualityScore: float - Score de qualité 0-1
                - fingerprint: Dict - Empreinte vocale (optionnel)
                - voiceCharacteristics: Dict - Caractéristiques vocales (optionnel)
                - version: int - Version du profil
                - audioCount: int - Nombre d'audios agrégés
                - totalDurationMs: int - Durée totale des audios

            user_id: ID de l'utilisateur (pour logs)

        Returns:
            VoiceModel prêt à l'emploi, ou None si échec
        """
        model_creator = self._get_model_creator()
        return await model_creator.create_voice_model_from_gateway_profile(
            profile_data=profile_data,
            user_id=user_id
        )

    # NOTE: Méthode _create_voice_model déplacée vers voice_clone_model_creation.py
    # Utiliser self._get_model_creator()._create_voice_model() à la place (interne)

    # NOTE: Méthode _improve_model déplacée vers voice_clone_model_improvement.py
    # Utiliser self._get_model_improver().improve_model() à la place

    async def schedule_quarterly_recalibration(self):
        """
        Tâche planifiée pour recalibrer les modèles de voix trimestriellement (tous les 3 mois).
        À exécuter via un cron job ou un scheduler.
        Sélectionne le meilleur audio: le plus long, le plus clair, sans bruit, le plus récent.
        """
        cache_manager = self._get_cache_manager()
        model_creator = self._get_model_creator()
        await cache_manager.schedule_quarterly_recalibration(
            get_best_audio_callback=self._audio_processor.get_best_audio_for_cloning,
            get_audio_history_callback=self._audio_processor.get_user_audio_history,
            create_model_callback=model_creator._create_voice_model,
            max_age_days=self.VOICE_MODEL_MAX_AGE_DAYS
        )

    async def _list_all_cached_models(self) -> List[VoiceModel]:
        """
        Liste tous les modeles vocaux depuis le cache Redis.

        Note: Cette methode ne charge pas les embeddings pour des raisons de performance.
        Utiliser _load_embedding() si l'embedding est necessaire.
        """
        models = []

        try:
            audio_cache = self._get_audio_cache()
            # Lister toutes les clés de profils vocaux
            profile_keys = await audio_cache.redis.keys("voice:profile:*")

            for key in profile_keys:
                try:
                    data = await audio_cache.redis.get(key)
                    if data:
                        import json
                        cached_profile = json.loads(data)
                        model = self._cache_profile_to_voice_model(cached_profile)
                        models.append(model)
                except Exception as e:
                    logger.warning(f"[VOICE_CLONE] Erreur lecture profil {key}: {e}")

        except Exception as e:
            logger.error(f"[VOICE_CLONE] Erreur listing modeles Redis: {e}")

        return models

    async def get_stats(self) -> Dict[str, Any]:
        """Retourne les statistiques du service"""
        cache_manager = self._get_cache_manager()
        cache_stats = await cache_manager.get_stats()

        return {
            "service": "VoiceCloneService",
            "initialized": self.is_initialized,
            "openvoice_available": OPENVOICE_AVAILABLE,
            "audio_processing_available": AUDIO_PROCESSING_AVAILABLE,
            "storage": cache_stats.get("cache_type", "Redis"),
            "device": self.device,
            "voice_models_count": cache_stats.get("models_count", 0),
            "min_audio_duration_ms": self.MIN_AUDIO_DURATION_MS,
            "max_age_days": self.VOICE_MODEL_MAX_AGE_DAYS,
            "cache_available": cache_stats.get("cache_available", False),
        }

    # =========================================================================
    # TRADUCTION MULTI-VOIX (délégué à VoiceCloneMultiSpeaker)
    # =========================================================================

    async def prepare_multi_speaker_translation(
        self,
        audio_path: str,
        user_id: str,
        temp_dir: str
    ) -> MultiSpeakerTranslationContext:
        """
        Prépare le contexte pour une traduction audio multi-locuteurs.
        Délègue à VoiceCloneMultiSpeaker.

        Args:
            audio_path: Chemin vers l'audio source
            user_id: ID de l'utilisateur émetteur
            temp_dir: Répertoire pour les fichiers temporaires

        Returns:
            MultiSpeakerTranslationContext avec tous les profils prêts
        """
        multi_speaker = self._get_multi_speaker()
        return await multi_speaker.prepare_multi_speaker_translation(
            audio_path, user_id, temp_dir
        )

    async def should_update_user_profile(
        self,
        user_id: str,
        audio_path: str
    ) -> Tuple[bool, str]:
        """
        Détermine si le profil utilisateur doit être mis à jour avec cet audio.
        Délègue à VoiceCloneMultiSpeaker.

        Args:
            user_id: ID de l'utilisateur
            audio_path: Chemin vers l'audio

        Returns:
            Tuple[bool, str]: (doit mettre à jour, raison)
        """
        multi_speaker = self._get_multi_speaker()
        return await multi_speaker.should_update_user_profile(user_id, audio_path)

    async def cleanup_temp_profiles(self, context: MultiSpeakerTranslationContext):
        """
        Nettoie les fichiers temporaires d'une traduction multi-voix.
        Délègue à VoiceCloneMultiSpeaker.

        Args:
            context: Contexte de traduction à nettoyer
        """
        multi_speaker = self._get_multi_speaker()
        await multi_speaker.cleanup_temp_profiles(context)

    async def analyze_voice_quality(
        self,
        audio_path: str,
        detailed: bool = True
    ) -> VoiceQualityMetrics:
        """
        Analyse la qualité vocale d'un fichier audio.

        Extrait les métriques de qualité:
        - Pitch (fundamental frequency)
        - Voice type detection (High/Medium/Low)
        - Spectral centroid (brightness)
        - MFCC coefficients (si detailed=True)

        Utilisé pour:
        - Validation de qualité avant clonage
        - Métriques post-TTS pour évaluation
        - Tests de qualité automatisés

        Args:
            audio_path: Chemin vers le fichier audio à analyser
            detailed: Si True, extrait les MFCC (plus lent mais plus précis)

        Returns:
            VoiceQualityMetrics avec toutes les features extraites
        """
        quality_analyzer = get_voice_quality_analyzer()
        return await quality_analyzer.analyze(audio_path, detailed=detailed)

    async def compare_voice_similarity(
        self,
        original_audio_path: str,
        cloned_audio_path: str
    ) -> VoiceSimilarityResult:
        """
        Compare deux audios et calcule la similarité vocale.

        Métriques de similarité multi-critères:
        - Pitch similarity (30% du score global)
        - Brightness similarity (30% du score global)
        - MFCC similarity (40% du score global)
        - Overall similarity (moyenne pondérée)

        Utilisé pour:
        - Validation de qualité post-clonage
        - Tests A/B de modèles de voix
        - Métriques de performance du clonage

        Args:
            original_audio_path: Chemin vers l'audio original
            cloned_audio_path: Chemin vers l'audio cloné/généré

        Returns:
            VoiceSimilarityResult avec toutes les métriques de similarité
        """
        quality_analyzer = get_voice_quality_analyzer()
        return await quality_analyzer.compare(original_audio_path, cloned_audio_path)

    async def close(self):
        """Libère les ressources"""
        logger.info("[VOICE_CLONE] 🛑 Fermeture du service")
        self.tone_color_converter = None
        self.se_extractor_module = None
        self.is_initialized = False


# Fonction helper pour obtenir l'instance singleton
def get_voice_clone_service() -> VoiceCloneService:
    """Retourne l'instance singleton du service de clonage vocal"""
    return VoiceCloneService()
