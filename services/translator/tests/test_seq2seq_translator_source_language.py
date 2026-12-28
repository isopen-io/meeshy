"""Plusieurs directions partagent un même tokenizer : chacune y remet sa langue source avant de traduire (#26319)."""

from types import SimpleNamespace

import pytest

from src.services.translation_ml.seq2seq_translator import Seq2SeqTranslator


torch = pytest.importorskip("torch")


class SharedTokenizer:
    """Comme celui de NLLB : la langue source est un état, écrit en tête de chaque entrée."""

    pad_token_id = 1

    def __init__(self):
        self.src_lang = None
        self.read_as = []

    def convert_tokens_to_ids(self, code):
        return len(code)

    def __call__(self, texts, **_):
        self.read_as.append(self.src_lang)
        ones = torch.ones((len(texts), 3), dtype=torch.long)
        return {"input_ids": ones, "attention_mask": ones}

    def batch_decode(self, rows, **_):
        return ["traduit" for _ in rows]


def translator(tokenizer, source, target):
    model = SimpleNamespace(
        config=SimpleNamespace(model_type="m2m_100"),
        generate=lambda **_: torch.tensor([[2, 5, 6, 2]]),
    )
    return Seq2SeqTranslator(model=model, tokenizer=tokenizer, src_lang=source, tgt_lang=target)


def test_une_direction_gardee_en_memoire_ne_lit_pas_dans_la_langue_de_la_derniere_arrivee():
    tokenizer = SharedTokenizer()
    french = translator(tokenizer, "fra_Latn", "eng_Latn")
    english = translator(tokenizer, "eng_Latn", "fra_Latn")

    french("Désolé pour le retard.", src_lang="fra_Latn", tgt_lang="eng_Latn")
    english("Sorry I'm late.")
    french("Désolé pour le retard.")

    assert tokenizer.read_as == ["fra_Latn", "eng_Latn", "fra_Latn"]
