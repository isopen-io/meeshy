"""
Translation Processor - Traitement des tâches de traduction

Responsabilités:
- Traitement single translation
- Traitement batch translation
- Cache management
- Résultats et erreurs
"""

import asyncio
import logging
import time
from typing import List, Callable, Optional, Any

# Import local
from ..zmq_models import TranslationTask
from services.translation_failure import with_reply_context
from services.task_privacy import batch_scope, is_live_call_caption, shown, task_scope
from config.settings import LANGUAGE_MAPPINGS

logger = logging.getLogger(__name__)

# Budget d'inférence — incident prod 2026-07-04 : un post de 1839 chars
# (fr → 7 langues) n'a JAMAIS été traduit. Le texte est bien segmenté en
# phrases par translate_with_structure, mais le timeout FIXE de 45 s
# couvrait la traduction du texte ENTIER (tous segments, modèle premium,
# CPU) : tout texte >~1500 chars force-échouait, le gateway épuisait ses
# 5 retries et le message restait dans sa langue d'origine — rupture
# silencieuse du Prisme Linguistique. Le budget croît avec la longueur
# (le coût CPU est ~linéaire au nombre de segments), borné pour ne pas
# monopoliser un worker sur un input pathologique.
# Calibration : mesure prod ~30 s/500 chars par langue seule (lock libre) ;
# la pente à 45 s garde ~1.5× de marge pour la contention inter-workers sur
# le lock d'inférence du modèle.
INFERENCE_TIMEOUT_BASE_S = 45.0
INFERENCE_TIMEOUT_PER_500_CHARS_S = 45.0
INFERENCE_TIMEOUT_MAX_S = 360.0


def _is_at_rest(task: Any) -> bool:
    """#12822 — un texte chiffré au repos par la passerelle ne se pose sur aucun cache."""
    return getattr(task, 'at_rest', False) is True


def _cache_forbidden(task: Any) -> bool:
    """#12822 au repos, #16648 sous-titre d'appel en direct : ni lu ni écrit dans un cache."""
    return _is_at_rest(task) or is_live_call_caption(getattr(task, 'message_id', None))


def _structure_kwargs(task: Any) -> dict:
    """Le choix de cache transmis au service ML : absent pour un texte ordinaire (signature d'avant)."""
    return {'use_cache': False} if _cache_forbidden(task) else {}


UNSUPPORTED_LANGUAGE = 'UNSUPPORTED_LANGUAGE'

# #24668 — le libellé d'un échec : jamais le texte de l'exception, qui peut
# citer le texte d'entrée (la parole d'un sous-titre d'appel, #16648).
TRANSLATION_FAILED_ERROR = 'Translation failed'


def unsupported_language(source_language: str, target_language: str) -> Optional[str]:
    """La langue de la paire que NLLB-200 ne connaît pas, ou None.

    Juge contre `LANGUAGE_MAPPINGS`, la table même que lit `TranslatorEngine`
    (#3659) : `byv`, `bas`, `dua`, `ewo`, `fan`, `ksf`, `nnh` sont offertes au
    produit et jamais traduites. `auto` est laissé à la détection.
    """
    if source_language != 'auto' and source_language not in LANGUAGE_MAPPINGS:
        return source_language
    if target_language not in LANGUAGE_MAPPINGS:
        return target_language
    return None


def refusal_is_understood(task: Any) -> bool:
    """La passerelle a-t-elle annoncé lire `UNSUPPORTED_LANGUAGE` ?

    Une passerelle plus ancienne compterait le refus comme une erreur ordinaire
    — huit en 30 s ouvrent son disjoncteur et coupent TOUTES les traductions —
    et, sur `[en, byv]`, solderait la tâche entière, deadman `en` compris. Elle
    garde donc le sort d'avant ce lot : le silence.
    """
    return UNSUPPORTED_LANGUAGE in getattr(task, 'accepted_error_codes', ())


