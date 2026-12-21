import json, os, random
HERE = os.path.dirname(os.path.abspath(__file__))
random.seed(7)
INK="#1E1B4B"; MUTED="#565A85"; ACC="#4F46E5"; GROUND="#F1F2FB"; PLATE="#FFFFFF"; LINE="#D9DCF3"; RED="#C2362F"
ARMED={"flame":("#C2410C","#FFEDD5"),"blur":("#0F766E","#CCFBF1"),"once":(ACC,"#E7E8FD")}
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
 "at":'<circle cx="12" cy="12" r="3.6"/><path d="M15.6 12v1.6a2.4 2.4 0 0 0 4.8 0V12a8.4 8.4 0 1 0-3.3 6.7"/>',
 "search":'<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
}
def rbtn(icon, label, bg=PLATE, c=MUTED, size=44, border=LINE):
    return f'<button aria-label="{label}" style="width: {size}px; height: {size}px; flex: none; border-radius: 50%; border: 1px solid {border}; background: {bg}; display: flex; align-items: center; justify-content: center; padding: 0">{svg(I[icon],20,c)}</button>'
def tool(icon,label,armed=False):
    c, bg = ARMED.get(icon,(ACC,"#E7E8FD")) if armed else (MUTED,"transparent")
    return f'<button aria-label="{label}" style="width: 44px; height: 36px; border: 0; border-radius: 18px; background: {bg}; display: flex; align-items: center; justify-content: center; padding: 0">{svg(I[icon],19,c)}</button>'
def header(name="Awa Diallo", sub="en ligne", ini="AD"):
    return f'''<div style="display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid {LINE}; background: {PLATE}">
{svg(I["back"],22,INK)}
<div style="width: 36px; height: 36px; border-radius: 50%; background: #C7CBF7; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; color: {INK}">{ini}</div>
<div style="display: flex; flex-direction: column"><span style="font-weight: 600; font-size: 16px; color: {INK}">{name}</span><span style="font-size: 12px; color: {MUTED}">{sub}</span></div>
</div>'''
def bubble(t, me=False, who=None):
    al = "flex-end" if me else "flex-start"; bg = ACC if me else PLATE; c = "#FFFFFF" if me else INK
    w = f'<span style="display: block; font-size: 12px; font-weight: 600; color: {ACC}; margin-bottom: 2px">{who}</span>' if who else ""
    return f'<div style="align-self: {al}; max-width: 260px; padding: 10px 14px; border-radius: 18px; background: {bg}; color: {c}; font-size: 15px; line-height: 1.35">{w}{t}</div>'
def chat(msgs):
    return f'<div style="flex: 1 1 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: 8px; padding: 16px">{"".join(bubble(*m) for m in msgs)}</div>'
MSGS=[("Tu arrives vers quelle heure samedi ?",False),("Vers 15 h, je prends le train de 13 h 40.",True),("Parfait. Tu peux apporter les photos du week-end ?",False),("Oui, je te les envoie tout de suite.",True)]
KB = f'<div style="height: 291px; flex: none; background: #D5D8E6; display: flex; align-items: center; justify-content: center; color: {MUTED}; font-size: 13px">Clavier système</div>'
def pill(t, glass=False):
    if glass:
        return f'<span style="font-size: 12px; font-weight: 700; color: {INK}; border: 1px solid rgba(255,255,255,0.9); border-radius: 12px; padding: 4px 8px; background: rgba(255,255,255,0.62); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); box-shadow: 0 2px 8px rgba(30,27,75,0.18)">{t}</span>'
    return f'<span style="font-size: 12px; font-weight: 700; color: {MUTED}; border: 1px solid {LINE}; border-radius: 10px; padding: 3px 7px">{t}</span>'
def at_btn(glass=False, on=False):
    c = ACC if on else (INK if glass else MUTED)
    if glass:
        return f'<span aria-label="Mentionner" style="width: 26px; height: 26px; border-radius: 13px; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.62); border: 1px solid rgba(255,255,255,0.9); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); box-shadow: 0 2px 8px rgba(30,27,75,0.18)">{svg(I["at"],16,c,2)}</span>'
    bg = "#E7E8FD" if on else "transparent"
    return f'<span aria-label="Mentionner" style="width: 26px; height: 26px; border-radius: 13px; display: flex; align-items: center; justify-content: center; background: {bg}">{svg(I["at"],17,c,2)}</span>'
