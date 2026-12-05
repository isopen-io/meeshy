import json, os, random
HERE = os.path.dirname(os.path.abspath(__file__))
random.seed(7)
INK="#1E1B4B"; MUTED="#565A85"; ACC="#4F46E5"; GROUND="#F1F2FB"; PLATE="#FFFFFF"; LINE="#D9DCF3"; RED="#C2362F"
def svg(p, s=20, c=MUTED, w=1.8):
    return f'<svg aria-hidden="true" width="{s}" height="{s}" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round">{p}</svg>'
I={
 "plus":'<path d="M12 5v14M5 12h14"/>',
 "mic":'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
 "send":'<path d="M12 19V5M6 11l6-6 6 6"/>',
 "kbd":'<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8"/>',
 "flame":'<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
 "blur":'<circle cx="12" cy="12" r="3"/><path d="M12 4v1M12 19v1M4 12h1M19 12h1M6.5 6.5l.7.7M16.8 16.8l.7.7M6.5 17.5l.7-.7M16.8 7.2l.7-.7"/>',
 "once":'<circle cx="12" cy="12" r="8"/><path d="M11 9l1.5-1v8"/>',
 "wand":'<path d="M5 19L16 8M14 6l4 4M18 3v3M16.5 4.5h3M7 4v2M6 5h2"/>',
 "down":'<path d="M6 9l6 6 6-6"/>',
 "x":'<path d="M6 6l12 12M18 6L6 18"/>',
 "stop":'<rect x="7" y="7" width="10" height="10" rx="2"/>',
 "lock":'<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8a3 3 0 0 1 6 0v3"/>',
 "left":'<path d="M15 6l-6 6 6 6"/>',
 "doc":'<path d="M7 3h7l4 4v14H7zM14 3v4h4"/>',
 "check":'<path d="M5 12l5 5 9-10"/>',
 "cam":'<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
 "back":'<path d="M15 5l-7 7 7 7"/>',
}
def rbtn(icon, label, bg=PLATE, c=MUTED, size=44, border=LINE):
    return f'<button aria-label="{label}" style="width: {size}px; height: {size}px; flex: none; border-radius: 50%; border: 1px solid {border}; background: {bg}; display: flex; align-items: center; justify-content: center; padding: 0">{svg(I[icon],20,c)}</button>'
def tool(icon,label,armed=False):
    c = ACC if armed else MUTED; bg = "#E7E8FD" if armed else "transparent"
    return f'<button aria-label="{label}" style="width: 44px; height: 36px; border: 0; border-radius: 18px; background: {bg}; display: flex; align-items: center; justify-content: center; padding: 0">{svg(I[icon],19,c)}</button>'
def header(name="Awa Diallo"):
    return f'''<div style="display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid {LINE}; background: {PLATE}">
{svg(I["back"],22,INK)}
<div style="width: 36px; height: 36px; border-radius: 50%; background: #C7CBF7; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; color: {INK}">AD</div>
<div style="display: flex; flex-direction: column"><span style="font-weight: 600; font-size: 16px; color: {INK}">{name}</span><span style="font-size: 12px; color: {MUTED}">en ligne</span></div>
</div>'''
def bubble(t, me=False):
    al = "flex-end" if me else "flex-start"; bg = ACC if me else PLATE; c = "#FFFFFF" if me else INK
    return f'<div style="align-self: {al}; max-width: 260px; padding: 10px 14px; border-radius: 18px; background: {bg}; color: {c}; font-size: 15px; line-height: 1.35">{t}</div>'
def chat(msgs):
    return f'<div style="flex: 1 1 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 8px; padding: 16px">{"".join(bubble(t,m) for t,m in msgs)}</div>'
MSGS=[("Tu arrives vers quelle heure samedi ?",False),("Vers 15 h, je prends le train de 13 h 40.",True),("Parfait. Tu peux apporter les photos du week-end ?",False),("Oui, je te les envoie tout de suite.",True)]
def field(content, lang=True, mic=True, focus=False):
    b = ACC if focus else LINE
    m = f'<span style="display: flex; width: 36px; justify-content: center">{svg(I["mic"],20,MUTED)}</span>' if mic else '<span style="width: 14px"></span>'
    l = f'<span style="font-size: 12px; font-weight: 700; color: {MUTED}; border: 1px solid {LINE}; border-radius: 10px; padding: 3px 7px; margin-right: 8px">FR</span>' if lang else ''
    return f'<div style="flex: 1 1 0; min-width: 0; min-height: 44px; display: flex; align-items: center; border: 1.5px solid {b}; border-radius: 22px; background: {GROUND}">{m}<span style="flex: 1 1 0; min-width: 0; font-size: 15px; padding: 10px 6px 10px 0">{content}</span>{l}</div>'
def plate(inner, pad="8px"):
    return f'<div style="margin: 0 8px 10px; padding: {pad}; border-radius: 28px; background: {PLATE}; border: 1px solid {LINE}; box-shadow: 0 6px 20px rgba(30,27,75,0.10); display: flex; flex-direction: column; gap: 8px">{inner}</div>'
