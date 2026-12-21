"""Banc : coût Python hors modèle d'un message (masquage, plan, garde, recollage)."""
import json, sys, time, statistics, cProfile, pstats
sys.path.insert(0, ".")
from utils.text_segmentation import protect_entities, restore_entities, has_translatable_text, placeholders_kept
from utils.sentence_plan import plan_sentences
from utils.translation_quality import assess_translation
from services.translation_ml.translator_engine import smart_split_text

rows=[json.loads(l) for l in open("benchmark/golden/meeshy-chat.jsonl")]
extra=["Hey @marie regarde https://meeshy.me/x 😂😂 c'est ouf #fun. Tu viens demain ? On se retrouve à 18h.",
       " ".join(r["source"] for r in rows[:8])*3]
corpus=[(r["source"],r["source_lang"],r["target_lang"],r["reference"]) for r in rows]+[(t,"fr","en",t) for t in extra]

def one(text,sl,tl,ref):
    masked,ents=protect_entities(text)
    if not has_translatable_text(masked): return text
    plan=plan_sentences(masked,sl,tl,split_long=lambda s: smart_split_text(s,max_chars=200))
    outs=list(plan.model_inputs)  # modèle factice : renvoie l'entrée
    for s,o in zip(plan.model_inputs,outs): assess_translation(s,o,tl)
    out=plan.assemble(outs)
    placeholders_kept(masked,out)
    return restore_entities(out,ents)

N=int(sys.argv[1]) if len(sys.argv)>1 else 200
for c in corpus: one(*c)
lat=[]
for _ in range(N):
    for c in corpus:
        t=time.perf_counter(); one(*c); lat.append((time.perf_counter()-t)*1e3)
lat.sort()
q=lambda p: lat[max(1,-(-p*len(lat)//100))-1]
print(f"messages={len(lat)} p50={q(50):.3f}ms p95={q(95):.3f}ms p99={q(99):.3f}ms max={lat[-1]:.3f}ms total={sum(lat):.0f}ms")
if "--profile" in sys.argv:
    pr=cProfile.Profile(); pr.enable()
    for c in corpus*50: one(*c)
    pr.disable(); pstats.Stats(pr).sort_stats("cumulative").print_stats(18)