def _create_unsupported_result(task: Any, target_language: str, language: str) -> dict:
    """Réponse TERMINALE d'une paire intraduisible : l'original, l'erreur, son code.

    Sans elle, l'échec ressemblait à un modèle pas encore chargé, la publication
    le jetait comme tout résultat en `error`, et la passerelle relançait cinq
    fois un travail qui ne pourra jamais se faire (incident 2026-11-01).
    """
    return {
        **_create_error_result(
            task, target_language, f"Langue '{language}' sans code NLLB-200 (#3659)"
        ),
        'errorCode': UNSUPPORTED_LANGUAGE,
        'conversationId': task.conversation_id,
    }


def inference_timeout_for(text_length: int) -> float:
    """Budget d'inférence (secondes) proportionnel à la longueur du texte.

    ≤ 500 chars : base 45 s (comportement historique, inchangé pour les
    messages courts) ; au-delà : +45 s par tranche de 500 chars, plafonné
    à 360 s.
    """
    extra = INFERENCE_TIMEOUT_PER_500_CHARS_S * max(0, text_length - 500) / 500.0
    return min(INFERENCE_TIMEOUT_MAX_S, INFERENCE_TIMEOUT_BASE_S + extra)


async def process_single_translation(
    task: TranslationTask,
    worker_name: str,
    translation_service: Any,
    translation_cache: Optional[Any],
    publish_func: Callable
) -> List[dict]:
    """
    Traite une tâche de traduction unique

    Args:
        task: Tâche de traduction
        worker_name: Nom du worker
        translation_service: Service de traduction ML
        translation_cache: Service de cache Redis
        publish_func: Fonction pour publier les résultats

    Returns:
        Liste des résultats de traduction
    """
    results = []

    with task_scope(_is_at_rest(task), task.message_id):
        try:
            # Une langue à la fois : l'inférence ML est sérialisée par le lock
            # modèle (model_loader.get_model_inference_lock), un fan-out
            # concurrent ne parallélise rien mais fait courir le budget de
            # CHAQUE langue pendant l'attente des autres — un texte long
            # multi-langues expirait alors toutes ses langues d'un coup.
            for target_language in task.target_languages:
                refused = unsupported_language(task.source_language, target_language)
                if refused is not None:
                    if refusal_is_understood(task):
                        await publish_func(
                            task.task_id, _create_unsupported_result(task, target_language, refused), target_language
                        )
                    continue
                try:
                    result = await _translate_single_language(
                        task=task,
                        target_language=target_language,
                        worker_name=worker_name,
                        translation_service=translation_service,
                        translation_cache=translation_cache
                    )

                    result['poolType'] = 'any' if task.conversation_id == 'any' else 'normal'
                    result['created_at'] = task.created_at

                    await publish_func(task.task_id, with_reply_context(task, result), target_language)
                    results.append(result)

                except Exception as e:
                    logger.error(
                        f"Translation error for {target_language} in {task.task_id}: {shown(str(e))}"
                    )
                    error_result = _create_error_result(task, target_language, TRANSLATION_FAILED_ERROR)
                    await publish_func(task.task_id, with_reply_context(task, error_result), target_language)

        except Exception as e:
            logger.error(f"Error processing single task {task.task_id}: {shown(str(e))}")

    return results


async def process_batch_translation(
    tasks: List[TranslationTask],
    worker_name: str,
    translation_service: Any,
    publish_func: Callable
) -> int:
    """
    Traite un batch de tâches de traduction

    OPTIMISATION: 2-3x plus rapide que N appels individuels

    Args:
        tasks: Liste de tâches de traduction
        worker_name: Nom du worker
        translation_service: Service de traduction ML
        publish_func: Fonction pour publier les résultats

    Returns:
        Nombre de traductions complétées
    """
    if not tasks:
        return 0

    with batch_scope((_is_at_rest(task), task.message_id) for task in tasks):
        return await _process_batch(tasks, worker_name, translation_service, publish_func)


