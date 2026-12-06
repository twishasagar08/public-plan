"""build-live.py WORK: the voiced live-demo video in the Public Plan look (paper, ink, serif, hard cuts, no music).

WORK holds rec/ (record-live.mjs: frames, cues, pauses), voice/NN.mp3 (one per line of lines-live.json, Twisha's clone),
card-plan.png, card-close.png and seller-term.webm (record-pip.mjs). The buyer's signing clips are read in place from ~/Downloads (CLIP_OFFER, CLIP_BID).
Each line gets a slot of LEAD + voice + GAP (0.15 s between lines, no silent stretches); the slot plays its scene from the take (edit.plan: pauses cut, never sped up,
last frame held if short). Cards and clips cover their slots as full-frame inserts with a lower-left sentence-case caption.
Writes docs/public-plan-live-demo.mp4, a 720p copy under 10 MB, and WORK/timeline.json."""
import bisect, glob, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import edit
from edit import FPS, plan, render_video, duration
edit.LEAD, edit.GAP, edit.TAIL = LEAD, GAP, TAIL = 0.05, 0.10, 0.6; edit.MIN_GAP, edit.MIN_TAIL = 0.10, 0.6  # narration back to back: 0.15 s between lines

W = os.path.abspath(sys.argv[1]); REC = f"{W}/rec"
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "public-plan-live-demo.mp4"))
DL = os.path.expanduser("~/Downloads")
CLIP_OFFER = os.environ.get("CLIP_OFFER") or glob.glob(f"{DL}/Screen Recording 2026-12-06 at 6.45.22*.mov")[0]
CLIP_BID = os.environ.get("CLIP_BID") or glob.glob(f"{DL}/Screen Recording 2026-12-06 at 6.50.49*.mov")[0]
FONT = "/System/Library/Fonts/Supplemental/Georgia Italic.ttf"
run = lambda a: subprocess.run(a, check=True)
err = lambda a: subprocess.run(a, capture_output=True, text=True).stderr

lines = json.load(open(f"{HERE}/lines-live.json"))
cues = json.load(open(f"{REC}/cues.json"))
assert [l for _, l in cues] == [l for l, _ in lines], "cues and lines differ"
pauses = [tuple(p) for p in json.load(open(f"{REC}/pauses.json"))]

# 1. master: the timestamped screencast frames at 30 fps
frames = json.load(open(f"{REC}/frames.json")); times = [t for _, t in frames]
seq = f"{W}/seq"; os.makedirs(seq, exist_ok=True)
for n in os.listdir(seq): os.unlink(f"{seq}/{n}")
for i in range(int(times[-1] * FPS)):
    os.symlink(frames[max(0, bisect.bisect_right(times, i / FPS) - 1)][0], f"{seq}/{i:06d}.jpg")
master = f"{W}/master.mp4"
run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{seq}/%06d.jpg", "-vf", "scale=1920:1080:flags=lanczos,format=yuv420p",
     "-c:v", "libx264", "-preset", "fast", "-crf", "10", "-g", str(FPS), master])
end = duration(master)

# 2. the voice, one clip per line
clips, speech = [], []
for i in range(len(lines)):
    c = f"{W}/line{i:02d}.wav"
    run(["ffmpeg", "-v", "error", "-y", "-i", f"{W}/voice/{i:02d}.mp3", "-ac", "1", "-ar", "48000",
         "-af", "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse", c])
    clips.append(c); speech.append(duration(c))
natural = sum(LEAD + s for s in speech) + GAP * (len(lines) - 1) + TAIL
target = natural + 0.01  # float slack so gaps() never has to shrink
assert 210 <= natural <= 235, f"voice runs {natural:.1f} s; the cut must be 3:30 to 3:55"
ops, starts, total = plan([t for t, _ in cues], pauses, end, speech, target)
base = f"{W}/base.mp4"
render_video(master, ops, base, total, crf=10, preset="fast")  # near-lossless intermediates; one real encode at the end
slot = {l: (s - LEAD, (starts[i + 1] - LEAD) if i + 1 < len(starts) else total) for i, ((l, _), s) in enumerate(zip(lines, starts))}

