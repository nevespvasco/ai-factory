#!/usr/bin/env python3
"""Generates build/icon.png (1024x1024): a rounded dark tile with three stacked "conveyor" bars
and an accent block. Re-run after changing the palette: `python3 scripts/make-icon.py`."""
from PIL import Image, ImageDraw

S = 1024
SS = 4  # supersample for smooth edges
img = Image.new("RGBA", (S * SS, S * SS), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

def rr(box, r, fill):
    d.rounded_rectangle([v * SS for v in box], radius=r * SS, fill=fill)

rr((64, 64, 960, 960), 200, (17, 19, 24, 255))        # tile
rr((64, 64, 960, 960), 200, (17, 19, 24, 255))
bars = [(232, 300, 792, 380), (232, 472, 792, 552), (232, 644, 792, 724)]
for i, b in enumerate(bars):
    rr(b, 40, (44, 49, 60, 255))
accent = (124, 140, 255, 255)
rr((232, 300, 512, 380), 40, accent)                  # progress on bar 1
rr((232, 472, 652, 552), 40, accent)                  # progress on bar 2
rr((232, 644, 392, 724), 40, accent)                  # progress on bar 3
img = img.resize((S, S), Image.LANCZOS)
img.save("build/icon.png")
print("wrote build/icon.png")