async def _publish_under_task_regime(publish_func: Callable, task: Any, result: dict, target_language: str):
    with task_scope(_is_at_rest(task), task.message_id):
        await publish_func(task.task_id, with_reply_context(task, result), target_language)


async def _process_batch(
    tasks: List[TranslationTask],
    worker_name: str,
    translation_service: Any,
    publish_func: Callable
) -> int:
    batch_start = time.time()
    translations_completed = 0

    try:
        # Extraire les informations communes
        source_lang = tasks[0].source_language
        target_langs = tasks[0].target_languages
        model_type = tasks[0].model_type
        pool_type = 'any' if tasks[0].conversation_id == 'any' else 'normal'

        # Extraire les textes
        texts = [t.text for t in tasks]

        logger.info(
            f"⚡ [BATCH] Worker {worker_name}: processing {len(texts)} texts "
            f"({source_lang}→{target_langs})"
        )

        # Pour chaque langue cible
        for target_lang in target_langs:
            refused = unsupported_language(source_lang, target_lang)
            if refused is not None:
                for task in filter(refusal_is_understood, tasks):
                    await _publish_under_task_regime(
                        publish_func, task, _create_unsupported_result(task, target_lang, refused), target_lang
                    )
                continue
            try:
                # Utiliser le batch translation du service ML — budget = somme
                # des budgets individuels (proportionnels à la longueur).
                batch_timeout = sum(inference_timeout_for(len(t)) for t in texts)
                if translation_service and hasattr(translation_service, '_ml_translate_batch'):
                    try:
                        translated_texts = await asyncio.wait_for(
                            translation_service._ml_translate_batch(
                                texts=texts,
                                source_lang=source_lang,
                                target_lang=target_lang,
                                model_type=model_type
                            ),
                            timeout=batch_timeout
                        )
                    except asyncio.TimeoutError:
                        logger.error(f"⏱️ [BATCH] Timeout ({batch_timeout:.0f}s) for {source_lang}→{target_lang} batch={len(texts)}")
                        raise
                    item_failed = [False] * len(translated_texts)
                    item_codes = [None] * len(translated_texts)
                else:
                    # Fallback: traduire un par un
                    translated_texts = []
                    item_failed = []
                    item_codes = []
                    for task, text in zip(tasks, texts):
                        single_budget = inference_timeout_for(len(text))
                        try:
                            with task_scope(_is_at_rest(task), task.message_id):
                                result = await asyncio.wait_for(
                                    translation_service.translate_with_structure(
                                        text=text,
                                        source_language=source_lang,
                                        target_language=target_lang,
                                        model_type=model_type,
                                        source_channel='zmq_batch',
                                        **_structure_kwargs(task)
                                    ),
                                    timeout=single_budget
                                )
                        except asyncio.TimeoutError:
                            logger.error(f"⏱️ [BATCH] Single inference timeout ({single_budget:.0f}s, {len(text)} chars) {source_lang}→{target_lang}")
                            raise
                        # `translate_with_structure` avale ses propres échecs et
                        # rend un texte de REPLI marqué `error` plutôt que de
                        # lever — jamais le prendre pour une vraie traduction
                        # (#3663) : servir l'ORIGINAL, pas le repli.
                        failed = bool(result.get('error'))
                        item_failed.append(failed)
                        item_codes.append(result.get('error_code'))
                        translated_texts.append(text if failed else result.get('translated_text', text))

                # Distribuer les résultats
                for i, (task, translated_text) in enumerate(zip(tasks, translated_texts)):
                    processing_time = time.time() - batch_start
                    failed = item_failed[i] if i < len(item_failed) else False

                    result = {
                        'messageId': task.message_id,
                        'translatedText': translated_text,
                        'sourceLanguage': source_lang,
                        'targetLanguage': target_lang,
                        'confidenceScore': 0.0 if failed else 0.95,
                        'processingTime': processing_time,
                        'modelType': model_type,
                        'workerName': worker_name,
                        'fromCache': False,
                        'batchSize': len(tasks),
                        'batchIndex': i,
                        'poolType': pool_type,
                        'created_at': task.created_at,
                        **({'error': 'ML translation unavailable — served original'} if failed else {}),
                        **({'errorCode': item_codes[i]} if failed and item_codes[i] else {})
                    }

                    await _publish_under_task_regime(publish_func, task, result, target_lang)
                    translations_completed += 1

            except Exception as e:
                logger.error(f"[BATCH] Translation error for {target_lang}: {shown(str(e))}")
            else:
                continue
            for task in tasks:
                error_result = _create_error_result(task, target_lang, TRANSLATION_FAILED_ERROR)
                await _publish_under_task_regime(publish_func, task, error_result, target_lang)

        batch_time = (time.time() - batch_start) * 1000
        logger.info(
            f"✅ [BATCH] {len(tasks)} translations completed in {batch_time:.0f}ms "
            f"({batch_time/len(tasks):.0f}ms/text)"
        )

    except Exception as e:  # pragma: no cover
        logger.error(f"[BATCH] General batch error: {shown(str(e))}")

    return translations_completed


