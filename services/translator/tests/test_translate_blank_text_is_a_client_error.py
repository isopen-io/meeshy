"""
#24796 — un texte fait de seuls espaces est une erreur du CLIENT.

`POST /translate` levait `HTTPException(400, "Text cannot be empty")` dans son
`try`, et le `except Exception` qui garde la 500 (#24668) l'avalait : le client
recevait `500 {"detail": "Translation failed"}`, une panne du service, pour une
entrée invalide. La 400 doit traverser telle quelle ; la 500 garde son libellé
fixe ; le journal ne recopie pas le texte reçu.

#24795 — l'application de ces témoins monte le VRAI routeur de santé : un
`MagicMock` à sa place était refusé par FastAPI, et 44 témoins de
`test_23_translation_api.py` n'exerçaient aucune route.
"""

import logging
from unittest.mock import AsyncMock, MagicMock, patch

import api.translation_api as translation_api_module
from service_token import service_client

BLANK_SENTINEL = " \t \n "
CONTENT_SENTINEL = "SENTINELLE-24796-CONTENU"


def _translation_service():
    service = MagicMock()
    service.translate_with_structure = AsyncMock(return_value={
        "translated_text": "Bonjour",
        "detected_language": "en",
        "model_used": "basic",
        "confidence": 0.9,
        "from_cache": False,
    })
    return service


def _client(translation_service):
    with patch("api.translation_api.set_services"), \
            patch("api.translation_api.AUDIO_API_AVAILABLE", False):
        api = translation_api_module.TranslationAPI(translation_service=translation_service)
    return service_client(api.app, raise_server_exceptions=False)


def test_blank_text_is_refused_with_400_and_the_validation_detail():
    service = _translation_service()

    response = _client(service).post("/translate", json={
        "text": BLANK_SENTINEL, "source_language": "en", "target_language": "fr",
    })

    assert response.status_code == 400
    assert response.json() == {"detail": "Text cannot be empty"}
    service.translate_with_structure.assert_not_called()


def test_blank_text_refusal_is_not_logged_as_a_translation_failure(caplog):
    with caplog.at_level(logging.DEBUG):
        _client(_translation_service()).post("/translate", json={
            "text": BLANK_SENTINEL, "source_language": "en", "target_language": "fr",
        })

    assert "Erreur traduction API" not in caplog.text
    assert "HTTPException" not in caplog.text


def test_service_failure_still_serves_the_fixed_500_detail():
    service = _translation_service()
    service.translate_with_structure = AsyncMock(side_effect=RuntimeError(CONTENT_SENTINEL))

    response = _client(service).post("/translate", json={
        "text": "Hello", "source_language": "en", "target_language": "fr",
    })

    assert response.status_code == 500
    assert response.json() == {"detail": translation_api_module.TRANSLATION_FAILED_DETAIL}


def test_batch_keeps_its_per_item_shape_for_a_blank_item():
    response = _client(_translation_service()).post("/translate/batch", json=[
        {"text": "Hello", "source_language": "en", "target_language": "fr"},
        {"text": BLANK_SENTINEL, "source_language": "en", "target_language": "fr"},
    ])

    assert response.status_code == 200
    results = response.json()["results"]
    assert results[0]["translated_text"] == "Bonjour"
    assert results[1] == {
        "error": translation_api_module.TRANSLATION_FAILED_DETAIL,
        "original_text": BLANK_SENTINEL,
    }


def test_the_app_under_test_serves_the_real_health_router():
    response = _client(_translation_service()).get("/live")

    assert response.status_code == 200


SERVICE_SECRET = "SECRET-24959-DETAIL"


def test_an_http_exception_raised_by_the_service_serves_the_fixed_500(caplog):
    from fastapi import HTTPException

    service = _translation_service()
    service.translate_with_structure = AsyncMock(
        side_effect=HTTPException(status_code=418, detail=SERVICE_SECRET),
    )

    with caplog.at_level(logging.DEBUG):
        response = _client(service).post("/translate", json={
            "text": "Hello", "source_language": "en", "target_language": "fr",
        })

    assert response.status_code == 500
    assert response.json() == {"detail": translation_api_module.TRANSLATION_FAILED_DETAIL}
    assert SERVICE_SECRET not in response.text
    assert SERVICE_SECRET not in caplog.text