def field(content, mic=True, focus=False, at_on=False, border=None):
    b = border or (ACC if focus else LINE)
    m = f'<span style="display: flex; width: 36px; flex: none; justify-content: center">{svg(I["mic"],20,MUTED)}</span>' if mic else '<span style="width: 14px; flex: none"></span>'
    tail = f'<span style="display: flex; align-items: center; gap: 4px; margin-right: 8px; flex: none">{at_btn(on=at_on)}{pill("FR")}</span>'
    return f'<div style="flex: 1 1 0; min-width: 0; min-height: 44px; display: flex; align-items: center; border: 1.5px solid {b}; border-radius: 22px; background: {GROUND}">{m}<span style="flex: 1 1 0; min-width: 0; font-size: 15px; padding: 10px 6px 10px 0; white-space: nowrap; overflow: hidden; text-overflow: clip">{content}</span>{tail}</div>'
def longfield(text, border=ACC):
    return f'<div style="position: relative; flex: 1 1 0; min-width: 0; border: 1.5px solid {border}; border-radius: 20px; background: {GROUND}; padding: 9px 12px 9px 14px"><div style="font-size: 15px; line-height: 1.35; color: {INK}; height: 101px; overflow: hidden">{text}</div><div style="position: absolute; right: 8px; bottom: 9px; display: flex; align-items: center; gap: 4px">{at_btn(glass=True)}{pill("FR",glass=True)}</div></div>'
def plate(inner, pad="8px", mb=10):
    return f'<div style="margin: 0 8px {mb}px; padding: {pad}; border-radius: 28px; background: {PLATE}; border: 1px solid {LINE}; box-shadow: 0 6px 20px rgba(30,27,75,0.10); display: flex; flex-direction: column; gap: 8px; flex: none">{inner}</div>'
def row(inner, gap=8, extra=""):
    return f'<div style="display: flex; align-items: center; gap: {gap}px; {extra}">{inner}</div>'
def page(title, body, hdr=None):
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
{hdr or header()}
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
def sticker(e, label, hi=False):
    ring = f"box-shadow: 0 0 0 2px {ACC};" if hi else "box-shadow: 0 1px 4px rgba(30,27,75,0.18);"
    return f'<button aria-label="Sticker suggéré : {label}" style="width: 40px; height: 40px; flex: none; border: 0; border-radius: 12px; background: #FFF7E6; {ring} display: flex; align-items: center; justify-content: center; padding: 0; font-size: 26px; line-height: 1">{e}</button>'
sendb = rbtn("send","Envoyer",bg=ACC,c="#FFFFFF",border=ACC)
send_off = '<button aria-label="Envoyer (désactivé : limite dépassée)" aria-disabled="true" style="width: 44px; height: 44px; flex: none; border-radius: 50%; border: 1px solid #DADCEB; background: #ECEDF5; display: flex; align-items: center; justify-content: center; padding: 0">'+svg(I["send"],20,"#A9ACC6")+'</button>'
ph = f'<span style="color: {MUTED}">Message…</span>'
def tools(armed=(), counter=""):
    return row(tool("flame","Éphémère","flame" in armed)+tool("blur","Flou","blur" in armed)+tool("once","Vue unique","once" in armed)+tool("wand","Effets")+'<span style="flex: 1 1 0"></span>'+counter+tool("cam","Caméra — appui long : photothèque")+tool("down","Replier"),4)
def counter(n):
    neg = n < 0
    t = f"−{-n}" if neg else str(n)
    c = RED if neg else MUTED
    bg = "#FDF0EF" if neg else "transparent"
    lab = f"{-n} caractères de trop" if neg else f"{n} caractères restants"
    return f'<span aria-label="{lab}" style="font-size: 13px; font-weight: 700; color: {c}; background: {bg}; border-radius: 10px; padding: 2px 8px; font-variant-numeric: tabular-nums">{t}</span>'
def band(inner, label, h=40):
    return f'<div aria-label="{label}" style="height: {h}px; display: flex; align-items: center; gap: 4px; overflow: hidden; margin: 0 -8px; padding: 0 8px; mask-image: linear-gradient(90deg, #000 88%, transparent); -webkit-mask-image: linear-gradient(90deg, #000 88%, transparent)">{inner}</div>'
def emoji_band(es):
    return band("".join(f'<button style="width: 38px; height: 38px; flex: none; border: 0; border-radius: 19px; background: {GROUND}; font-size: 21px; padding: 0; display: flex; align-items: center; justify-content: center">{e}</button>' for e in es), "Emojis tirés du message")
