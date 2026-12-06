"""restyle-term.py PAGE.html EXHIBIT: re-dresses a make-term.py player for the Public Plan look: a paper page with the
terminal as a framed inset (light theme), a serif filing header, and the cut notice as a lower-left sentence-case caption."""
import re, sys
p, exhibit = sys.argv[1], sys.argv[2]
h = open(p).read()
css = """<style>
html,body{margin:0;height:100%;background:#f3efe4;color:#1b1a17}
body{background-image:linear-gradient(#e7e1d2 1px,transparent 1px);background-size:100% 34px}
.wrap{position:absolute;left:70px;right:70px;top:44px;bottom:70px;display:flex;flex-direction:column;gap:14px}
.bar{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #1b1a17;padding-bottom:10px}
.bar b{font:600 30px/1.1 Georgia,'New York',serif;color:#1b1a17}
.bar span{font:italic 16px/1.2 Georgia,serif;color:#5a554b}
#p{flex:1;border:1px solid #1b1a17;box-shadow:8px 8px 0 #e0218a;background:#fdf6e3;padding:8px}
.ap-wrapper .ap-player{--term-color-background:#fdf6e3}
.ap-overlay-start,.ap-overlay-loading{display:none!important}
#cut{display:none!important;position:absolute;z-index:6;left:70px;bottom:22px;background:none;color:#1b1a17;font:italic 17px/1 Georgia,serif;padding:0;opacity:0;transition:none}
</style>"""
h = re.sub(r"<style>.*?</style>", css, h, count=1, flags=re.S)
h = h.replace("theme: 'monokai'", "theme: 'solarized-light'").replace("terminalFontSize: '15px'", "terminalFontSize: '16px'")
h = re.sub(r"<b>(.*?)</b>", lambda m: f"<b>{exhibit}</b>", h, count=1)
h = h.replace("badge.textContent = `cut: ${cuts[k][1]} s of waiting`", "badge.textContent = `Cut: ${cuts[k][1]} s of waiting`")
assert "solarized-light" in h and "Georgia" in h
open(p, "w").write(h)
