from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
import json, sys
FONTS = {
 'serif': '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', 'sans': '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
 'free': '/usr/share/fonts/truetype/freefont/FreeSerif.ttf',
 'cjk': '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
}
import glob
cjk = glob.glob('/usr/share/fonts/**/wqy-zenhei.ttc', recursive=True)
FONTS['cjk'] = cjk[0]
WANT = [('A','serif'),('Ж','serif'),('Ω','serif'),('ñ','serif'),('ع','sans'),('ש','sans'),
        ('अ','free'),('文','cjk'),('あ','cjk'),('한','cjk'),('語','cjk'),('ß','serif'),('ç','serif'),('Я','serif')]
out = {}
cache = {}
for ch, f in WANT:
    if f not in cache:
        cache[f] = TTFont(FONTS[f], fontNumber=0)
    font = cache[f]
    cmap = font.getBestCmap()
    if ord(ch) not in cmap:
        print('missing', ch, file=sys.stderr); continue
    gs = font.getGlyphSet(); g = gs[cmap[ord(ch)]]
    bp = BoundsPen(gs); g.draw(bp)
    x0,y0,x1,y1 = bp.bounds
    s = 20.0 / max(x1-x0, y1-y0)
    cx, cy = (x0+x1)/2, (y0+y1)/2
    pen = SVGPathPen(gs, ntos=lambda v: f'{v:.2f}'.rstrip('0').rstrip('.'))
    # center on (12,12), flip Y
    tp = TransformPen(pen, (s,0,0,-s, 12 - cx*s, 12 + cy*s))
    g.draw(tp)
    out[ch] = pen.getCommands()
json.dump(out, open(sys.argv[1],'w'), ensure_ascii=False)
print(len(out), 'glyphs')