def detail_band(icon, text, sub):
    c, bg = ARMED[icon]
    return f'<div style="height: 40px; display: flex; align-items: center; gap: 8px"><div style="display: flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 16px; background: {bg}; color: {c}; font-size: 13px; font-weight: 600">{svg(I[icon],16,c,2)}{text}</div><span style="font-size: 11px; color: {MUTED}">{sub}</span></div>'
def tag(t):
    return f'<div style="position: absolute; top: 76px; right: 12px; padding: 4px 10px; border-radius: 10px; background: {INK}; color: #FFFFFF; font-size: 11px; font-weight: 600; letter-spacing: 0.02em">{t}</div>'
TYPED = lambda t: f'<span style="color: {INK}">{t}</span><span style="display: inline-block; width: 2px; height: 18px; background: {ACC}; vertical-align: -3px; margin-left: 1px"></span>'

# 1 Repos
b1 = chat(MSGS+[("Super, merci !",False)]) + plate(tools()+row(rbtn("plus","Ajouter")+field(ph)+sticker("🙏","merci, le plus récent")))
# 2 Écriture : emojis du texte dans la bande
b2 = chat(MSGS[1:]) + plate(emoji_band(["🏖️","📸","😂","☀️","🌊","🥳","❤️","🍉","🙌","😎","🌴"])+tools(armed=("once",))+row(rbtn("plus","Ajouter")+field(TYPED("Trop ri à la plage"),mic=False,focus=True)+sticker("😂","fou rire")+sendb), mb=8) + KB
# 3 Mentions
people=[("Maman","MD","#F59E0B","👑","#34D399"),("Marc Lefèvre","ML","#4F46E5","","#FBBF24"),("Mariam Koné","MK","#EC4899","🌸",""),("Mathis","MA","#10B981","","#34D399"),("Margaux (voisine)","MG","#94A3B8","","")]
def mchip(n, ini, ring, deco, dot, first=False):
    d = f'<span style="position: absolute; top: -5px; left: -5px; font-size: 12px; line-height: 1">{deco}</span>' if deco else ""
    p = f'<span style="position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border-radius: 50%; background: {dot}; border: 2px solid #FFFFFF"></span>' if dot else ""
    bg = "#E7E8FD" if first else "#F1F1FD"
    return f'<button style="flex: none; height: 44px; display: flex; align-items: center; gap: 8px; padding: 0 14px 0 5px; border: 1px solid rgba(255,255,255,0.9); border-radius: 22px; background: {bg}; box-shadow: 0 2px 8px rgba(30,27,75,0.10)"><span style="position: relative; width: 34px; height: 34px; flex: none; border-radius: 50%; background: #C7CBF7; box-shadow: 0 0 0 2px #FFFFFF, 0 0 0 3.5px {ring}; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; color: {INK}">{ini}{d}{p}</span><span style="font-size: 13px; font-weight: 600; color: {INK}; white-space: nowrap">{n}</span></button>'
GROUP = header("Famille Diallo","6 membres","FD")
GMSGS=[("On fait quoi pour l'anniversaire de papa ?",False,"Mariam Koné"),("Je réserve le restaurant de samedi.",False,"Marc Lefèvre"),("Super idée, je m'occupe du gâteau.",True)]
def msep(t):
    return f'<span style="flex: none; font-size: 10px; font-weight: 700; letter-spacing: 0.05em; color: {MUTED}; padding: 0 4px">{t}</span>'
mrow = msep("MEMBRES")+"".join(mchip(*p, first=(i==0)) for i,p in enumerate(people[:3]))+msep("CONTACTS")+"".join(mchip(*p) for p in people[3:])
b3 = chat(GMSGS) + plate(band(mrow,"Personnes à mentionner : membres de la conversation d'abord",h=48)+tools()+row(rbtn("plus","Ajouter")+field(TYPED("Merci @Ma"),mic=False,focus=True,at_on=True)+sticker("🙏","merci")+sendb), mb=8) + KB
# 3 bis Mention insérée
def mtoken(t):
    return f'<span style="color: {ACC}; font-weight: 600; background: #E7E8FD; border-radius: 6px; padding: 1px 4px">{t}</span>'
