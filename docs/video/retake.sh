#!/bin/zsh
# One command: re-record the whole take (live site + the recorded terminal runs), then rebuild the master, the silent
# rough cut, lines.json, read-along.html and the contact sheets. Use it after a site change, e.g. the Governed account panel.
#   zsh docs/video/retake.sh            (about 7 minutes; opens a Chromium window)
set -e
export PATH=$HOME/.nvm/versions/node/v22.23.5/bin:/opt/homebrew/bin:$PATH
V=${0:A:h}; H=$HOME/projects/.cache/public-plan-video
W=${TAKE_DIR:-$H/take}
cd $V
python3 -c "
import json; from spoken import seconds
L = json.load(open('lines-draft.json'))
json.dump([round(max(len(t) / 14.5, seconds(t)) + 1.0, 2) for _, t in L], open('lines-draft.est.json', 'w'))"
cp record.mjs $H/pw/record.mjs
(cd $H/pw && node record.mjs $W $V/lines-draft.json $H/term)
python3 make-master.py $W lines-draft.json
python3 rough-cut.py
python3 make-readalong.py
python3 contact-sheet.py $V/rough-cut-silent.mp4 $V/lines.json $W/sheet
rm -rf $W/f $W/seq   # frames are in the master now; keep the disk free
echo "done: $V/rough-cut-silent.mp4, $V/lines.json, $V/read-along.html, sheets in $W/sheet"