def row(inner, gap=8, extra=""):
    return f'<div style="display: flex; align-items: center; gap: {gap}px; {extra}">{inner}</div>'
def label(n, t):
    return f'<span style="font-size: 11px; font-weight: 700; letter-spacing: 0.06em; color: {ACC}">{n}</span>'
def page(title, body, extra_tail=""):
    return f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{{margin:0;font-family:-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif}}
button{{font:inherit;cursor:pointer}}
</style>
</helmet>
<div style="width: 390px; height: 844px; box-sizing: border-box; display: flex; flex-direction: column; background: {GROUND}; overflow: hidden">
<h1 style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); margin: 0">{title}</h1>
{header()}
{body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":390,"height":844}}}}'>
class Component extends DCLogic {{
renderVals() {{ return {{}}; }}
}}
</script>
</body>
</html>
'''
emoji = f'<div aria-label="Emojis rapides" style="display: flex; gap: 2px; font-size: 22px; padding: 0 2px"><span>😀</span><span>😂</span><span>❤️</span></div>'
sendb = rbtn("send","Envoyer",bg=ACC,c="#FFFFFF",border=ACC)
ph = f'<span style="color: {MUTED}">Message…</span>'
# 1 Repos
rest_tools = row(tool("flame","Éphémère")+tool("blur","Flou")+tool("once","Vue unique")+tool("wand","Effets")+'<span style="flex: 1 1 0"></span>'+tool("cam","Caméra — appui long : photothèque")+tool("down","Replier"),4)
b1 = chat(MSGS+[("Super, merci !",False)]) + plate(rest_tools+row(rbtn("plus","Ajouter")+field(ph)+emoji))
# 2 Écriture
kb = f'<div style="height: 291px; background: #D5D8E6; display: flex; align-items: center; justify-content: center; color: {MUTED}; font-size: 13px">Clavier système</div>'
chip = f'<div style="align-self: flex-start; display: flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 14px; background: #E7E8FD; color: {ACC}; font-size: 12px; font-weight: 600">{svg(I["once"],15,ACC)}Vue unique armée</div>'
tools = row(tool("flame","Éphémère")+tool("blur","Flou")+tool("once","Vue unique",True)+tool("wand","Effets")+'<span style="flex: 1 1 0"></span>'+f'<span style="font-size: 12px; font-weight: 600; color: {MUTED}; font-variant-numeric: tabular-nums">412/500</span>'+tool("cam","Caméra — appui long : photothèque")+tool("down","Replier"),4)
b2 = chat(MSGS[2:]) + plate(tools+chip+row(rbtn("plus","Ajouter")+field(f'<span style="color: {INK}">Voici celles de dimanche</span>',mic=False,focus=True)+sendb)) .replace("margin: 0 8px 10px","margin: 0 8px 8px") + kb
# 3 Tiroir
tints=["#B9C0F5","#F3C6A5","#A9D8C6","#E3B5DB","#C9D4A3","#A8CDEB","#F0D58C","#D2B9F0","#F2B3B3","#B5DCD9","#D9C7A8","#BFC6E8"]
def thumb(i, sel=None):
    badge = f'<span style="position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; border-radius: 50%; background: {ACC}; color: #FFFFFF; font-size: 12px; font-weight: 700; display: flex; align-items: center; justify-content: center">{sel}</span>' if sel else f'<span style="position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; border-radius: 50%; border: 1.5px solid #FFFFFF"></span>'
    ring = f"outline: 3px solid {ACC}; outline-offset: -3px;" if sel else ""
    return f'<button aria-label="Photo {i+1}" style="position: relative; aspect-ratio: 1; border: 0; padding: 0; border-radius: 10px; background: {tints[i%12]}; {ring}">{badge}</button>'
grid = f'<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; padding: 0 8px">{"".join(thumb(i, {1:1,4:2}.get(i)) for i in range(12))}</div>'
tabs = ["Récents","Stickers","Emoji","Plus"]
tabrow = f'<div style="display: flex; gap: 4px; padding: 0 8px">' + "".join(f'<button style="height: 44px; padding: 0 12px; border: 0; border-radius: 22px; font-size: 14px; font-weight: 600; background: {"#E7E8FD" if i==0 else "transparent"}; color: {ACC if i==0 else MUTED}">{t}</button>' for i,t in enumerate(tabs)) + '</div>'
handle = f'<div style="display: flex; justify-content: center; padding: 8px 0 2px"><span style="width: 36px; height: 4px; border-radius: 2px; background: #B7BBDD"></span></div>'
panel = f'<div style="height: 330px; background: {PLATE}; border-top: 1px solid {LINE}; display: flex; flex-direction: column; gap: 6px">{handle}{tabrow}{grid}</div>'
def att(i):
    return f'<div style="position: relative; width: 56px; height: 56px; border-radius: 12px; background: {tints[i]}"><span style="position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border-radius: 50%; background: {INK}; display: flex; align-items: center; justify-content: center">{svg(I["x"],11,"#FFFFFF",2.4)}</span></div>'
zone = row(att(1)+att(4)+f'<div style="height: 56px; padding: 0 12px; border-radius: 12px; background: {GROUND}; border: 1px solid {LINE}; display: flex; align-items: center; gap: 8px; font-size: 13px; color: {INK}">{svg(I["doc"],18,ACC)}Billets.pdf</div>',10,"padding: 6px 4px 0")
plusbadge = f'<div style="position: relative">{rbtn("kbd","Afficher le clavier",bg="#E7E8FD",c=ACC,border="#C7CBF7")}<span style="position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; border-radius: 9px; background: {ACC}; color: #FFFFFF; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center">3</span></div>'
b3 = chat(MSGS[3:]) + plate(zone+row(plusbadge+field(f'<span style="color: {INK}">Voici celles de dimanche</span>',mic=False)+sendb)).replace("margin: 0 8px 10px","margin: 0 8px 8px") + panel
# 4 Enregistrement
bars="".join(f'<span style="flex: 1 1 0; height: {int(8+random.random()**1.6*84*(0.35+0.65*min(1,i/30)))}px; border-radius: 2px; background: {ACC if i<46 else "#C7CBF7"}"></span>' for i in range(56))
wave=f'<div aria-hidden="true" style="height: 96px; display: flex; align-items: center; gap: 3px; padding: 0 4px">{bars}</div>'
top = row(f'<span style="width: 10px; height: 10px; border-radius: 50%; background: {RED}"></span><span style="font-size: 28px; font-weight: 700; color: {INK}; font-variant-numeric: tabular-nums">0:12</span><span style="flex: 1 1 0"></span><span style="display: flex; align-items: center; gap: 4px; font-size: 12px; color: {MUTED}">{svg(I["lock"],15,MUTED)}Verrouillé</span>',8,"padding: 4px 8px 0")
ctl = row(f'<button style="height: 44px; padding: 0 14px; border-radius: 22px; border: 1px solid #F0C4C1; background: #FDF0EF; color: {RED}; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px">{svg(I["x"],16,RED,2.2)}Annuler</button><span style="flex: 1 1 0"></span><button style="height: 44px; padding: 0 14px; border-radius: 22px; border: 1px solid {LINE}; background: {PLATE}; color: {INK}; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px">{svg(I["stop"],16,INK,2)}Garder</button>'+sendb,8)
hint = f'<div style="display: flex; justify-content: center; align-items: center; gap: 4px; font-size: 12px; color: {MUTED}">{svg(I["left"],13,MUTED,2)}En maintenant : glisser à gauche annule, vers le haut verrouille</div>'
b4 = chat(MSGS+[("Super, merci !",False)]) + plate(top+wave+ctl+hint, "10px")
boards=[("Main","Repos",b1),("Ecriture","Écriture",b2),("Tiroir","Tiroir d'ajout",b3),("Enregistrement","Enregistrement",b4)]
for f,t,b in boards:
    open(os.path.join(HERE, "src", f"{f}.dc.html"),"w").write(page("Barre de saisie — "+t,b))
notes_txt=[
 "1 · REPOS — la rangée d'outils reste affichée (décision du 2026-12-05).\nElle ne porte que ce qui qualifie l'envoi, plus la caméra en haut à droite (appui long : photothèque) et le repli.\n(+) ouvre le tiroir. Le micro reste dans le champ, la langue y entre à droite.",
 "2 · ÉCRITURE — ce qui qualifie l'envoi.\nÉphémère, flou, vue unique, effets, compteur, repli. Une protection armée reste affichée en puce.\nLa caméra reste en haut à droite ; un appui long dessus ouvre la photothèque. La porte photothèque et le sticker rejoignent le tiroir.",
 "3 · TIROIR — (+) se déforme en panneau, à la place du clavier.\nOnglets balayables : Récents, Stickers, Emoji, Plus (la caméra garde sa porte sur la barre). Chaque choix rejoint la zone d'attachement au-dessus du champ, le tiroir reste ouvert, (+) porte le compte.\nPoignée : vers le haut il grandit, vers le bas il se ferme, en suivant le doigt.",
 "4 · ENREGISTREMENT — toute la plaque.\nOnde pleine largeur, grand minuteur. Toucher le micro = mode verrouillé avec Annuler, Garder (vers les pièces jointes), Envoyer.\nMaintenir = enregistrer, relâcher = envoyer.",
]
canvas={"v":3,"createdOnFiles":{"v":1,"at":"2026-12-05T12:00:00Z"},"title":"Barre de saisie — vue cible (repos, écriture, tiroir, enregistrement)","launch":{"view":"canvas"},"pages":[],"boards":{},"order":[],"notes":{"titre":{"x":0,"y":-300,"text":"Barre de saisie — vue cible","kind":"title1","maxW":1800}},"designSystems":[]}
for i,(f,t,_) in enumerate(boards):
    p=f"{f}.dc.html"; canvas["boards"][p]={"x":i*470,"y":0,"w":390,"h":844,"title":f"{i+1} · {t}"}; canvas["order"].append(p)
    canvas["notes"][f"n{i+1}"]={"x":i*470,"y":964,"w":390,"text":notes_txt[i],"fill":"blue","size":"s"}
json.dump(canvas,open(os.path.join(HERE, "canvas.json"),"w"),ensure_ascii=False, indent=1)