b3b = chat(GMSGS) + plate(emoji_band(["🙏","❤️","👑","🎂","🥳","😘","🤗","👏","✨","🎉","🌸"])+tools()+row(rbtn("plus","Ajouter")+field(f'<span style="color: {INK}">Merci </span>'+mtoken("@Maman")+TYPED(" "),mic=False,focus=True)+sticker("🙏","merci")+sendb), mb=8) + KB
# 4 Texte long
LONG = "Je récapitule pour samedi : on se retrouve à 15 h devant la gare, Awa apporte les photos du week-end, Marc réserve la table pour huit et moi je passe chercher le gâteau chez la pâtissière de la rue Monge. Si quelqu'un a un empêchement, prévenez-moi avant vendredi midi, que je puisse ajuster la réservation."
b4 = chat(MSGS[2:]) + plate(tools()+row(rbtn("plus","Ajouter")+longfield(LONG)+sticker("🎂","anniversaire")+sendb,8,"align-items: flex-end"), mb=8) + KB
# 5 Protection — détail affiché quelques secondes
b5 = chat(MSGS[1:]) + plate(detail_band("flame","Éphémère armé · 1 h après lecture","s'efface dans 3 s")+tools(armed=("flame",))+row(rbtn("plus","Ajouter")+field(ph,focus=True)+sticker("🙏","merci, le plus récent")), mb=8) + KB
# 6 Protection — après disparition
b6 = chat(MSGS[1:]) + plate(tools(armed=("flame",))+row(rbtn("plus","Ajouter")+field(TYPED("Code : 4817"),mic=False,focus=True)+sticker("🔑","clé")+sendb), mb=8) + KB
# 7 Compteur visible à 50 caractères de la limite
TXT7 = "… et pour finir, merci à tous d'avoir été là cette année : sans vous, rien de tout ça n'aurait été possible. On remet ça l'an prochain, c'est promis, et cette fois c'est moi qui apporte le gâteau !"
b7 = chat(MSGS[2:]) + plate(tools(counter=counter(47))+row(rbtn("plus","Ajouter")+longfield(TXT7)+sticker("🥳","fête")+sendb,8,"align-items: flex-end"), mb=8) + KB
# 8 Compteur dépassé, envoi désactivé
TXT8 = TXT7.replace("le gâteau !","le gâteau, et peut-être même le champagne !")
b8 = chat(MSGS[2:]) + plate(tools(counter=counter(-12))+row(rbtn("plus","Ajouter")+longfield(TXT8)+sticker("🥳","fête")+send_off,8,"align-items: flex-end"), mb=8) + KB
# 9 Sticker suggéré
b9 = chat([("C'est l'anniversaire d'Awa aujourd'hui 🎉",False,None)]) + plate(tools()+emoji_band(["🎂","🎉","🥳","🎁","🎈","❤️","🍰","🕯️","🥂","✨","🎊"])+row(rbtn("plus","Ajouter")+field(TYPED("Bon anniv Awa !"),mic=False,focus=True)+sticker("🎂","anniversaire",hi=True)+sendb), mb=8) + KB
# 10 Panneau d'ajout (Galerie)
tints=["#B9C0F5","#F3C6A5","#A9D8C6","#E3B5DB","#C9D4A3","#A8CDEB","#F0D58C","#D2B9F0","#F2B3B3","#B5DCD9","#D9C7A8","#BFC6E8","#E8C3A0","#A9C7E8","#CDE3B0","#E6B8C8"]
def thumb(i, sel=None, vid=None):
    badge = f'<span style="position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; border-radius: 50%; background: {ACC}; color: #FFFFFF; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; border: 2px solid #FFFFFF">{sel}</span>' if sel else f'<span style="position: absolute; top: 5px; right: 5px; width: 18px; height: 18px; border-radius: 50%; border: 1.5px solid #FFFFFF"></span>'
    v = f'<span style="position: absolute; left: 5px; bottom: 5px; font-size: 9px; font-weight: 600; padding: 2px 5px; border-radius: 5px; background: rgba(0,0,0,0.6); color: #FFFFFF">{vid}</span>' if vid else ""
    ring = f"outline: 3px solid {ACC}; outline-offset: -3px;" if sel else ""
    return f'<button aria-label="Photo {i+1}" style="position: relative; aspect-ratio: 1; border: 0; padding: 0; border-radius: 8px; background: {tints[i%16]}; {ring}">{badge}{v}</button>'
