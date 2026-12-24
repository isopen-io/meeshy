"""
#11268 — le vocal d'un MESSAGE passe avant le média d'un POST. Les requêtes
`audio_process` entrent par une admission à priorités, dont la concurrence est
bornée : quand une place se libère, la requête de plus haute priorité part
d'abord, puis l'ordre d'arrivée départage.
"""

import asyncio

from utils.audio_admission import (
    MESSAGE_VOICE,
    POST_MEDIA,
    AudioAdmission,
    audio_process_concurrency,
    audio_request_priority,
    transcription_published,
)


def test_a_message_vocal_outranks_a_post_media():
    assert audio_request_priority({"messageId": "m", "attachmentId": "a"}) == MESSAGE_VOICE
    assert audio_request_priority({"messageId": "m", "postId": "p", "postMediaId": "pm"}) == POST_MEDIA
    assert MESSAGE_VOICE < POST_MEDIA


def test_the_concurrency_reads_its_environment_and_stays_positive():
    assert audio_process_concurrency({}) == 2
    assert audio_process_concurrency({"AUDIO_PROCESS_CONCURRENCY": "4"}) == 4
    assert audio_process_concurrency({"AUDIO_PROCESS_CONCURRENCY": "0"}) == 2
    assert audio_process_concurrency({"AUDIO_PROCESS_CONCURRENCY": "beaucoup"}) == 2


def test_when_a_place_frees_up_the_message_vocal_goes_before_the_post_media_that_waited_longer():
    async def scenario():
        admission = AudioAdmission(concurrency=1)
        order = []
        release_first = asyncio.Event()

        async def job(name, wait=None):
            order.append(f"start:{name}")
            if wait is not None:
                await wait.wait()
            order.append(f"end:{name}")
            return name

        first = asyncio.create_task(admission.run(POST_MEDIA, lambda: job("post-1", release_first)))
        await asyncio.sleep(0)
        queued_post = asyncio.create_task(admission.run(POST_MEDIA, lambda: job("post-2")))
        await asyncio.sleep(0)
        queued_vocal = asyncio.create_task(admission.run(MESSAGE_VOICE, lambda: job("vocal")))
        await asyncio.sleep(0)
        release_first.set()
        results = await asyncio.gather(first, queued_post, queued_vocal)
        return order, results

    order, results = asyncio.run(scenario())

    assert results == ["post-1", "post-2", "vocal"]
    assert order.index("start:vocal") < order.index("start:post-2")


def test_a_failing_job_frees_its_place_and_lets_its_error_through():
    async def scenario():
        admission = AudioAdmission(concurrency=1)

        async def broken():
            raise RuntimeError("whisper")

        async def fine():
            return "ok"

        failed = asyncio.create_task(admission.run(MESSAGE_VOICE, broken))
        after = asyncio.create_task(admission.run(MESSAGE_VOICE, fine))
        outcomes = await asyncio.gather(failed, after, return_exceptions=True)
        return outcomes

    failed, after = asyncio.run(scenario())

    assert isinstance(failed, RuntimeError)
    assert after == "ok"


def test_never_runs_more_jobs_at_once_than_its_concurrency():
    async def scenario():
        admission = AudioAdmission(concurrency=2)
        running = 0
        peak = 0

        async def job():
            nonlocal running, peak
            running += 1
            peak = max(peak, running)
            await asyncio.sleep(0.01)
            running -= 1

        await asyncio.gather(*(admission.run(POST_MEDIA, job) for _ in range(6)))
        return peak

    assert asyncio.run(scenario()) == 2


async def _settle():
    for _ in range(10):
        await asyncio.sleep(0)


async def _voices(admission, names, synthesis, log, priority=MESSAGE_VOICE):
    async def voice(name):
        log.append(f"transcrit:{name}")
        await transcription_published()
        log.append(f"synthese:{name}")
        await synthesis.wait()
        return name

    tasks = [asyncio.create_task(admission.run(priority, lambda name=name: voice(name))) for name in names]
    await _settle()
    return tasks


def test_a_transcription_never_waits_for_the_synthesis_of_other_vocals():
    """#26330 — deux vocaux en synthèse retenaient la transcription de tous les suivants."""
    async def scenario():
        admission, synthesis, log = AudioAdmission(concurrency=2), asyncio.Event(), []
        tasks = await _voices(admission, "abcde", synthesis, log)
        before = list(log)
        synthesis.set()
        return before, await asyncio.gather(*tasks)

    before, results = asyncio.run(scenario())

    assert [e for e in before if e.startswith("transcrit")] == [f"transcrit:{n}" for n in "abcde"]
    assert [e for e in before if e.startswith("synthese")] == ["synthese:a", "synthese:b"]
    assert results == list("abcde")


def test_the_synthesis_also_serves_the_message_vocal_before_the_post_media():
    async def scenario():
        admission, synthesis, log = AudioAdmission(concurrency=1), asyncio.Event(), []
        tasks = await _voices(admission, ["en-cours", "post"], synthesis, log, POST_MEDIA)
        tasks += await _voices(admission, ["vocal"], synthesis, log)
        synthesis.set()
        await asyncio.gather(*tasks)
        return [e for e in log if e.startswith("synthese")]

    assert asyncio.run(scenario()) == ["synthese:en-cours", "synthese:vocal", "synthese:post"]


def test_a_failed_or_cancelled_synthesis_gives_both_places_back():
    async def scenario():
        admission, synthesis, log = AudioAdmission(concurrency=1), asyncio.Event(), []

        async def broken():
            await transcription_published()
            raise RuntimeError("tts")

        failed = await asyncio.gather(admission.run(MESSAGE_VOICE, broken), return_exceptions=True)
        running, waiting = await _voices(admission, ["en-cours", "en-attente"], synthesis, log)
        waiting.cancel()
        running.cancel()
        await asyncio.gather(running, waiting, return_exceptions=True)
        synthesis.set()
        after = await _voices(admission, ["apres"], synthesis, log)
        return failed, await asyncio.wait_for(asyncio.gather(*after), timeout=1)

    failed, after = asyncio.run(scenario())

    assert isinstance(failed[0], RuntimeError)
    assert after == ["apres"]


def test_outside_the_admission_or_twice_the_signal_changes_nothing():
    async def scenario():
        await transcription_published()

        async def twice():
            await transcription_published()
            await transcription_published()
            return "ok"

        return await asyncio.wait_for(AudioAdmission(concurrency=1).run(MESSAGE_VOICE, twice), timeout=1)

    assert asyncio.run(scenario()) == "ok"
