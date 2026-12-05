"""make-readalong.py: builds read-along.html from lines.json (lines embedded, so it opens straight from disk)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edit import LEAD, MIN_GAP, MIN_TAIL, TARGET
here = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(f"{here}/lines.json"))
speech = sum(l["est"] for l in L)
html = r"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Public Plan · read-along</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#0b0c10;--ink:#eef0f5;--dim:#6b7283;--line:#23262f;--brass:#f5c26b;--pink:#ff3fa4}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(320px,.75fr);gap:28px;padding:24px 28px;max-width:1600px;margin:auto}
h1{font-size:15px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);margin:0 0 14px}
video{width:100%;border-radius:8px;background:#000;border:1px solid var(--line)}
.bar{display:flex;gap:10px;align-items:center;margin:14px 0}
button{background:var(--brass);color:#111;border:0;border-radius:6px;padding:10px 16px;font-weight:700;font-size:15px;cursor:pointer}
button.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
#clock{margin-left:auto;font:600 15px ui-monospace,Menlo,monospace;color:var(--dim)}
#now{font-size:34px;line-height:1.35;font-weight:600;min-height:4.2em;margin:18px 0 10px}
#now small{display:block;font:600 13px ui-monospace,Menlo,monospace;color:var(--brass);letter-spacing:.08em;margin-bottom:8px}
#next{font-size:21px;line-height:1.45;color:var(--dim);min-height:3em}
#next small{display:block;font:600 12px ui-monospace,Menlo,monospace;letter-spacing:.08em;margin-bottom:4px}
#meter{height:4px;background:var(--line);border-radius:2px;overflow:hidden;margin-top:8px}#meter i{display:block;height:100%;width:0;background:var(--brass)}
#count{position:fixed;inset:0;display:none;place-items:center;font-size:160px;font-weight:800;background:rgba(0,0,0,.7)}
aside{border-left:1px solid var(--line);padding-left:24px}
aside h2{font-size:18px;margin:0 0 10px}
ol.check{padding-left:20px;margin:0 0 22px}ol.check li{margin:6px 0}
code{background:#16181f;padding:1px 6px;border-radius:4px;font-size:14px}
ol.all{padding-left:24px;font-size:14px;color:var(--dim);max-height:46vh;overflow:auto;margin:0}
ol.all li{margin:6px 0}ol.all li.on{color:var(--ink)}ol.all b{font:600 12px ui-monospace,Menlo,monospace;color:var(--dim)}
.note{font-size:14px;color:var(--dim)}
</style>
<main>
<section>
  <h1>Public Plan · demo voice-over · read-along</h1>
  <video id="v" src="rough-cut-silent.mp4" preload="auto" muted playsinline></video>
  <div class="bar">
    <button id="go">Start with 3-2-1</button>
    <button class="ghost" id="pause">Pause</button>
    <button class="ghost" id="back">Back 5 s</button>
    <span id="clock">0:00</span>
  </div>
  <div id="meter"><i></i></div>
  <div id="now"><small>READ THIS</small>Press Start. Read each line when it appears here.</div>
  <div id="next"></div>
</section>
<aside>
  <h2>Record this</h2>
  <ol class="check">
    <li>Use the Mac's built-in microphone. Sit about 30 cm from the laptop.</li>
    <li>A quiet room: windows shut, fan and AC off, phone on silent.</li>
    <li>Open QuickTime Player → File → <b>New Audio Recording</b>. Check the microphone in the menu next to the record button.</li>
    <li>Wear headphones or keep this page muted, so only your voice is recorded.</li>
    <li>Press record in QuickTime, then press <b>Start</b> here.</li>
    <li>Record <b>one continuous take</b>: read each line as it appears, at a normal speaking pace, in your own voice.</li>
    <li>Leave a <b>1-second pause between lines</b>. That pause is how the build splits the lines, so don't skip it.</li>
    <li>If you trip over a line, pause, then read the whole line again. Re-recording the whole take is better if it happens more than twice.</li>
    <li>Stop, then save it as <code>~/Desktop/public-plan-voice.m4a</code> (File → Save, name <code>public-plan-voice</code>, Desktop).</li>
    <li>Tell Claude it is saved. The build, <code>python3 docs/video/build-voice.py ~/Desktop/public-plan-voice.m4a</code>, does the rest.</li>
  </ol>
  <p class="note">Expected voice file: about __LEN__ if you read along with the video (__N__ lines, about __SP__ s of speech plus the pauses). The finished video is always exactly 3:59.5: the build measures each line and spreads the remaining time evenly over the pauses. Only your speech counts: it must total under __MAXSP__ s, so read at a normal pace and don't stretch the lines.</p>
  <h2>All lines</h2>
  <ol class="all" id="all"></ol>
</aside>
</main>
<div id="count"></div>
<script>
const L = __LINES__;
const v = document.getElementById('v'), now = document.getElementById('now'), next = document.getElementById('next');
const all = document.getElementById('all'), clock = document.getElementById('clock'), meter = document.querySelector('#meter i');
all.innerHTML = L.map(l => `<li><b>${fmt(l.cue)}</b> ${l.text}</li>`).join('');
function fmt(s) { s = Math.max(0, s); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }
let cur = -2;
function tick() {
  const t = v.currentTime;
  let i = -1; for (let k = 0; k < L.length; k++) if (t >= L[k].cue - 0.15) i = k;
  clock.textContent = fmt(t) + ' / ' + fmt(v.duration || 0);
  if (i >= 0) { const p = Math.min(1, (t - L[i].cue) / L[i].est); meter.style.width = (p * 100) + '%'; }
  if (i !== cur) {
    cur = i;
    now.innerHTML = i < 0 ? '<small>GET READY</small>' + L[0].text : `<small>LINE ${i + 1} OF ${L.length} · ${L[i].scene.toUpperCase()}</small>` + L[i].text;
    const n = L[i + 1];
    next.innerHTML = n ? `<small>NEXT</small>${n.text}` : '<small>LAST LINE</small>Stop recording after this line and save the file.';
    [...all.children].forEach((li, k) => li.classList.toggle('on', k === i));
    all.children[Math.max(0, i)]?.scrollIntoView({ block: 'nearest' });
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
document.getElementById('go').onclick = async () => {
  const c = document.getElementById('count'); c.style.display = 'grid';
  v.currentTime = 0;
  for (const s of ['3', '2', '1']) { c.textContent = s; await new Promise(r => setTimeout(r, 1000)); }
  c.style.display = 'none'; v.play();
};
document.getElementById('pause').onclick = () => (v.paused ? v.play() : v.pause());
document.getElementById('back').onclick = () => { v.currentTime = Math.max(0, v.currentTime - 5); };
addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); v.paused ? v.play() : v.pause(); } });
</script></html>"""
total = TARGET
html = (html.replace("__LINES__", json.dumps(L, ensure_ascii=False)).replace("__N__", str(len(L)))
        .replace("__SP__", str(round(speech))).replace("__MAXSP__", str(int(TARGET - len(L) * LEAD - (len(L) - 1) * MIN_GAP - MIN_TAIL))).replace("__LEN__", f"{int(total // 60)}:{int(total % 60):02d}"))
open(f"{here}/read-along.html", "w").write(html)
print("read-along.html", len(L), "lines; expected voice", f"{int(total // 60)}:{int(total % 60):02d}")