def chips(items, on=0):
    return '<div style="display: flex; gap: 6px; padding: 0 10px; overflow: hidden; flex: none">' + "".join(f'<span style="flex: none; font-size: 12px; padding: 6px 11px; border-radius: 999px; white-space: nowrap; background: {"#E7E8FD" if i==on else GROUND}; color: {ACC if i==on else MUTED}; font-weight: {700 if i==on else 500}">{t}</span>' for i,t in enumerate(items)) + '</div>'
TABS=["Récents","Galerie","Fichiers","Stickers","Sondage","Position","Contact","Emoji","Meeshy"]
def tabbar(on):
    return f'<div style="display: flex; gap: 2px; padding: 6px 10px 8px; overflow: hidden; border-top: 1px solid {LINE}; flex: none; mask-image: linear-gradient(90deg, #000 85%, transparent); -webkit-mask-image: linear-gradient(90deg, #000 85%, transparent)">' + "".join(f'<span style="flex: none; font-size: 12px; font-weight: 600; padding: 8px 12px; border-radius: 999px; white-space: nowrap; background: {ACC if t==on else "transparent"}; color: {"#FFFFFF" if t==on else MUTED}">{t}</span>' for t in TABS) + '</div>'
def scrubber(bubble_t, top=60):
    return f'<div aria-hidden="true" style="position: absolute; right: 3px; top: 8px; bottom: 8px; width: 4px; border-radius: 2px; background: #E3E5F3"></div><div style="position: absolute; right: 0; top: {top}px; width: 10px; height: 34px; border-radius: 5px; background: {INK}"></div><div style="position: absolute; right: 18px; top: {top+2}px; padding: 6px 10px; border-radius: 10px; background: {INK}; color: #FFFFFF; font-size: 12px; font-weight: 700; box-shadow: 0 4px 12px rgba(30,27,75,0.25)">{bubble_t}</div>'
handle = f'<div style="display: flex; justify-content: center; padding: 7px 0 1px; flex: none"><span style="width: 36px; height: 4px; border-radius: 2px; background: #B7BBDD"></span></div>'
def panel(filters, on_filter, body, tab, bubble_t, top=60):
    return f'<div style="height: 340px; flex: none; background: {PLATE}; border-top: 1px solid {LINE}; display: flex; flex-direction: column; gap: 6px">{handle}{chips(filters,on_filter)}<div style="position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; padding: 0 18px 0 10px">{body}{scrubber(bubble_t, top)}</div>{tabbar(tab)}</div>'
grid = f'<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px">{"".join(thumb(i, {1:1,4:2}.get(i), {6:"0:24",9:"1:02"}.get(i)) for i in range(16))}</div>'
def att(i):
    return f'<div style="position: relative; width: 56px; height: 56px; flex: none; border-radius: 12px; background: {tints[i]}"><span style="position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border-radius: 50%; background: {INK}; display: flex; align-items: center; justify-content: center">{svg(I["x"],11,"#FFFFFF",2.4)}</span></div>'
zone = row(att(1)+att(4)+f'<div style="height: 56px; padding: 0 12px; border-radius: 12px; background: {GROUND}; border: 1px solid {LINE}; display: flex; align-items: center; gap: 8px; font-size: 13px; color: {INK}">{svg(I["doc"],18,ACC)}Billets.pdf</div>',10,"padding: 6px 4px 0")
def plusbadge(n):
    return f'<div style="position: relative; flex: none">{rbtn("kbd","Afficher le clavier",bg="#E7E8FD",c=ACC,border="#C7CBF7")}<span style="position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; border-radius: 9px; background: {ACC}; color: #FFFFFF; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center">{n}</span></div>'
