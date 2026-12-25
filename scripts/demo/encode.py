#!/usr/bin/env python3
"""Cuts the recorded scenes (record.mjs) into the landing-page clip.

    python3 scripts/demo/encode.py /tmp/demo-rec public/media

Writes how-it-works.mp4 (H.264; smaller than VP9 for this screen footage) and how-it-works-poster.webp, and prints where each
step starts in the finished clip (the landing page highlights its step labels at those times).
"""
import json, os, subprocess, sys, tempfile

REC, OUT = sys.argv[1], sys.argv[2]
FPS, FADE = 30, 0.4
# scene, start mark, end mark, speed-up, step number
SEGMENTS = [("s1", "start", "end", 1.5, 1), ("s2", "start", "end", 1.4, 2), ("s2", "wb", "wbend", 1.6, 3), ("s2", "exam", "examend", 2.0, 4)]
marks = json.load(open(os.path.join(REC, "marks.json")))
tmp = tempfile.mkdtemp()
os.makedirs(OUT, exist_ok=True)

def run(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], check=True)

parts, lengths = [], []
for i, (scene, a, b, speed, _) in enumerate(SEGMENTS):
    frames = json.load(open(os.path.join(REC, scene, "frames.json")))
    t0, t1 = marks[f"{scene}.{a}"], marks[f"{scene}.{b}"]
    # The frame showing at t0, then every frame that arrives before t1; each lasts until the next one.
    shown = [f for f in frames if f["t"] <= t0][-1:] + [f for f in frames if t0 < f["t"] < t1]
    lst = os.path.join(tmp, f"seg{i}.txt")
    with open(lst, "w") as fh:
        for j, f in enumerate(shown):
            start = max(f["t"], t0)
            end = shown[j + 1]["t"] if j + 1 < len(shown) else t1
            fh.write(f"file '{f['file']}'\nduration {max(end - start, 0.001) / speed:.4f}\n")
        fh.write(f"file '{shown[-1]['file']}'\n")
    out = os.path.join(tmp, f"seg{i}.mp4")
    run("-f", "concat", "-safe", "0", "-i", lst, "-vf", f"fps={FPS},format=yuv420p", "-c:v", "libx264", "-crf", "10", "-preset", "fast", out)
    parts.append(out)
    lengths.append((t1 - t0) / speed)

# Cross-fade the scenes into one clip.
inputs, chain, offset, label = [], [], 0.0, "0:v"
for p in parts:
    inputs += ["-i", p]
starts = [0.0]
for i in range(1, len(parts)):
    offset += lengths[i - 1] - FADE
    starts.append(offset)
    nxt = f"v{i}"
    chain.append(f"[{label}][{i}:v]xfade=transition=fade:duration={FADE}:offset={offset:.3f}[{nxt}]")
    label = nxt
master = os.path.join(tmp, "master.mp4")
run(*inputs, "-filter_complex", ";".join(chain), "-map", f"[{label}]", "-c:v", "libx264", "-crf", "10", "-preset", "fast", "-pix_fmt", "yuv420p", master)
total = offset + lengths[-1]

mp4 = os.path.join(OUT, "how-it-works.mp4")
poster = os.path.join(OUT, "how-it-works-poster.webp")
run("-i", master, "-an", "-c:v", "libx264", "-profile:v", "high", "-crf", "30", "-preset", "veryslow", "-tune", "stillimage", "-g", "120", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4)
# Poster: a moment in the whiteboard lesson.
run("-ss", f"{starts[2] + lengths[2] * 0.9:.2f}", "-i", master, "-frames:v", "1", "-c:v", "libwebp", "-quality", "72", poster)

print(json.dumps({"seconds": round(total, 2), "steps": [round(s, 2) for s in starts],
                  "sizes_kb": {os.path.basename(f): os.path.getsize(f) // 1024 for f in (mp4, poster)}}))
