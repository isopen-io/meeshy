import json, os, subprocess, sys
from PIL import Image
import sys
FR=sys.argv[1]; IDS=sys.argv[2]; cols=int(sys.argv[3]); S=int(sys.argv[4]) if len(sys.argv)>4 else 200
frames=[Image.open(f'{FR}/{i:03d}.png') for i in range(18)]
ids=json.load(open(IDS))
sizes={}
for k,id_ in enumerate(ids):
    x,y=(k%cols)*S,(k//cols)*S; d=f'/tmp/mfm/tmpf/{id_}'; os.makedirs(d,exist_ok=True)
    for i,fr in enumerate(frames): fr.crop((x,y,x+S,y+S)).save(f'{d}/{i:03d}.png')
    out=f'/tmp/mfm/webp/{id_}.webp'
    subprocess.run(['ffmpeg','-y','-loglevel','error','-framerate','8','-i',f'{d}/%03d.png','-c:v','libwebp_anim','-lossless','0','-q:v','70','-compression_level','5','-loop','0',out],check=True)
    sizes[id_]=os.path.getsize(out)

v=sorted(sizes.values()); print(len(v), 'min',v[0],'med',v[len(v)//2],'max',v[-1])
