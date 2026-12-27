"""Makes the smaller pictures phones load instead of the full ones (web/assets/m). A phone gives a page a few hundred MB; the full set needs a gigabyte.
Channels are scaled one by one because several maps keep data in alpha.   python phone.py"""
import glob, os
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
A = os.path.join(os.path.dirname(__file__), '..', 'web', 'assets')
RULE = [('people.webp', 2), ('people_', 4), ('_sky', 3), ('_light', 2), ('clay_d', 2), ('clay_n', 2), ('stone_', 2), ('players/', 2)] # how much smaller
for f in sorted(glob.glob(A + '/players/*.webp') + glob.glob(A + '/arena/*.webp')):
    rel = os.path.relpath(f, A).replace(os.sep, '/')
    k = next((k for n, k in RULE if n in rel and 'staff' not in rel), None)
    if not k: continue
    im = Image.open(f); size = (round(im.width / k), round(im.height / k)); out = os.path.join(A, 'm', rel); os.makedirs(os.path.dirname(out), exist_ok=True)
    Image.merge(im.mode, [b.resize(size, Image.LANCZOS) for b in im.split()]).save(out, quality=84 if '_light' not in rel else 92, method=6, exact=True)