b10 = chat(MSGS[3:]) + plate(zone+row(plusbadge(3)+field(TYPED("Celles de dimanche"),mic=False)+sendb), mb=6) + panel(["Récents","Favoris","Vidéos","Images","Week-end à Dakar","Famille"],0,grid,"Galerie","Novembre 2026")
# 11 Panneau sur l'onglet Stickers (ouvert par le sticker suggéré)
STK=["🎂","🥳","🎉","🎁","🎈","🍰","🥂","🎊","😂","🙏","❤️","😍","🤗","👏","🔥","😎"]
sgrid = f'<div style="font-size: 11px; font-weight: 700; color: {MUTED}; letter-spacing: 0.05em; margin: 2px 0 6px">SUGGÉRÉS POUR « ANNIVERSAIRE »</div><div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px">' + "".join(f'<button style="aspect-ratio: 1; border: 0; border-radius: 14px; background: {"#FFF7E6" if i<8 else GROUND}; font-size: 38px; padding: 0; display: flex; align-items: center; justify-content: center; {"box-shadow: 0 0 0 2px "+ACC+";" if i==0 else ""}">{e}</button>' for i,e in enumerate(STK)) + '</div>'
b11 = chat([("C'est l'anniversaire d'Awa aujourd'hui 🎉",False,None)]) + plate(row(rbtn("kbd","Afficher le clavier",bg="#E7E8FD",c=ACC,border="#C7CBF7")+field(TYPED("Bon anniv Awa !"),mic=False)+sendb), mb=6) + panel(["Suggérés","Récents","Favoris","Fête","Amour","Rire","Meeshy"],0,sgrid,"Stickers","Fête",top=40)
# 12 Enregistrement
bars="".join(f'<span style="flex: 1 1 0; height: {int(8+random.random()**1.6*84*(0.35+0.65*min(1,i/30)))}px; border-radius: 2px; background: {ACC if i<46 else "#C7CBF7"}"></span>' for i in range(56))
wave=f'<div aria-hidden="true" style="height: 96px; display: flex; align-items: center; gap: 3px; padding: 0 4px">{bars}</div>'
top = row(f'<span style="width: 10px; height: 10px; border-radius: 50%; background: {RED}"></span><span style="font-size: 28px; font-weight: 700; color: {INK}; font-variant-numeric: tabular-nums">0:12</span><span style="flex: 1 1 0"></span><span style="display: flex; align-items: center; gap: 4px; font-size: 12px; color: {MUTED}">{svg(I["lock"],15,MUTED)}Verrouillé</span>',8,"padding: 4px 8px 0")
ctl = row(f'<button style="height: 44px; padding: 0 14px; border-radius: 22px; border: 1px solid #F0C4C1; background: #FDF0EF; color: {RED}; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px">{svg(I["x"],16,RED,2.2)}Annuler</button><span style="flex: 1 1 0"></span><button style="height: 44px; padding: 0 14px; border-radius: 22px; border: 1px solid {LINE}; background: {PLATE}; color: {INK}; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px">{svg(I["stop"],16,INK,2)}Garder</button>'+sendb,8)
hint = f'<div style="display: flex; justify-content: center; align-items: center; gap: 4px; font-size: 12px; color: {MUTED}">{svg(I["left"],13,MUTED,2)}En maintenant : glisser à gauche annule, vers le haut verrouille</div>'
b12 = chat(MSGS+[("Super, merci !",False)]) + plate(top+wave+ctl+hint, "10px")

# 13 Ajouter à mon Kernel — appui long sur un média
def menu_item(icon, t, danger=False, dim=False):
    c = RED if danger else INK
    return f'<div style="display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; border-top: 1px solid {LINE}; font-size: 15px; color: {c}">{t}{svg(I[icon],19,c)}</div>'