# 3. inserts: [label, source, segments | "card" | "full" | "pip", caption, from, to] (from/to: fractions of the slot)
# clip segments: (from, to, crop). Crops keep only the Blockscout form ("B") or the form plus the MetaMask confirm dialog ("W");
# both drop the browser chrome, the left nav and its sticker; "B" also drops the MetaMask side panel and its promo cards.
# Clip 2 is used only from 264 s to 276.8 s: its MetaMask account list (about 283 s) is never shown.
CROP = {"B": "crop=1890:1984:180:230", "W": "crop=3120:1984:180:230"}
TERM = f"{W}/seller-term.webm"; T0 = json.load(open(f"{W}/seller-term.json"))["start"]  # record-pip.mjs: the seller terminal, played straight through
PAPER = "0xf3efe4"; INK = "0x1b1a17"; TCROP = "crop=1040:820:80:105"  # the terminal text, without the player's own title
def label_txt(txt, x, y, extra=""):
    return f"drawtext=fontfile='{FONT}':text='{txt}':x={x}:y={y}:fontsize=28:fontcolor={INK}{extra}"
def split(label, at, delay, right_title):
    """The seller's terminal (cast time `at` onward) beside the scene's Blockscout page, which appears `delay` s later, after its line lands."""
    a, b = slot[label]; dur = b - a; out = f"{W}/split-{label.replace(' ', '_')}.mp4"
    fc = (f"color=c={PAPER}:s=1920x1080:r={FPS}:d={dur:.3f}[bg];"
          f"[0:v]fps={FPS},{TCROP},scale=900:-2,tpad=stop_mode=clone:stop_duration=90,trim=0:{dur:.3f},setpts=PTS-STARTPTS,pad=iw+4:ih+4:2:2:color={INK}[t];"
          f"[1:v]fps={FPS},crop=1240:1000:190:40,scale=920:-2,setpts=PTS-STARTPTS,pad=iw+4:ih+4:2:2:color={INK}[r];"
          f"[bg][t]overlay=30:150[x];[x][r]overlay=956:150:enable='gte(t,{delay})'[y];"
          f"[y]{label_txt('The seller agent’s terminal', 30, 100)},{label_txt(right_title, 956, 100, f":enable='gte(t,{delay})'")},format=yuv420p[v]")
    run(["ffmpeg", "-v", "error", "-y", "-ss", f"{T0 + at:.3f}", "-i", TERM, "-ss", f"{a:.3f}", "-t", f"{dur:.3f}", "-i", base,
         "-filter_complex", fc, "-map", "[v]", "-t", f"{dur:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-r", str(FPS), out])
    return out
def term_only(label, at, f0):
    a, b = slot[label]; dur = (b - a) * (1 - f0); out = f"{W}/term-{label.replace(' ', '_')}.mp4"
    run(["ffmpeg", "-v", "error", "-y", "-ss", f"{T0 + at:.3f}", "-i", TERM, "-filter_complex",
         f"color=c={PAPER}:s=1920x1080:r={FPS}:d={dur:.3f}[bg];[0:v]fps={FPS},{TCROP},scale=-2:880,tpad=stop_mode=clone:stop_duration=90,trim=0:{dur:.3f},"
         f"setpts=PTS-STARTPTS,pad=iw+4:ih+4:2:2:color={INK}[t];[bg][t]overlay=(1920-w)/2:130[y];[y]{label_txt('The seller agent’s terminal reads the plan’s terms from the chain', 390, 70)},format=yuv420p[v]",
         "-map", "[v]", "-t", f"{dur:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-r", str(FPS), out])
    return out
