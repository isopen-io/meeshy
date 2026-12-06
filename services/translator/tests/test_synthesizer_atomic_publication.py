"""
Une resynthèse ne tronque jamais un audio traduit en cours d'envoi (#22128).

`GET /v1/audio/{filename}` sert `OUTPUT_DIR/translated/{message_id}_{langue}.{format}`
avec un `Content-Length` fixé à l'admission (`fstat` du descripteur admis). La
décision 2026-12-05 (#21677) attribue aux PRODUCTEURS la garantie d'un corps complet :
un fichier servi ne se réécrit jamais en place. Le synthétiseur travaille donc sur des
fichiers privés (nom refusé par la garde du fichier servi) et publie le résultat par
un seul `os.replace`, qui laisse le descripteur déjà admis sur l'ancien inode.

Les doubles imitent ce que font les vrais producteurs : le backend ouvre sa sortie en
`wb` (comme `torchaudio.save`) et l'écrit par blocs ; l'export pydub fait de même. Une
sonde relève, entre deux blocs, tout ce qu'un lecteur pourrait admettre.
"""

import asyncio
import os
import sys
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'src'))

try:
    import pydub
    from services.tts.synthesizer import Synthesizer
    from utils.audio_file_guard import AUDIO_FILE_NAME_PATTERN
    _IMPORT_OK = True
except Exception:  # pragma: no cover - pile ML optionnelle absente
    _IMPORT_OK = False

pytestmark = pytest.mark.skipif(
    not _IMPORT_OK,
    reason="Synthesizer import requires the TTS backend stack",
)

OLD_WAV = b"RIFF-old-" + b"A" * 300_000
NEW_WAV = b"RIFF-new-" + b"B" * 70_000
CHUNK = 16_384


def _servable_snapshot(translated_dir):
    return {
        name: (translated_dir / name).read_bytes()
        for name in os.listdir(translated_dir)
        if AUDIO_FILE_NAME_PATTERN.fullmatch(name)
    }


class Probe:
    """Relève ce qu'un lecteur admettrait sous un nom servable pendant le travail."""

    def __init__(self, translated_dir):
        self.translated_dir = translated_dir
        self.snapshots = []

    def __call__(self):
        self.snapshots.append(_servable_snapshot(self.translated_dir))


def _write_in_chunks(path, payload, probe):
    with open(path, "wb") as f:
        for start in range(0, len(payload), CHUNK):
            f.write(payload[start:start + CHUNK])
            f.flush()
            probe()


