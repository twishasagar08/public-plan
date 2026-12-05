"""contact-sheet.py VIDEO LINES.json OUTDIR: one frame early in each line (cue + 1.2 s) and one near its end, tiled 3x3."""
import json, os, shutil, subprocess, sys
video, lines, out = sys.argv[1:4]
shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
L = json.load(open(lines))
shots = []
for l in L:
    for tag, t in (("a", l["cue"] + 1.2), ("b", l["cue"] + l["est"] - 0.6)):
        f = f"{out}/{l['n']:02d}{tag}.png"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.2f}", "-i", video, "-frames:v", "1", "-vf",
                        f"scale=960:540,drawtext=text={l['n']}{tag}:x=12:y=12:fontsize=34:fontcolor=yellow:box=1:boxcolor=black",
                        "-pix_fmt", "rgb24", f], check=True)
        shots.append(f)
for k in range(0, len(shots), 9):
    seq = f"{out}/seq{k}"; os.makedirs(seq)
    for i, f in enumerate(shots[k:k + 9]): os.symlink(f, f"{seq}/{i:02d}.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"{seq}/%02d.png", "-frames:v", "1", "-vf", "tile=3x3:color=black",
                    f"{out}/sheet{k // 9 + 1}.png"], check=True)
print(f"{len(shots)} frames, sheets in {out}")