I["vault"]='<rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="12" cy="12.5" r="3.2"/><path d="M12 9.3v1M12 14.7v1M8.8 12.5h1M14.2 12.5h1M6 20v1.5M18 20v1.5"/>'
I["save"]='<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'
I["reply"]='<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 5 5"/>'
I["fwd"]='<path d="M15 7l5 5-5 5M20 12H9a5 5 0 0 0-5 5"/>'
dimmed = '<div style="position: absolute; inset: 0; background: rgba(30,27,75,0.42); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px)"></div>'
photo = f'<div style="position: relative; align-self: flex-end; width: 230px; height: 230px; border-radius: 18px; background: linear-gradient(135deg, #F3C6A5, #B9C0F5); box-shadow: 0 10px 30px rgba(0,0,0,0.25)"></div>'
reacts = f'<div style="align-self: flex-end; display: flex; gap: 6px; padding: 6px 10px; border-radius: 24px; background: {PLATE}; font-size: 24px">❤️😂😮😢🙏👍</div>'
menu = '<div style="align-self: flex-end; width: 250px; border-radius: 14px; background: '+PLATE+'; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.25)">'+menu_item("reply","Répondre").replace("border-top: 1px solid "+LINE+"; ","",1)+menu_item("fwd","Transférer")+menu_item("save","Enregistrer dans Photos")+f'<div style="display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; border-top: 1px solid {LINE}; font-size: 15px; font-weight: 600; color: {ACC}; background: #F4F4FE">Ajouter à mon Kernel{svg(I["vault"],19,ACC)}</div>'+'</div>'
b13 = f'<div style="position: relative; flex: 1 1 0; min-height: 0; display: flex; flex-direction: column">{chat(MSGS[:3])}{dimmed}<div style="position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 16px">{reacts}{photo}{menu}</div></div>'
# 14 Ajout au Kernel — coffre verrouillé, puis reprise
pad = "".join(f'<span style="width: 64px; height: 64px; border-radius: 50%; background: {GROUND}; display: flex; align-items: center; justify-content: center; font-size: 26px; color: {INK}">{d}</span>' if d else '<span></span>' for d in ["1","2","3","4","5","6","7","8","9","","0","⌫"])
dots = "".join(f'<span style="width: 12px; height: 12px; border-radius: 50%; background: {ACC if i<2 else "transparent"}; border: 2px solid {ACC}"></span>' for i in range(6))
b14 = f'<div style="flex: 1 1 0; display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 28px 24px; background: {PLATE}"><div style="display: flex; align-items: center; gap: 10px">{svg(I["vault"],30,ACC)}<span style="font-size: 20px; font-weight: 700; color: {INK}">Mon Kernel est verrouillé</span></div><div style="display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 14px; background: {GROUND}"><span style="width: 44px; height: 44px; border-radius: 10px; background: linear-gradient(135deg, #F3C6A5, #B9C0F5)"></span><span style="font-size: 13px; color: {MUTED}">Une photo attend d’être ajoutée<br><b style="color: {INK}">Catégorie : Photos</b></span></div><span style="font-size: 14px; color: {MUTED}">Saisis ton code : l’ajout reprend aussitôt.</span><div style="display: flex; gap: 12px">{dots}</div><div style="display: grid; grid-template-columns: repeat(3, 64px); gap: 14px">{pad}</div><span style="font-size: 15px; color: {MUTED}">Annuler</span></div>'
boards=[
 ("Main","Repos",b1,None,"1 · REPOS — deux rangées.\nRangée d'outils (éphémère, flou, vue unique, effets, caméra en haut à droite, repli). Dans le champ : micro à gauche, puis (@) juste AVANT la pastille (FR).\nÀ droite du champ, UN sticker (le plus récent tant que rien n'est tapé) remplace les emojis rapides."),
 ("Ecriture","Écriture",b2,None,"2 · ÉCRITURE — la bande unique, AU-DESSUS de la rangée d'outils (là où l'éphémère montre ses options), propose une dizaine d'emojis tirés des mots tapés ou dictés (sinon les plus récents), en rangée défilable, entrée avec le rebond Meeshy (simple fondu en économie d'énergie ou sous « Réduire les animations »). Plus aucun emoji à droite du champ : la place revient au sticker.\nLa vue unique armée ne se rappelle plus que par la couleur de son outil. Compteur caché : on est loin de la limite."),
 ("Mentions","Mentions",b3,GROUP,"3 · MENTIONS — taper « @ » ou toucher (@) ouvre, dans la même bande au-dessus de la rangée d'outils, une rangée de chips à défilement horizontal : avatar avec décoration et cercle, point de présence (rien si le serveur ne la sert pas), nom donné dans les contacts, sinon nom affiché.\nCe qu'on tape après « @ » filtre (« Ma »). Chips de 44 pt en verre teinté de l'accent. Les mentions passent avant le détail d'une protection et les emojis du texte."),
 ("MentionInseree","Mention insérée",b3b,GROUP,"3 bis · MENTION INSÉRÉE — toucher une chip remplace « @Ma » par la mention, posée comme un jeton (« @Maman ») suivi d'une espace ; la bande se rend aux emojis du texte.\nLes membres de la conversation passent avant les autres contacts ; la chip ne montre que la présence que le serveur sert (loi de visibilité). Décision du 2026-12-06."),
 ("TexteLong","Texte long",b4,None,"4 · TEXTE LONG — le champ grandit ; quand le texte atteint (@) et (FR), ils se posent PAR-DESSUS le texte, en verre, sans le repousser.\nLe compteur reste caché : il reste plus de 50 caractères."),
 ("ProtectionDetail","Protection armée — détail",b5,None,"5 · PROTECTION ARMÉE (1/2) — armer l'éphémère affiche son détail dans la bande au-dessus de la rangée d'outils (« Éphémère armé · 1 h après lecture ») avec son décompte (« s'efface dans 3 s »).\nArbitrage de la bande (décision 2 du 2026-12-07) : options ouvertes d'un outil, puis mentions, puis ce détail, puis les emojis du texte."),
 ("ProtectionApres","Protection armée — après",b6,None,"6 · PROTECTION ARMÉE (2/2) — le détail a disparu. Seul le code couleur de l'outil (flamme orangée) dit que l'éphémère est armé.\nLa bande est rendue aux emojis du texte dès qu'on écrit."),
 ("CompteurProche","Compteur — 50 restants",b7,None,"7 · COMPTEUR — il n'apparaît qu'à 50 caractères de la limite (2 000) et compte ce qui reste : « 47 »."),
 ("CompteurDepasse","Compteur — limite dépassée",b8,None,"8 · LIMITE DÉPASSÉE — la frappe continue, rien n'est tronqué ni refusé. Seul l'envoi se désactive ; le compteur passe en négatif, en couleur d'erreur (« −12 »), jusqu'à ce que le texte repasse sous la limite."),
 ("Sticker","Sticker suggéré",b9,None,"9 · STICKER SUGGÉRÉ — à droite du champ, un seul sticker choisi d'après le message (« anniversaire » → 🎂).\nLe toucher ouvre le panneau d'ajout sur l'onglet Stickers (écran 11)."),
 ("Panneau","Panneau d'ajout",b10,None,"10 · PANNEAU D'AJOUT — (+) le déplie sous la barre, à la place du clavier (panneau-d-ajout-vue-finale.md, #22411). Filtres EN HAUT, neuf onglets EN BAS (Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy), poignée de défilement rapide à droite avec sa bulle de date.\nChaque choix rejoint la zone d'attachement, le panneau reste ouvert, (+) porte le compte."),
 ("PanneauStickers","Panneau — Stickers",b11,None,"11 · PANNEAU SUR STICKERS — ouvert par le sticker suggéré. Filtres en haut (Suggérés, Récents, Favoris, packs), poignée par pack ou catégorie."),
 ("Enregistrement","Enregistrement",b12,None,"12 · ENREGISTREMENT — toute la plaque.\nOnde pleine largeur, grand minuteur. Toucher le micro = mode verrouillé avec Annuler, Garder (vers les pièces jointes), Envoyer.\nMaintenir = enregistrer, relâcher = envoyer."),
 ("AjouterKernel","Ajouter à mon Kernel",b13,None,"13 · AJOUTER À MON KERNEL — l'appui long sur un média (pièce jointe, post, story, réel, commentaire, média de profil, visionneuse) ajoute « Ajouter à mon Kernel » au menu existant, juste après « Enregistrer dans Photos » : il n'apparaît que là où l'enregistrement est permis (loi `CaptureSaveLaw`), jamais sur vue unique, éphémère, flouté ou capture interdite, ni si le serveur ne sert pas le Kernel.\nLe média se chiffre sur l'appareil et rejoint la catégorie de son type. Décision du 2026-12-06 (#21480)."),
 ("KernelVerrouille","Kernel verrouillé",b14,None,"14 · KERNEL VERROUILLÉ — si le coffre est fermé, le code est demandé, puis l'ajout reprend sans autre geste ; Annuler n'ajoute rien. Le serveur ne voit jamais le clair (coffre E2EE opaque)."),
]
for f,t,b,h,_ in boards:
    open(os.path.join(HERE, "src", f"{f}.dc.html"),"w").write(page("Barre de saisie — "+t,b,h))
canvas={"v":3,"createdOnFiles":{"v":1,"at":"2026-12-06T12:00:00Z"},"title":"Barre de saisie — vue cible (révision du 2026-12-07, décisions du 2026-12-07)","launch":{"view":"canvas"},"pages":[],"boards":{},"order":[],"notes":{"titre":{"x":0,"y":-300,"text":"Barre de saisie — vue cible","kind":"title1","maxW":2800}},"designSystems":[]}
for i,(f,t,_,_,n) in enumerate(boards):
    x=(i%6)*470; y=(i//6)*1400
    p=f"{f}.dc.html"; canvas["boards"][p]={"x":x,"y":y,"w":390,"h":844,"title":n.split(" · ")[0]+f" · {t}"}; canvas["order"].append(p)
    canvas["notes"][f"n{i+1}"]={"x":x,"y":y+964,"w":390,"text":n,"fill":"blue","size":"s"}
json.dump(canvas,open(os.path.join(HERE, "canvas.json"),"w"),ensure_ascii=False, indent=1)
