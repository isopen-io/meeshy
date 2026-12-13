import json, html
C = json.load(open('/home/user/stk-canvas/net/out/objects.json'))
URL = {'ciel': '535d06eb89e36ef68b6519aceffef235', 'transport': 'ee539d0b9cd43eb49abae79837739802', 'drapeaux': 'e75bbc89c35e3b890a4d10cf6e8165ed', 'ecole': '14ddeaefcd82309af62451efb730084a', 'rue': '507cbe6335b19b168112f4ebc8777aa3', 'animaux': '0a1b0eed6e61158a7c5d405456d8e953', 'scenes1': 'db9b836d30f9edf472b98f4c9a841f25', 'scenes2': 'ed0e02eed0ec2ddf85549e83b8235373', 'manieres': 'e8a17a544b2b19413b098481028cd2ff'}
OUT = '/home/user/stk-canvas/project/'
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;display=swap" rel="stylesheet">'
BASE = 'body{margin:0}\na{color:#0f766e}a:hover{color:#115e59}\n'
PLAIN = 'class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}'
MOODS = {'joie': 'Joie', 'amour': 'In love', 'rage': 'Rage', 'tristesse': 'Tristesse', 'coeur-brise': 'Cœur brisé', 'morose': 'Morose', 'fatigue': 'Fatigue', 'faim': 'Faim', 'surprise': 'Surprise', 'peur': 'Stress', 'fete': 'Fête', 'cool': 'Cool'}
def sheet_css(names): return ''.join('.sh-%s{background-image:url(/_blob/%s);background-repeat:no-repeat}' % (n, URL[n]) for n in names)
def doc(title, helmet, body, script, w, h):
    return f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{helmet}
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
{script}
</script>
</body>
</html>
'''
e = html.escape
H = {}
H1 = "margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 52px; line-height: 56px; height: 56px; white-space: nowrap"
LEAD = 'margin: 0; font-size: 19px; line-height: 28px; height: 56px; max-width: 1200px; color: #3d3a66'
H2 = "margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 30px; line-height: 40px; white-space: nowrap"
LAB = 'font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #5b5880; line-height: 24px; height: 24px; text-align: center; white-space: nowrap'
CHIP = 'padding: 2px 10px; border-radius: 999px; background: #ccfbf1; color: #0f766e; font-size: 12px; font-weight: 800; line-height: 18px; white-space: nowrap'
STY = {'aplat': 'Aplat', 'trait': 'Trait d’encre', 'papier': 'Papier découpé', 'bombe': 'Bombe', 'craie': 'Craie', 'neon': 'Néon'}
WRAP = 'box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden'
def sec(title, sub): return f'<div style="display: flex; align-items: baseline; gap: 14px; height: 40px"><h2 style="{H2}">{e(title)}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{e(sub)}</span></div>'

# ------------------------------------------------------------------ objets : une ligne par objet, six manières
TS = 180
WN = dict(C['worlds'])
def objets(fname, title, worlds):
    n = sum(1 for o in C['objects'] if o['world'] in worlds); parts = []; h = 48
    parts.append(f'<div style="display: flex; flex-direction: column; gap: 14px; height: 98px"><h1 style="{H1}">{e(title)}</h1><p style="{LEAD}; height: 28px">{n} objets, {n * 6} stickers. Chaque objet est tracé une seule fois, puis rendu de six manières. À gauche, son humeur et les mots qui le font sortir.</p></div>'); h += 98
    for w in worlds:
        objs = [o for o in C['objects'] if o['world'] == w]; rows = []
        head = '<div style="display: flex; height: 24px"><span style="width: 200px"></span>' + ''.join(f'<span style="width: {TS}px; {LAB}">{STY[s]}</span>' for s in C['styles']) + '</div>'
        for o in objs:
            info = f'<div style="width: 200px; height: {TS}px; box-sizing: border-box; padding: 22px 16px 0 0; display: flex; flex-direction: column; gap: 8px; overflow: hidden"><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 21px; line-height: 24px">{e(o["title"])}</span><span style="align-self: flex-start; {CHIP}">Humeur : {e(MOODS[o["mood"]].lower())}</span><span style="font-size: 13px; line-height: 17px; color: #3d3a66">{e(", ".join(o["kw"][:4]))}</span></div>'
            strip = f'<div class="sh-{w}" role="img" aria-label="{e(o["title"])} : six manières" style="width: {6 * TS}px; height: {TS}px; background-size: {6 * TS}px auto; background-position: 0 -{o["row"] * TS}px"></div>'
            rows.append(f'<div style="display: flex; height: {TS}px; border-top: 1px solid #e4e0f5">{info}{strip}</div>')
        parts.append(f'<div style="display: flex; flex-direction: column; gap: 8px">{sec(WN[w], f"{len(objs)} objets, {len(objs) * 6} stickers")}{head}<div style="display: flex; flex-direction: column">{"".join(rows)}</div></div>'); h += 28 + 40 + 8 + 24 + 8 + TS * len(objs)
    h += 56
    body = f'<div style="width: 1360px; height: {h}px; {WRAP}">' + '\n'.join(parts) + '</div>'
    open(OUT + fname, 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + sheet_css(worlds) + '\n</style>', body, PLAIN, 1360, h))
    return h
H['ReelObjets1.dc.html'] = objets('ReelObjets1.dc.html', 'Objets réels : ciel, transports, école et travail', ['ciel', 'transport', 'ecole'])
H['ReelObjets2.dc.html'] = objets('ReelObjets2.dc.html', 'Objets réels : drapeaux, téléphone, robot, rue', ['drapeaux', 'rue'])

# ------------------------------------------------------------------ situations, animaux, manières
MOTION = {'joie': 'a-hop', 'surprise': 'a-hop', 'amour': 'a-beat', 'rage': 'a-shake', 'tristesse': 'a-droop', 'fatigue': 'a-breath', 'fete': 'a-swing', 'cool': 'a-float'}
CSS = '''
@keyframes rFloat{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-6px) rotate(1deg)}}
@keyframes rBeat{0%,100%{transform:scale(1)}14%{transform:scale(1.06)}28%{transform:scale(.98)}42%{transform:scale(1.03)}56%{transform:scale(1)}}
@keyframes rSwing{0%,100%{transform:rotate(-3.5deg)}50%{transform:rotate(3.5deg)}}
@keyframes rHop{0%,100%{transform:translateY(0)}30%{transform:translateY(-10px)}50%{transform:translateY(0)}65%{transform:translateY(-4px)}80%{transform:translateY(0)}}
@keyframes rShake{0%,100%{transform:translateX(0) rotate(0)}20%{transform:translateX(-3px) rotate(-1.5deg)}40%{transform:translateX(3px) rotate(1.5deg)}60%{transform:translateX(-2px) rotate(-1deg)}80%{transform:translateX(2px) rotate(1deg)}}
@keyframes rDroop{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(4px) rotate(-2deg)}}
@keyframes rBreath{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}
.a-float{animation:rFloat 3.6s ease-in-out infinite}.a-beat{animation:rBeat 1.8s ease-in-out infinite}.a-swing{animation:rSwing 2.6s ease-in-out infinite}.a-hop{animation:rHop 2.2s ease-in-out infinite}.a-shake{animation:rShake .9s ease-in-out infinite}.a-droop{animation:rDroop 4.2s ease-in-out infinite}.a-breath{animation:rBreath 4s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.a-float,.a-beat,.a-swing,.a-hop,.a-shake,.a-droop,.a-breath{animation:none}}
'''
cards = []
for i, s in enumerate(C['scenes']):
    sh, j = ('scenes1', i) if i < 18 else ('scenes2', i - 18)
    sprite = f'<div class="sh-{sh} {MOTION[s["mood"]]}" role="img" aria-label="{e(s["caption"])}" style="width: 200px; height: 200px; background-size: 1200px auto; background-position: -{(j % 6) * 200}px -{(j // 6) * 200}px; animation-delay: -{(i * 370) % 2900}ms"></div>'
    cards.append(f'<div style="width: 200px; height: 266px; display: flex; flex-direction: column; align-items: center; gap: 5px">{sprite}<span style="{CHIP}">Humeur : {e(MOODS[s["mood"]].lower())}</span><span style="font-size: 13px; line-height: 17px; height: 34px; color: #3d3a66; text-align: center; overflow: hidden">{e(", ".join(s["kw"][:3]))}</span></div>')
grid = '<div style="display: flex; flex-wrap: wrap; gap: 14px 16px; width: 1280px; height: 1386px">' + ''.join(cards) + '</div>'
A = C['animals']; AT = 150
ahead = '<div style="display: flex; height: 24px"><span style="width: 120px"></span>' + ''.join(f'<span style="width: {AT}px; {LAB}">{e(MOODS[m[0]])}</span>' for m in A['moods']) + '</div>'
arows = []
for r, (sid, name) in enumerate(A['species']):
    tiles = ''.join(f'<div class="sh-animaux {MOTION[m[0]]}" role="img" aria-label="{e(name)}, {e(MOODS[m[0]].lower())}" style="width: {AT}px; height: {AT}px; background-size: {6 * AT}px auto; background-position: -{c * AT}px -{r * AT}px; animation-delay: -{((r * 6 + c) * 410) % 3100}ms"></div>' for c, m in enumerate(A['moods']))
    arows.append(f'<div style="display: flex; align-items: center; height: {AT}px"><span style="width: 120px; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 21px">{e(name)}</span>{tiles}</div>')
note = f'<div style="width: 232px; display: flex; flex-direction: column; gap: 10px; padding: 18px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 18px; align-self: flex-start; margin-top: 32px; box-sizing: border-box"><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 19px; line-height: 22px">Et Mee et Meo ?</span><span style="font-size: 14px; line-height: 20px; color: #3d3a66">Leur nouveau dessin est encore en discussion. En attendant, ces huit animaux jouent les situations. Mee et Meo pourront reprendre exactement les mêmes rôles.</span><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 19px; line-height: 22px; margin-top: 6px">Le mouvement suit l’humeur</span><span style="font-size: 14px; line-height: 20px; color: #3d3a66">La joie sautille, l’amour bat, la rage tremble, la tristesse s’affaisse, la fatigue respire lentement.</span></div>'
animals = f'<div style="display: flex; gap: 28px; height: {24 + 8 * AT}px"><div style="display: flex; flex-direction: column; width: {120 + 6 * AT}px">{ahead}{"".join(arows)}</div>{note}</div>'
mhead = '<div style="display: flex; height: 24px"><span style="width: 80px"></span>' + ''.join(f'<span style="width: 200px; {LAB}">{STY[s]}</span>' for s in C['styles']) + '</div>'
mrows = ''.join(f'<div style="display: flex; align-items: center; height: 200px"><span style="width: 80px; font-size: 13px; font-weight: 800; color: #5b5880; line-height: 17px">{lab}</span><div class="sh-manieres" role="img" aria-label="{lab} en six manières" style="width: 1200px; height: 200px; background-size: 1200px auto; background-position: 0 -{r * 200}px"></div></div>' for r, lab in enumerate(['Un personnage', 'Une situation']))
AH = 48 + 126 + 28 + (40 + 8 + 1386) + 28 + (40 + 8 + 24 + 8 * AT) + 28 + (40 + 8 + 24 + 400) + 56
total = C['total']
abody = f'''<div style="width: 1360px; height: {AH}px; {WRAP}">
<div style="display: flex; flex-direction: column; gap: 14px; height: 126px"><h1 style="{H1}">Le monde réel : situations, personnages, objets</h1><p style="{LEAD}">{total} stickers dessinés : {len(C["scenes"])} situations de la vie, jouées par huit animaux avec de vrais objets, et {len(C["objects"])} objets rendus chacun de six manières. Chaque sticker porte une humeur et des mots-clés, pour sortir au bon moment dans la conversation.</p></div>
<div style="display: flex; flex-direction: column; gap: 8px">{sec("Situations", f"{len(C['scenes'])} stickers légendés")}{grid}</div>
<div style="display: flex; flex-direction: column; gap: 8px">{sec("Personnages", f"{len(A['species'])} animaux, {len(A['moods'])} humeurs, {A['count']} stickers")}{animals}</div>
<div style="display: flex; flex-direction: column; gap: 8px">{sec("Un même dessin, six manières", "le style se choisit, le dessin ne change pas")}{mhead}<div style="display: flex; flex-direction: column">{mrows}</div></div>
</div>'''
open(OUT + 'ReelScenes.dc.html', 'w').write(doc('Le monde réel : situations, personnages, objets', FONTS + '\n<style>\n' + BASE + sheet_css(['scenes1', 'scenes2', 'animaux', 'manieres']) + CSS + '</style>', abody, PLAIN, 1360, AH))
H['ReelScenes.dc.html'] = AH
print(H)

# ------------------------------------------------------------------ index
cv = json.load(open(OUT + 'canvas.json'))
rest = [p for p in cv['pages'] if p['id'] not in ('reel', 'v3')]
cv['pages'] = [{'id': 'reel', 'name': 'V3 · monde réel'}, {'id': 'v3', 'name': 'V3 · Instants nets'}] + rest
cv['launch'] = {'view': 'canvas', 'page': 'reel'}
new = [('ReelScenes.dc.html', 0, f'Situations et personnages : {len(C["scenes"]) + A["count"]} stickers'), ('ReelObjets1.dc.html', 1440, 'Objets : ciel, transports, école et travail'), ('ReelObjets2.dc.html', 2880, 'Objets : drapeaux, téléphone, robot, rue')]
for f, x, t in new: cv['boards'][f] = {'x': x, 'y': 0, 'w': 1360, 'h': H[f], 'title': t, 'page': 'reel'}
cv['order'] = [k for k in cv['order'] if k not in [n[0] for n in new]] + [n[0] for n in new]
json.dump(cv, open(OUT + 'canvas.json', 'w'), ensure_ascii=False)
print(json.dumps(cv['pages'], ensure_ascii=False), cv['launch'])
