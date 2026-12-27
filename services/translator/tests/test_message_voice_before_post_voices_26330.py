"""#26330 — la voix d'un vocal de message passe avant celles d'un post.

Un post parlé demande sa voix dans toutes les langues de la plateforme : près
d'une heure de synthèse. Le tour de parole servait dans l'ordre d'arrivée, et le
vocal d'une conversation attendait derrière les voix du post déjà en file ; deux
posts tenaient même les deux places de synthèse.
"""

import asyncio

import pytest

from utils.audio_admission import MESSAGE_VOICE, POST_MEDIA, AudioAdmission, transcription_published
from utils.synthesis_turn import SynthesisTurn


async def _settle():
    for _ in range(20):
        await asyncio.sleep(0.001)


@pytest.mark.asyncio
async def test_a_message_voice_speaks_before_the_post_voices_that_waited_longer():
    admission, turn, spoken, first_ends = AudioAdmission(concurrency=2), SynthesisTurn(), [], asyncio.Event()

    async def speak(name):
        async with turn:
            spoken.append(name)
            await first_ends.wait()

    async def post():
        await transcription_published()
        await asyncio.gather(*(speak(f"post-{i}") for i in range(4)))

    async def vocal():
        await transcription_published()
        await speak("vocal")

    tasks = [asyncio.create_task(admission.run(POST_MEDIA, post))]
    await _settle()
    tasks.append(asyncio.create_task(admission.run(MESSAGE_VOICE, vocal)))
    await _settle()
    first_ends.set()
    await asyncio.wait_for(asyncio.gather(*tasks), timeout=2)

    assert spoken == ["post-0", "vocal", "post-1", "post-2", "post-3"]


@pytest.mark.asyncio
async def test_posts_never_hold_every_synthesis_place():
    admission, posts_end, reached = AudioAdmission(concurrency=2), asyncio.Event(), []

    async def post():
        await transcription_published()
        await posts_end.wait()

    async def vocal():
        await transcription_published()
        reached.append("vocal")

    posts = [asyncio.create_task(admission.run(POST_MEDIA, post)) for _ in range(3)]
    await _settle()
    await asyncio.wait_for(admission.run(MESSAGE_VOICE, vocal), timeout=1)
    posts_end.set()
    await asyncio.gather(*posts)

    assert reached == ["vocal"]


@pytest.mark.asyncio
async def test_voices_asked_outside_any_audio_task_keep_their_arrival_order():
    turn, spoken = SynthesisTurn(), []

    async def speak(name):
        async with turn:
            spoken.append(name)
            await asyncio.sleep(0)

    await asyncio.wait_for(asyncio.gather(*(speak(i) for i in range(5))), timeout=2)

    assert spoken == [0, 1, 2, 3, 4]


@pytest.mark.asyncio
async def test_a_voice_cancelled_while_it_receives_the_turn_hands_it_on():
    turn = SynthesisTurn()

    async def speak():
        async with turn:
            return True

    await turn.__aenter__()
    leaving, next_one = asyncio.create_task(speak()), asyncio.create_task(speak())
    await _settle()
    await turn.__aexit__(None, None, None)
    leaving.cancel()

    outcomes = await asyncio.wait_for(asyncio.gather(leaving, next_one, return_exceptions=True), timeout=2)

    assert isinstance(outcomes[0], asyncio.CancelledError)
    assert outcomes[1] is True
