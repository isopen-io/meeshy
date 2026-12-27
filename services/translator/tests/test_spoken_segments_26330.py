"""#26330 — le calage d'un son traduit se déduit du texte prononcé : l'écouter de nouveau coûtait plus que le fabriquer."""

from types import SimpleNamespace

import pytest

from durable_redis_double import DictRedis
from services.audio_pipeline.spoken_segments import spoken_segments
from test_translation_text_survives_tts_failure import TEXT, _run, _stage


def _timed(text, duration_ms=10_000, **more):
    return spoken_segments(text, duration_ms, speaker_id="s0", language="en", **more)


@pytest.mark.parametrize("text", [
    "Hello, I confirm the meeting of tomorrow morning at ten in the main hall. Please tell the whole team.",
    "你好，我确认明天上午十点在大厅开会。请通知整个团队。",
    "Oui",
    "a" * 90,
])
def test_segments_cover_the_whole_sound_and_the_whole_text_in_order(text):
    segments = _timed(text)

    assert "".join(s["text"] for s in segments).replace(" ", "") == text.replace(" ", "")
    assert (segments[0]["startMs"], segments[-1]["endMs"]) == (0, 10_000)
    assert all(a["endMs"] == b["startMs"] for a, b in zip(segments, segments[1:]))
    assert all(s["startMs"] < s["endMs"] for s in segments)


def test_a_segment_never_straddles_two_sentences():
    assert [s["text"] for s in _timed("One two. Three four.")] == ["One two.", "Three four."]


def test_a_longer_passage_lasts_longer():
    short, long = _timed("Yes. Extraordinarily complicated circumstances.")

    assert long["endMs"] - long["startMs"] > 2 * (short["endMs"] - short["startMs"])


def test_segments_start_where_the_turn_starts_and_carry_its_voice():
    only = _timed("Yes.", 500, start_ms=2_000, voice_similarity=0.7)

    assert only == [{
        "text": "Yes.", "startMs": 2_000, "endMs": 2_500, "speakerId": "s0",
        "voiceSimilarityScore": 0.7, "confidence": 0.9, "language": "en",
    }]


@pytest.mark.parametrize("text,duration", [("", 1_000), ("   ", 1_000), ("Yes.", 0)])
def test_nothing_spoken_gives_no_segment(text, duration):
    assert _timed(text, duration) == []


async def test_a_translated_sound_is_not_listened_to_again(monkeypatch, tmp_path):
    def listening(*_a, **_k):
        raise AssertionError("le son traduit a été réécouté")

    monkeypatch.setattr("services.transcription_service.get_transcription_service", listening)
    track = tmp_path / "piste.opus"
    track.write_bytes(b"onde")

    async def speak(**_):
        return SimpleNamespace(
            audio_path=str(track), audio_url="/x", duration_ms=4_000, format="opus", voice_cloned=False,
            voice_quality=0.0, processing_time_ms=1, audio_data_base64=None, audio_mime_type="audio/ogg",
        )

    results = await _run(_stage(DictRedis(), speak), [], languages=("en",))

    segments = results["en"].segments
    assert len(segments) > 1
    assert " ".join(s["text"] for s in segments) == f"en:{TEXT}"
    assert segments[-1]["endMs"] == 4_000