# cast times (the player's compressed cast): book open 6.0, first post 8.1, decision 10.8, sale tx 12.6, revert 16.6, settle 24.5
INSERTS = [
    ["Intro problem", TERM, "pip", None, 0.0, 1.0], ["Intro idea", TERM, "pip", None, 0.0, 1.0], ["Intro how", TERM, "pip", None, 0.0, 1.0],
    ["Cold open", CLIP_OFFER, [(57.5, 60.0, "B"), (62.0, 67.0, "W"), (70.0, 73.0, "B")], "Buyer 0x5A0C…415d posts its offer in MetaMask.", 0.0, 1.0],
    ["Plan card", f"{W}/card-plan.png", "card", "The plan’s terms, as deployed: plan 0xB498…9794 on Base Sepolia.", 0.0, None],
    ["Plan card", None, "full", None, None, 1.0],
    ["Offers", split("Offers", 5.6, 2.6, "The plan contract’s events on Blockscout"), "full", "Posted on chain by buyer 0x5A0C…415d: 0.001 ETH, max 0.115 per 1M.", 0.0, 1.0],
    ["Bids", CLIP_BID, [(264.0, 266.0, "B"), (269.0, 271.5, "W"), (275.0, 276.8, "B")], "Buyer 0x5A0C…415d bids 0.001 ETH in the auction.", 0.0, 0.7],
    ["Sale", split("Sale", 10.4, 2.6, "The sale transaction on Blockscout"), "full", None, 0.0, 1.0],
    ["Settled", split("Settled", 23.2, 1.8, "The settle transaction on Blockscout"), "full", None, 0.0, 1.0],
    ["Refused", split("Refused", 14.9, 2.2, "The refused transaction on Blockscout"), "full", None, 0.0, 1.0],
    ["Close", f"{W}/card-close.png", "card", None, 0.0, 1.0],
]
# the plan card holds 5.5 s, then the terminal reads the same terms from the chain
pa, pb = slot["Plan card"]; f_card = min(1.0, 5.5 / (pb - pa))
INSERTS[4][5] = f_card; INSERTS[5][1] = term_only("Plan card", 0.0, f_card); INSERTS[5][4] = f_card
def cap(txt):  # lower-left, sentence case, ink on paper
    t = txt.replace("\\", "\\\\").replace(":", "\\:").replace("'", "’").replace(",", "\\,")
    return f",drawbox=x=60:y=1000:w={min(1800, 40 + 13 * len(txt))}:h=52:color={PAPER}:t=fill,drawtext=fontfile='{FONT}':text='{t}':x=80:y=1013:fontsize=26:fontcolor={INK}"
args = ["ffmpeg", "-v", "error", "-y", "-i", base]
fl, last, k = [], "0:v", 1
for label, src, segs, caption, f0, f1 in INSERTS:
    if label not in slot: continue
    a0, b0 = slot[label]; a = a0 + (b0 - a0) * f0; dur = (b0 - a0) * (f1 - f0)
    c = cap(caption) if caption else ""
    if segs == "card":
        args += ["-loop", "1", "-t", f"{dur:.3f}", "-i", src]
        fl.append(f"[{k}:v]fps={FPS},scale=1920:1080,format=yuv420p{c},setpts=PTS-STARTPTS+{a:.3f}/TB[i{k}]"); pos = "0:0"
    elif segs == "full":
        args += ["-i", src]
        fl.append(f"[{k}:v]fps={FPS},trim=0:{dur:.3f},setpts=PTS-STARTPTS,format=yuv420p{c},setpts=PTS-STARTPTS+{a:.3f}/TB[i{k}]"); pos = "0:0"
    elif segs == "pip":  # the seller's terminal streaming in a corner while the site plays
        args += ["-stream_loop", "-1", "-ss", f"{T0 + 0.5 + (a - slot['Intro problem'][0]):.3f}", "-i", src]
        fl.append(f"[{k}:v]fps={FPS},{TCROP},scale=600:-2,pad=iw+4:ih+4:2:2:color={INK},trim=0:{dur:.3f},setpts=PTS-STARTPTS+{a:.3f}/TB[i{k}]"); pos = "1280:560"
    else:
        args += ["-i", src]
        parts = "".join(f"[{k}:v]trim={s0}:{e0},setpts=PTS-STARTPTS,fps={FPS},{CROP[cr]},scale=1800:920:force_original_aspect_ratio=decrease,"
                        f"pad=iw+4:ih+4:2:2:color={INK},pad=1920:1080:(1920-iw)/2:40:color={PAPER},setsar=1[s{k}_{j}];" for j, (s0, e0, cr) in enumerate(segs))
        fl.append(parts + "".join(f"[s{k}_{j}]" for j in range(len(segs))) + f"concat=n={len(segs)}:v=1:a=0,"
                  f"tpad=stop_mode=clone:stop_duration=30,trim=0:{dur:.3f},format=yuv420p{c},setpts=PTS-STARTPTS+{a:.3f}/TB[i{k}]"); pos = "0:0"
    fl.append(f"[{last}][i{k}]overlay={pos}:eof_action=pass:enable='between(t,{a:.3f},{a + dur - 0.001:.3f})'[o{k}]")
    last, k = f"o{k}", k + 1
