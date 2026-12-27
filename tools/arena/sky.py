"""Clears trees, wires and buildings out of the daytime sky photo, so only sky shows above the stadium.  python sky.py <sky.webp>"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, maximum_filter, grey_closing, binary_dilation, binary_opening, zoom
F = sys.argv[1]; I = np.asarray(Image.open(F).convert('RGB'), np.float32) / 255; H, W = I.shape[:2]; K = 8
s = I[:H // K * K, :W // K * K].reshape(H // K, K, W // K, K, 3).mean((1, 3)); mn = I[:H // K * K, :W // K * K].min(2).reshape(H // K, K, W // K, K); g = s @ [.3, .59, .11]; h, w = g.shape
rough = np.abs(I[:H // K * K, :W // K * K, 1].reshape(H // K, K, W // K, K).std((1, 3))); row = np.arange(h)[:, None] / h
bad = (s[..., 2] < s[..., 0] * 1.06) & (g < .80) | (rough > .035) | (row > .93); bad &= row > .42
bad = binary_opening(bad, iterations=1) | (row > .93); low = np.maximum.accumulate(binary_dilation(bad, iterations=3) & (row > .5), 0); m = binary_dilation(bad | low, iterations=4)
P = lambda a: np.concatenate([a[:, -w // 4:], a, a[:, :w // 4]], 1); X, G = P(s), P((~m).astype(np.float32)); out, conf = X * G[..., None], G.copy() # fill from near to far
for r in (3, 6, 12, 24, 48, 90): a = gaussian_filter(X * G[..., None], (r * .6, r * 1.4, 0), mode='nearest'); b = gaussian_filter(G, (r * .6, r * 1.4), mode='nearest'); t = np.clip(b * 4, 0, 1) * (1 - conf); out += a / np.maximum(b, 1e-4)[..., None] * t[..., None]; conf += t
fill = (out / np.maximum(conf, 1e-4)[..., None])[:, w // 4:w // 4 + w]; fill = gaussian_filter(fill, (3, 5, 0), mode=('nearest', 'wrap', 'nearest')); soft = gaussian_filter(m.astype(np.float32), 2, mode=('nearest', 'wrap')); soft = np.clip(soft * 2 - .6, 0, 1) * 1.0
up = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((W, H), Image.BICUBIC)); fb = np.dstack([up(fill[..., i]) for i in range(3)]); mb = up(np.maximum(soft, m * 1.0 * (soft > .5)))[..., None]
L = I @ np.array([.3, .59, .11], np.float32); C = grey_closing(L, (33, 21)); wm = binary_dilation(C - L > .010, iterations=5); q = (~wm).astype(np.float32); den = np.maximum(gaussian_filter(q, 9), 1e-3)
near = np.dstack([gaussian_filter(I[..., i] * q, 9) / den for i in range(3)]); wire = gaussian_filter(wm.astype(np.float32), 1.5)[..., None]
J = I * (1 - wire) + near * wire; J = J * (1 - mb) + (fb + np.random.default_rng(1).normal(0, .006, (H, W, 1))) * mb; Image.fromarray((np.clip(J, 0, 1) * 255 + .5).astype(np.uint8)).save(F, quality=88, method=5); print('sky cleared', m.mean())
