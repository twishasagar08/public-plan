"""make-master.py TAKE_DIR LINES.json: turn the timestamped screencast frames into a 30 fps master and copy the take's
cue log to the durable folder (edit.HOME), so the voiced build still works after the temp folder is cleared."""
import bisect, json, os, shutil, subprocess, sys
from edit import FPS, HOME
take, lines = sys.argv[1], sys.argv[2]
frames = json.load(open(f"{take}/frames.json"))
times = [t for _, t in frames]
seq = f"{take}/seq"; os.makedirs(seq, exist_ok=True)
for n in os.listdir(seq): os.unlink(f"{seq}/{n}")
for i in range(int(times[-1] * FPS)):
    os.symlink(frames[max(0, bisect.bisect_right(times, i / FPS) - 1)][0], f"{seq}/{i:06d}.jpg")
os.makedirs(HOME, exist_ok=True)
subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS), "-i", f"{seq}/%06d.jpg",
                "-vf", "scale=1920:1080:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "16",
                "-g", str(FPS), "-movflags", "+faststart", f"{HOME}/master.mp4"], check=True)
for f in ["cues.json", "pauses.json", "facts-site.json"]: shutil.copy(f"{take}/{f}", f"{HOME}/{f}")
shutil.copy(lines, f"{HOME}/lines-src.json")
print("master", f"{HOME}/master.mp4", f"{times[-1]:.1f} s")
