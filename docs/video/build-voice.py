"""build-voice.py VOICE [--out OUT.mp4] [--force]

Takes the narrator's one-take recording (e.g. ~/Desktop/public-plan-voice.m4a), splits it on its silences into
the lines of lines.json, re-times every scene to the measured lines (edit.py), adds soft music ducked under the
voice, loudnorms to -16 LUFS and writes docs/public-plan-demo.mp4 plus a 720p copy under 10 MB.

A file whose name contains TEST-ONLY (a timing placeholder) can never be written under docs/: its output goes
to the work folder with a TEST-ONLY name instead."""
import argparse, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit import HOME, MAX_TOTAL, TARGET, duration, load, plan, render_video

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.normpath(os.path.join(HERE, ".."))
MUSIC = os.path.expanduser("~/.claude/skills/brag/assets/music/happy-beats-business-moves-vol-1-by-ende-dot-app.mp3")
MUSIC_CREDIT = "Music: Sascha Ende, ende.app (CC BY 4.0)"

ap = argparse.ArgumentParser()
ap.add_argument("voice")
ap.add_argument("--out")
ap.add_argument("--work", default=f"{HOME}/build")
ap.add_argument("--force", action="store_true", help="build even if a line's length looks wrong")
a = ap.parse_args()
os.environ["PATH"] = os.pathsep.join(["/opt/homebrew/bin", "/usr/local/bin", os.environ.get("PATH", "")])
import shutil
for tool in ("ffmpeg", "ffprobe"):
    if not shutil.which(tool): sys.exit(f"{tool} not found: install it with `brew install ffmpeg`")
if not os.path.exists(a.voice): sys.exit(f"no voice file at {a.voice}")
if not os.path.exists(MUSIC): sys.exit(f"music file missing: {MUSIC}")
test = "TEST-ONLY" in os.path.basename(a.voice)
out = os.path.abspath(a.out or (f"{a.work}/TEST-ONLY-public-plan-demo.mp4" if test else f"{DOCS}/public-plan-demo.mp4"))
if test and (out.startswith(DOCS + os.sep) or "TEST-ONLY" not in os.path.basename(out)):
    sys.exit(f"refusing: a TEST-ONLY voice may not produce {out}; it must stay out of docs/ and keep TEST-ONLY in its name")
os.makedirs(a.work, exist_ok=True)
run = lambda args: subprocess.run(args, check=True)
err = lambda args: subprocess.run(args, capture_output=True, text=True).stderr

master, cues, pauses, lines, end = load()
plan_lines = json.load(open(f"{HERE}/lines.json"))
N = len(lines)

# 1. split the take on its silences: the N-1 longest pauses are the line breaks
vol = float(re.search(r"max_volume: (-?[\d.]+)", err(["ffmpeg", "-i", a.voice, "-af", "volumedetect", "-f", "null", "-"])).group(1))
noise = max(-55.0, min(-28.0, vol - 34.0))
log = err(["ffmpeg", "-i", a.voice, "-af", f"silencedetect=noise={noise}dB:d=0.3", "-f", "null", "-"])
total_in = duration(a.voice)
st, en = re.findall(r"silence_start: (-?[\d.]+)", log), re.findall(r"silence_end: ([\d.]+)", log)
if len(st) > len(en): en.append(str(total_in))  # the take ends in silence
sil = [(float(s), float(e)) for s, e in zip(st, en)]
lead_end = next((e for s, e in sil if s <= 0.05), 0.0)
tail_start = next((s for s, e in sil if e >= total_in - 0.05), total_in)
inner = [(s, e) for s, e in sil if s > lead_end + 0.05 and e < tail_start - 0.05]
if len(inner) < N - 1:
    sys.exit(f"found {len(inner)} pauses at {noise:.0f} dB, need {N - 1}: leave about a second between lines")
breaks = sorted(sorted(inner, key=lambda p: p[0] - p[1])[: N - 1])
bounds = [lead_end] + [x for s, e in breaks for x in (s, e)] + [tail_start]
segs = [(max(0, bounds[2 * i] - 0.06), min(total_in, bounds[2 * i + 1] + 0.06)) for i in range(N)]
speech = [b - s for s, b in segs]
print(f"voice {total_in:.1f} s, silence floor {noise:.0f} dB; shortest break used {min(e - s for s, e in breaks):.2f} s")
print(" #  est   got   ratio  line")
bad = []
for i, (p, d) in enumerate(zip(plan_lines, speech)):
    r = d / p["est"]
    flag = "" if 0.55 <= r <= 1.7 else "  <-- check"
    if flag: bad.append(i + 1)
    print(f"{i + 1:2d} {p['est']:5.1f} {d:5.1f}  {r:5.2f}  {p['text'][:60]}{flag}")
if bad and not a.force:
    sys.exit(f"lines {bad} look mis-split (a pause inside a line, or a missed break). Re-record with a clear pause between lines, or --force.")
