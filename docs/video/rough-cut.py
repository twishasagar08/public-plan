"""rough-cut.py: the silent rough cut. Each line's slot uses its estimated speech time,
max(chars / 14.5, spoken words / 2.4), so the slot is LEAD + estimate + GAP (about chars / 14.5 + 1 s).
Writes rough-cut-silent.mp4 and lines.json (cue time of each line in the cut) next to this script."""
import json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit import HOME, MAX_TOTAL, TARGET, duration, gaps, load, plan, render_video
from spoken import seconds, spoken

here = os.path.dirname(os.path.abspath(__file__))
master, cues, pauses, lines, end = load()
est = [max(len(t) / 14.5, seconds(t)) for _, t in lines]
ops, starts, total = plan(cues, pauses, end, est)
render_video(master, ops, f"{HOME}/rough-cut-silent.mp4", total)
got = duration(f"{HOME}/rough-cut-silent.mp4")
assert got <= MAX_TOTAL, f"rough cut is {got:.2f} s, over {MAX_TOTAL} s"
shutil.copy(f"{HOME}/rough-cut-silent.mp4", f"{here}/rough-cut-silent.mp4")
out = [{"n": i + 1, "cue": round(s, 2), "est": round(e, 1), "scene": l, "text": t, "spoken_words": len(spoken(t).split())}
       for i, ((l, t), s, e) in enumerate(zip(lines, starts, est))]
json.dump(out, open(f"{here}/lines.json", "w"), indent=1, ensure_ascii=False)
holds = [(round(a, 1), round(b, 1)) for k, a, b in ops if k == "hold"]
print(f"pause after each line: {[round(g, 2) for g in gaps(est)]}")
print(f"rough cut {got:.2f} s (target {TARGET})  ({int(total // 60)}:{total % 60:04.1f}); speech {sum(est):.0f} s; held frames {holds}")
