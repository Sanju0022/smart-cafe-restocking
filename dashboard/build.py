"""Builds smart_cafe_restock.html: one self-contained file (charts library, fonts, data and code inlined, works offline)."""
import json, csv, base64, os
HERE = os.path.dirname(os.path.abspath(__file__))
NPM = os.environ.get("NPM_DIR", "/tmp/claude-0/-home-claude/2efe46f1-08c5-5d24-b85e-aec0aa3e95cf/scratchpad/npm/node_modules")
DATA = os.path.join(HERE, "..", "data")
t = open(os.path.join(HERE, "template.html")).read()
eng = open(os.path.join(HERE, "engine.js")).read(); app = open(os.path.join(HERE, "app.js")).read()
chart = open(os.path.join(NPM, "chart.js/dist/chart.umd.js")).read()
fonts = [("Young Serif", 400, "@fontsource/young-serif/files/young-serif-latin-400-normal.woff2")] + \
        [("Figtree", w, f"@fontsource/figtree/files/figtree-latin-{w}-normal.woff2") for w in (400, 500, 600, 700)] + \
        [("IBM Plex Mono", w, f"@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-{w}-normal.woff2") for w in (400, 500)]
ff = "\n".join(f'@font-face {{ font-family: "{n}"; font-style: normal; font-weight: {w}; font-display: swap; src: url(data:font/woff2;base64,{base64.b64encode(open(os.path.join(NPM, p), "rb").read()).decode()}) format("woff2"); }}' for n, w, p in fonts)
csv_text = open(os.path.join(DATA, "daily_sales.csv")).read()
prof = {}
for r in csv.DictReader(open(os.path.join(DATA, "hourly_profile.csv"))):
    p = prof.setdefault(r['item'], {'normal': [], 'ramadan': []})
    p['normal'].append(float(r['share_normal'])); p['ramadan'].append(float(r['share_ramadan']))
data = {'csv': csv_text, 'profiles': prof, 'lab': json.load(open(os.path.join(HERE, 'lab_ablation.json')))}
dj = json.dumps(data, separators=(',', ':')).replace('</', '<\\/')
for name, s in (("engine", eng), ("app", app), ("chart", chart)):
    assert '</script' not in s.lower(), name
out = t.replace('/*__FONTS__*/', ff).replace('/*__CHART__*/', chart).replace('/*__ENGINE__*/', eng).replace('/*__DATA__*/', dj).replace('/*__APP__*/', app)
open(os.path.join(HERE, 'smart_cafe_restock.html'), 'w').write(out)
# a double-click version: wrapped in a full document
doc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>' + out + '</body></html>'
open(os.path.join(HERE, 'smart_cafe_restock_offline.html'), 'w').write(doc)
print(len(out) // 1024, 'KB')