video = f"{W}/video.mp4"
run(args + ["-filter_complex", ";".join(fl), "-map", f"[{last}]", "-c:v", "libx264", "-preset", "fast", "-crf", "10", "-r", str(FPS),
            "-t", f"{total:.3f}", video])

# 4. voice at its slots, no music, loudnorm -16 LUFS
mix = f"{W}/mix.wav"
a2 = ["ffmpeg", "-v", "error", "-y"]; f2 = []
for i, (c, s) in enumerate(zip(clips, starts)):
    a2 += ["-i", c]; ms = int(s * 1000)
    f2.append(f"[{i}:a]adelay={ms}|{ms},aformat=channel_layouts=stereo[a{i}]")
f2.append("".join(f"[a{i}]" for i in range(len(clips))) + f"amix=inputs={len(clips)}:normalize=0,apad,atrim=0:{total:.3f}[m]")
run(a2 + ["-filter_complex", ";".join(f2), "-map", "[m]", "-ar", "48000", mix])
for i in range(len(starts) - 1): assert starts[i] + speech[i] <= starts[i + 1], f"lines {i} and {i + 1} overlap"
meas = json.loads(re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", err(["ffmpeg", "-i", mix, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"])).group(0))
ln = (f"loudnorm=I=-16:TP=-1.5:LRA=11:measured_I={meas['input_i']}:measured_TP={meas['input_tp']}:measured_LRA={meas['input_lra']}:"
      f"measured_thresh={meas['input_thresh']}:offset={meas['target_offset']}:linear=true")
# the 1080p upload: two-pass to about 36 MB, never over 40 MB (ETHGlobal upload limits)
vk = int(36 * 8 * 1024 / total - 128); p1 = f"{W}/x264full"
for _ in range(3):
    common = ["-c:v", "libx264", "-preset", "slow", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-b:v", f"{vk}k", "-passlogfile", p1]
    run(["ffmpeg", "-v", "error", "-y", "-i", video] + common + ["-pass", "1", "-an", "-f", "mp4", os.devnull])
    run(["ffmpeg", "-v", "error", "-y", "-i", video, "-i", mix, "-map", "0:v", "-map", "1:a"] + common +
        ["-pass", "2", "-af", ln + ",aresample=48000", "-c:a", "aac", "-b:a", "128k", "-t", f"{total:.3f}", "-movflags", "+faststart", OUT])
    if os.path.getsize(OUT) < 40e6: break
    vk = int(vk * 36e6 / os.path.getsize(OUT))
got = duration(OUT); assert got < 240, got

small = OUT[:-4] + "-720p.mp4"; kbps = int((9.2 * 8000) / total - 96); p = f"{W}/x264pass"
for _ in range(4):
    common = ["-vf", "scale=1280:720:flags=lanczos", "-c:v", "libx264", "-preset", "slow", "-tune", "stillimage", "-b:v", f"{kbps}k", "-passlogfile", p]
    run(["ffmpeg", "-v", "error", "-y", "-i", OUT] + common + ["-pass", "1", "-an", "-f", "mp4", os.devnull])
    run(["ffmpeg", "-v", "error", "-y", "-i", OUT] + common + ["-pass", "2", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", small])
    if os.path.getsize(small) < 9.8e6: break
    kbps = int(kbps * 9.3e6 / os.path.getsize(small))
json.dump([[round(s, 2), l, t] for s, (l, t) in zip(starts, lines)], open(f"{W}/timeline.json", "w"), indent=1, ensure_ascii=False)
print(f"{OUT}: {got:.2f} s, {os.path.getsize(OUT) / 1e6:.1f} MB at {vk}k video; speech {sum(speech):.1f} s; {small}: {os.path.getsize(small) / 1e6:.1f} MB")
print("held:", [(round(t, 1), round(d, 1)) for kk, t, d in ops if kk == "hold"])