class ChunkedBackend:
    def __init__(self, payload, probe, fail=False):
        self.payload = payload
        self.probe = probe
        self.fail = fail

    async def synthesize(self, text, language, output_path, **kwargs):
        _write_in_chunks(output_path, self.payload[: len(self.payload) // 2] if self.fail else self.payload, self.probe)
        if self.fail:
            raise RuntimeError("backend en panne au milieu de l'écriture")
        return output_path


def _fake_audio_segment(probe, transcode, fail=False):
    class FakeAudioSegment:
        def __init__(self, data):
            self.data = data

        @classmethod
        def from_file(cls, path, format=None):
            with open(path, "rb") as f:
                return cls(f.read())

        def export(self, out_path, **kwargs):
            encoded = transcode(self.data)
            _write_in_chunks(out_path, encoded[: len(encoded) // 2] if fail else encoded, probe)
            if fail:
                raise RuntimeError("ffmpeg en panne au milieu de l'export")
            return out_path

    return FakeAudioSegment


def _opus_of(wav):
    return b"OggS-" + wav[::2]


@pytest.fixture
def synth(tmp_path, monkeypatch):
    s = Synthesizer(output_dir=tmp_path, default_format="opus")

    async def fake_duration(audio_path):
        return 1234

    monkeypatch.setattr(s, "_get_duration_ms", fake_duration)
    return s


def _translated(synth):
    return synth.output_dir / "translated"


async def _resynthesize(synth, backend, output_format):
    return await synth.synthesize_with_voice(
        text="Bonjour tout le monde, ceci est un test.",
        target_language="en",
        backend=backend,
        model=SimpleNamespace(value="chatterbox"),
        model_info=SimpleNamespace(quality_score=90.0),
        output_format=output_format,
        message_id="msg123",
    )


def _read_all(fd):
    os.lseek(fd, 0, os.SEEK_SET)
    chunks = []
    while True:
        chunk = os.read(fd, 65536)
        if not chunk:
            return b"".join(chunks)
        chunks.append(chunk)


@pytest.mark.asyncio
async def test_a_reader_admitted_before_a_wav_resynthesis_reads_the_old_file_whole(synth):
    served = _translated(synth) / "msg123_en.wav"
    served.write_bytes(OLD_WAV)
    fd = os.open(served, os.O_RDONLY)
    try:
        admitted_size = os.fstat(fd).st_size

        await _resynthesize(synth, ChunkedBackend(NEW_WAV, Probe(_translated(synth))), "wav")

        assert os.fstat(fd).st_size == admitted_size
        assert _read_all(fd) == OLD_WAV
    finally:
        os.close(fd)
    assert served.read_bytes() == NEW_WAV


@pytest.mark.asyncio
async def test_a_reader_admitted_before_an_opus_resynthesis_reads_the_old_file_whole(synth, monkeypatch):
    probe = Probe(_translated(synth))
    monkeypatch.setattr(pydub, "AudioSegment", _fake_audio_segment(probe, _opus_of))
    old_opus = _opus_of(OLD_WAV)
    served = _translated(synth) / "msg123_en.opus"
    served.write_bytes(old_opus)
    fd = os.open(served, os.O_RDONLY)
    try:
        admitted_size = os.fstat(fd).st_size

        await _resynthesize(synth, ChunkedBackend(NEW_WAV, probe), "opus")

        assert os.fstat(fd).st_size == admitted_size
        assert _read_all(fd) == old_opus
    finally:
        os.close(fd)
    assert served.read_bytes() == _opus_of(NEW_WAV)


@pytest.mark.asyncio
async def test_no_servable_name_ever_shows_a_partial_file_during_a_resynthesis(synth, monkeypatch):
    probe = Probe(_translated(synth))
    monkeypatch.setattr(pydub, "AudioSegment", _fake_audio_segment(probe, _opus_of))
    (_translated(synth) / "msg123_en.opus").write_bytes(_opus_of(OLD_WAV))
    before = _servable_snapshot(_translated(synth))

    result = await _resynthesize(synth, ChunkedBackend(NEW_WAV, probe), "opus")

    assert probe.snapshots, "la sonde n'a jamais été appelée"
    assert all(snapshot == before for snapshot in probe.snapshots)
    assert _servable_snapshot(_translated(synth)) == {"msg123_en.opus": _opus_of(NEW_WAV)}
    assert result.audio_path == str(_translated(synth) / "msg123_en.opus")


@pytest.mark.asyncio
async def test_a_first_synthesis_publishes_the_served_name_only_in_its_final_form(synth, monkeypatch):
    probe = Probe(_translated(synth))
    monkeypatch.setattr(pydub, "AudioSegment", _fake_audio_segment(probe, _opus_of))

    await _resynthesize(synth, ChunkedBackend(NEW_WAV, probe), "opus")

    assert all(snapshot == {} for snapshot in probe.snapshots)
    assert sorted(os.listdir(_translated(synth))) == ["msg123_en.opus"]


@pytest.mark.asyncio
async def test_successful_synthesis_leaves_no_work_file(synth, monkeypatch):
    probe = Probe(_translated(synth))
    monkeypatch.setattr(pydub, "AudioSegment", _fake_audio_segment(probe, _opus_of))

    result = await _resynthesize(synth, ChunkedBackend(NEW_WAV, probe), "opus")

    assert sorted(os.listdir(_translated(synth))) == ["msg123_en.opus"]
    assert result.format == "opus"
    assert result.audio_url == "/outputs/audio/translated/msg123_en.opus"
    assert result.duration_ms == 1234


@pytest.mark.asyncio
async def test_a_failing_backend_leaves_the_served_file_intact_and_no_work_file(synth):
    served = _translated(synth) / "msg123_en.wav"
    served.write_bytes(OLD_WAV)

    with pytest.raises(RuntimeError):
        await _resynthesize(synth, ChunkedBackend(NEW_WAV, Probe(_translated(synth)), fail=True), "wav")

    assert os.listdir(_translated(synth)) == ["msg123_en.wav"]
    assert served.read_bytes() == OLD_WAV


@pytest.mark.asyncio
async def test_a_failing_conversion_falls_back_to_the_wav_and_leaves_no_work_file(synth, monkeypatch):
    probe = Probe(_translated(synth))
    monkeypatch.setattr(pydub, "AudioSegment", _fake_audio_segment(probe, _opus_of, fail=True))
    old_opus = _opus_of(OLD_WAV)
    (_translated(synth) / "msg123_en.opus").write_bytes(old_opus)

    result = await _resynthesize(synth, ChunkedBackend(NEW_WAV, probe), "opus")

    assert result.audio_path == str(_translated(synth) / "msg123_en.wav")
    assert result.format == "opus"
    assert _servable_snapshot(_translated(synth)) == {
        "msg123_en.opus": old_opus,
        "msg123_en.wav": NEW_WAV,
    }
    assert sorted(os.listdir(_translated(synth))) == ["msg123_en.opus", "msg123_en.wav"]


def test_the_served_file_guard_refuses_a_hidden_work_name():
    assert AUDIO_FILE_NAME_PATTERN.fullmatch(".msg123_en.0123456789abcdef0123456789abcdef.wav") is None
    assert AUDIO_FILE_NAME_PATTERN.fullmatch("msg123_en.wav") is not None


class RecordingBackend(ChunkedBackend):
    def __init__(self, payload, probe):
        super().__init__(payload, probe)
        self.output_paths = []

    async def synthesize(self, text, language, output_path, **kwargs):
        self.output_paths.append(output_path)
        return await super().synthesize(text, language, output_path, **kwargs)


@pytest.mark.asyncio
async def test_the_work_file_lives_next_to_the_served_file_under_a_name_the_guard_refuses(synth):
    backend = RecordingBackend(NEW_WAV, Probe(_translated(synth)))

    await _resynthesize(synth, backend, "wav")

    [work_path] = backend.output_paths
    assert os.path.dirname(work_path) == str(_translated(synth))
    assert AUDIO_FILE_NAME_PATTERN.fullmatch(os.path.basename(work_path)) is None


class InterleavingBackend:
    def __init__(self, payload):
        self.payload = payload

    async def synthesize(self, text, language, output_path, **kwargs):
        with open(output_path, "wb") as f:
            for start in range(0, len(self.payload), CHUNK):
                f.write(self.payload[start:start + CHUNK])
                f.flush()
                await asyncio.sleep(0)
        return output_path


@pytest.mark.asyncio
async def test_two_concurrent_resyntheses_of_one_message_both_publish_a_whole_file(synth):
    first, second = b"RIFF-one-" + b"1" * 90_000, b"RIFF-two-" + b"2" * 90_000

    results = await asyncio.gather(
        _resynthesize(synth, InterleavingBackend(first), "wav"),
        _resynthesize(synth, InterleavingBackend(second), "wav"),
    )

    assert [r.audio_path for r in results] == [str(_translated(synth) / "msg123_en.wav")] * 2
    assert (_translated(synth) / "msg123_en.wav").read_bytes() in (first, second)
    assert os.listdir(_translated(synth)) == ["msg123_en.wav"]


class CancelledBackend:
    async def synthesize(self, text, language, output_path, **kwargs):
        with open(output_path, "wb") as f:
            f.write(NEW_WAV[:CHUNK])
        raise asyncio.CancelledError()


@pytest.mark.asyncio
async def test_a_cancelled_resynthesis_leaves_the_served_file_intact_and_no_work_file(synth):
    served = _translated(synth) / "msg123_en.wav"
    served.write_bytes(OLD_WAV)

    with pytest.raises(asyncio.CancelledError):
        await _resynthesize(synth, CancelledBackend(), "wav")

    assert os.listdir(_translated(synth)) == ["msg123_en.wav"]
    assert served.read_bytes() == OLD_WAV


class SilentBackend:
    async def synthesize(self, text, language, output_path, **kwargs):
        return output_path


@pytest.mark.asyncio
@pytest.mark.parametrize("output_format", ["wav", "opus"])
async def test_a_backend_that_writes_nothing_fails_the_synthesis_and_keeps_the_served_file(synth, output_format):
    served = _translated(synth) / f"msg123_en.{output_format}"
    served.write_bytes(OLD_WAV)

    with pytest.raises(RuntimeError):
        await _resynthesize(synth, SilentBackend(), output_format)

    assert os.listdir(_translated(synth)) == [served.name]
    assert served.read_bytes() == OLD_WAV