async def _translate_single_language(
    task: TranslationTask,
    target_language: str,
    worker_name: str,
    translation_service: Any,
    translation_cache: Optional[Any]
) -> dict:
    """
    Traduit un texte vers une langue cible spécifique (avec cache Redis)

    Args:
        task: Tâche de traduction
        target_language: Langue cible
        worker_name: Nom du worker
        translation_service: Service de traduction ML
        translation_cache: Service de cache Redis

    Returns:
        Résultat de traduction
    """
    start_time = time.time()

    try:
        # ═══════════════════════════════════════════════════════════════════
        # ÉTAPE 1: Vérifier le cache
        # ═══════════════════════════════════════════════════════════════════
        use_cache = translation_cache is not None and not _cache_forbidden(task)
        if use_cache:
            cached = await translation_cache.get_translation(
                text=task.text,
                source_lang=task.source_language,
                target_lang=target_language,
                model_type=task.model_type
            )

            if cached:
                processing_time = time.time() - start_time
                logger.debug(
                    f"⚡ [CACHE] Hit: {task.source_language}→{target_language} "
                    f"(msg={task.message_id})"
                )

                return {
                    'messageId': task.message_id,
                    'translatedText': cached.get('translated_text', ''),
                    'sourceLanguage': cached.get('source_lang', task.source_language),
                    'targetLanguage': target_language,
                    'confidenceScore': 0.99,
                    'processingTime': processing_time,
                    'modelType': cached.get('model_type', task.model_type),
                    'workerName': worker_name,
                    'fromCache': True,
                    'segmentsCount': 0,
                    'emojisCount': 0
                }

        # ═══════════════════════════════════════════════════════════════════
        # ÉTAPE 2: Traduire si pas en cache
        # ═══════════════════════════════════════════════════════════════════
        if translation_service:
            inference_budget = inference_timeout_for(len(task.text))
            try:
                result = await asyncio.wait_for(
                    translation_service.translate_with_structure(
                        text=task.text,
                        source_language=task.source_language,
                        target_language=target_language,
                        model_type=task.model_type,
                        source_channel='zmq',
                        **_structure_kwargs(task)
                    ),
                    timeout=inference_budget
                )
            except asyncio.TimeoutError:
                logger.error(
                    f"⏱️ [PROCESSOR] Inference timeout ({inference_budget:.0f}s, {len(task.text)} chars) "
                    f"for {task.source_language}→{target_language} "
                    f"msg={task.message_id} task={task.task_id}"
                )
                raise RuntimeError(f"inference_timeout: {task.source_language}→{target_language}")

            processing_time = time.time() - start_time

            # Validation du résultat
            if result is None:
                logger.error(f"Translation service returned None for {worker_name}")
                raise Exception("Translation service returned None")

            if not isinstance(result, dict) or 'translated_text' not in result:
                logger.error(f"Invalid result for {worker_name}: {type(result).__name__}")
                raise Exception(f"Invalid translation result: {type(result).__name__}")

            # `error` marque un texte de REPLI (`_fallback_translate`) — pas une
            # traduction ML. Un échec est un échec : jamais mis en cache (#3663),
            # jamais servi tel quel — le client reçoit l'ORIGINAL, comme si
            # aucune traduction n'avait matché sa langue (règle du Prisme).
            translation_failed = bool(result.get('error'))

            # ═══════════════════════════════════════════════════════════════════
            # ÉTAPE 3: Mettre en cache la nouvelle traduction (jamais un repli)
            # ═══════════════════════════════════════════════════════════════════
            if use_cache and not translation_failed:
                await translation_cache.set_translation(
                    text=task.text,
                    source_lang=task.source_language,
                    target_lang=target_language,
                    translated_text=result['translated_text'],
                    model_type=task.model_type,
                    message_id=task.message_id
                )

            return {
                'messageId': task.message_id,
                'translatedText': task.text if translation_failed else result['translated_text'],
                'sourceLanguage': result.get('detected_language', task.source_language),
                'targetLanguage': target_language,
                'confidenceScore': 0.0 if translation_failed else result.get('confidence', 0.95),
                'processingTime': processing_time,
                'modelType': task.model_type,
                'workerName': worker_name,
                'fromCache': False,
                'segmentsCount': result.get('segments_count', 0),
                'emojisCount': result.get('emojis_count', 0),
                **({'error': result['error']} if translation_failed else {}),
                **({'errorCode': result['error_code']} if translation_failed and result.get('error_code') else {})
            }
        else:
            # Pas de service de traduction disponible : échec explicite, le
            # client reçoit l'original (jamais un texte-témoin `[XX] …`, ni mis
            # en cache — #3663).
            processing_time = time.time() - start_time

            return {
                'messageId': task.message_id,
                'translatedText': task.text,
                'sourceLanguage': task.source_language,
                'targetLanguage': target_language,
                'confidenceScore': 0.0,
                'processingTime': processing_time,
                'modelType': 'fallback',
                'workerName': worker_name,
                'error': 'No translation service available'
            }

    except Exception as e:
        logger.error(f"Translation error in {worker_name}: {shown(str(e))}")
        # Échec explicite : le client reçoit l'ORIGINAL, jamais un texte-témoin
        # `[XX] …` qui ressemblerait à une traduction valide (#3663).
        processing_time = time.time() - start_time

        return {
            'messageId': task.message_id,
            'translatedText': task.text,
            'sourceLanguage': task.source_language,
            'targetLanguage': target_language,
            'confidenceScore': 0.0,
            'processingTime': processing_time,
            'modelType': 'fallback',
            'workerName': worker_name,
            'error': TRANSLATION_FAILED_ERROR
        }


def _create_error_result(
    task: TranslationTask,
    target_language: str,
    error_message: str
) -> dict:
    """
    Crée un résultat d'erreur pour une traduction échouée.

    `translatedText` porte l'ORIGINAL, jamais un texte-témoin `[ERROR: …]` —
    un échec est un échec explicite (`error`), pas une traduction dégradée à
    afficher au client, et rien ici n'est mis en cache (#3663).

    Args:
        task: Tâche de traduction
        target_language: Langue cible
        error_message: Message d'erreur

    Returns:
        Résultat d'erreur
    """
    return {
        'messageId': task.message_id,
        'translatedText': task.text,
        'sourceLanguage': task.source_language,
        'targetLanguage': target_language,
        'confidenceScore': 0.0,
        'processingTime': 0.0,
        'modelType': task.model_type,
        'error': error_message
    }