clips = []
for i, (s, b) in enumerate(segs):
    c = f"{a.work}/line{i + 1:02d}.wav"
    run(["ffmpeg", "-v", "error", "-y", "-i", a.voice, "-ss", f"{s:.3f}", "-to", f"{b:.3f}", "-ac", "1", "-ar", "48000",
         "-af", "afade=t=in:d=0.03,areverse,afade=t=in:d=0.05,areverse", c])
    clips.append(c)

# 2. re-time the scenes to the measured lines
ops, starts, total = plan(cues, pauses, end, speech)  # exits if the voice cannot fit in TARGET seconds
video = f"{a.work}/video.mp4"
render_video(master, ops, video, total)

# 3. voice at its slots, music looped under it and ducked, then two-pass loudnorm to -16 LUFS
mix = f"{a.work}/mix.wav"
args = ["ffmpeg", "-v", "error", "-y"]
fl = []
for k, (c, s) in enumerate(zip(clips, starts)):
    args += ["-i", c]
    ms = int(s * 1000)
    fl.append(f"[{k}:a]adelay={ms}|{ms},aformat=channel_layouts=stereo[a{k}]")
args += ["-stream_loop", "-1", "-i", MUSIC]
m = len(clips)
fl.append("".join(f"[a{k}]" for k in range(m)) + f"amix=inputs={m}:normalize=0,apad,atrim=0:{total:.3f},asplit=2[voice][key]")
fl.append(f"[{m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{total:.3f},volume=0.16,"
          f"afade=t=in:d=1.5,afade=t=out:st={max(0, total - 3.5):.3f}:d=3.5[bed]")
fl.append("[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=450[duck]")
fl.append("[voice][duck]amix=inputs=2:normalize=0:duration=first[mix]")
args += ["-filter_complex", ";".join(fl), "-map", "[mix]", "-ar", "48000", mix]
run(args)
meas = json.loads(re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", err(["ffmpeg", "-i", mix, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"])).group(0))
ln = (f"loudnorm=I=-16:TP=-1.5:LRA=11:measured_I={meas['input_i']}:measured_TP={meas['input_tp']}:"
      f"measured_LRA={meas['input_lra']}:measured_thresh={meas['input_thresh']}:offset={meas['target_offset']}:linear=true")
os.makedirs(os.path.dirname(out), exist_ok=True)
run(["ffmpeg", "-v", "error", "-y", "-i", video, "-i", mix, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
     "-af", ln + ",aresample=48000", "-c:a", "aac", "-b:a", "160k", "-t", f"{total:.3f}", "-movflags", "+faststart", out])
got = duration(out)
if got > MAX_TOTAL:
    os.rename(out, out + ".TOO-LONG")
    sys.exit(f"{out} came out {got:.2f} s, over {MAX_TOTAL} s; renamed it .TOO-LONG")

# 4. 720p copy under 10 MB (two-pass, sized for the length)
small = out[:-4] + "-720p.mp4"
kbps = int((9.2 * 8000) / total - 96)
p = f"{a.work}/x264pass"
for attempt in range(4):  # x264 overshoots on screen text; shrink the rate until it fits
    common = ["-vf", "scale=1280:720:flags=lanczos", "-c:v", "libx264", "-preset", "slow", "-tune", "stillimage", "-b:v", f"{kbps}k", "-passlogfile", p]
    run(["ffmpeg", "-v", "error", "-y", "-i", out] + common + ["-pass", "1", "-an", "-f", "mp4", os.devnull])
    run(["ffmpeg", "-v", "error", "-y", "-i", out] + common + ["-pass", "2", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", small])
    size = os.path.getsize(small)
    if size < 9.8e6: break
    print(f"  720p at {kbps} kb/s came out {size / 1e6:.2f} MB; retrying smaller")
    kbps = int(kbps * 9.3e6 / size)

final_lufs = re.search(r"\"input_i\" : \"(-?[\d.]+)\"", err(["ffmpeg", "-i", out, "-af", "loudnorm=print_format=json", "-f", "null", "-"])).group(1)
json.dump([[round(s, 2), l["text"]] for s, l in zip(starts, plan_lines)], open(f"{a.work}/timeline.json", "w"), indent=1)
print(f"\n{out}: {got:.2f} s (target {TARGET}) ({int(total // 60)}:{total % 60:04.1f}), {final_lufs} LUFS, {os.path.getsize(out) / 1e6:.1f} MB")
print(f"{small}: {os.path.getsize(small) / 1e6:.1f} MB, {duration(small):.2f} s")
assert os.path.getsize(small) < 10e6 and duration(small) <= MAX_TOTAL
print(f"held frames: {[(round(t, 1), round(d, 1)) for k, t, d in ops if k == 'hold']}")
print(f"credit the music in the submission: {MUSIC_CREDIT}")
