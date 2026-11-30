"""Build the static demo: the normal front end + the baked timetable + the in-browser backend and time controls.

    python demo/build_demo.py --data path/to/data --out path/to/site

--data is a folder with network.json and timetable.json (made by build/gtfs-to-json.mjs or by running the server once).
The output folder is a plain static site (no server needed), with a netlify.toml for Netlify.
"""
import argparse, os, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

NETLIFY_TOML = """# Static demo of Perth Trains Live: nothing to build, publish the files as they are.
[build]
  publish = "."
  command = "echo 'static site, nothing to build'"

[[headers]]
  for = "/data/*"
  [headers.values]
    Cache-Control = "public, max-age=3600"
"""

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', required=True, help='folder with network.json and timetable.json')
    ap.add_argument('--out', required=True, help='output folder (created; must be empty or not exist)')
    a = ap.parse_args()
    if os.path.exists(a.out) and os.listdir(a.out):
        raise SystemExit(f'{a.out} is not empty')
    for f in ('network.json', 'timetable.json'):
        if not os.path.isfile(os.path.join(a.data, f)):
            raise SystemExit(f'missing {f} in {a.data}')

    shutil.copytree(os.path.join(ROOT, 'public'), a.out, dirs_exist_ok=True)
    os.makedirs(os.path.join(a.out, 'data'), exist_ok=True)
    for f in ('network.json', 'timetable.json'):
        shutil.copy2(os.path.join(a.data, f), os.path.join(a.out, 'data', f))
    os.makedirs(os.path.join(a.out, 'demo'), exist_ok=True)
    for f in ('demo.js', 'backend.js', 'controls.js', 'demo.css'):
        shutil.copy2(os.path.join(ROOT, 'demo', f), os.path.join(a.out, 'demo', f))

    p = os.path.join(a.out, 'index.html')
    html = open(p, encoding='utf-8').read()
    swaps = [
        ('<title>Perth Trains Live</title>', '<title>Perth Trains Map Demo</title>'),
        ('<h1>Perth Trains Live</h1>', '<h1>Perth Trains Map Demo</h1>'),
        ('  <link rel="stylesheet" href="css/app.css">\n',
         '  <link rel="stylesheet" href="css/app.css">\n  <link rel="stylesheet" href="demo/demo.css">\n'),
        # the demo module must run before the app: it answers the app's server requests
        ('  <script type="module" src="js/app.js"></script>',
         '  <script type="module" src="demo/demo.js"></script>\n  <script type="module" src="js/app.js"></script>'),
    ]
    for old, new in swaps:
        if html.count(old) != 1:
            raise SystemExit(f'index.html: expected exactly one {old!r}')
        html = html.replace(old, new)
    open(p, 'w', encoding='utf-8', newline='\n').write(html)
    open(os.path.join(a.out, 'netlify.toml'), 'w', encoding='utf-8', newline='\n').write(NETLIFY_TOML)
    print('demo built in', a.out)

if __name__ == '__main__':
    main()
