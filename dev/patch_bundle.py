"""Patch the compiled site bundle for clean addresses. Every replacement must match exactly the expected number of times."""
import sys, re, pathlib, hashlib

root = pathlib.Path(sys.argv[1])            # release folder
shim = pathlib.Path(sys.argv[2]).read_text()
assets = root / 'dist' / 'assets'
src = next(assets.glob('site-*.js'))
js = src.read_text()

def sub(old, new, count):
    global js
    n = js.count(old)
    if n != count:
        sys.exit(f'STOP: expected {count} x {old!r}, found {n}')
    js = js.replace(old, new)

# 1. Locale switch: was location.hash = "#/<locale>/<page>"
sub('location.hash="#/"+f+"/"+M.segs.join("/")', '__go("/"+f+"/"+M.segs.join("/"))', 1)
# 2. Start-up: address without a region gets the visitor's region (was location.replace("#/..."))
sub('location.replace("#/"+d.code+"/"+t.segs.join("/")+(location.hash.includes("?")?"?"+location.hash.split("?")[1]:""))',
    '__go("/"+d.code+"/"+t.segs.join("/")+location.search,1)', 1)
# 3. Site links: "/<locale>/<page>" instead of "#/<locale>/<page>"
sub('m="#/"+o+(t.startsWith("/")', 'm="/"+o+(t.startsWith("/")', 1)
# 4. Every remaining read of the route goes through __vh()
left = js.count('location.hash')
js = js.replace('location.hash', '__vh()')
if '__vh()=' in js:
    sys.exit('STOP: an assignment to location.hash is left')
if '"#/"' in js:
    sys.exit('STOP: a "#/" link is left')

out = shim + '\n' + js
name = 'site-' + hashlib.sha256(out.encode()).hexdigest()[:8] + '.js'
(assets / name).write_text(out)
src.unlink()
idx = root / 'dist' / 'index.html'
html = idx.read_text()
if html.count(src.name) != 1:
    sys.exit('STOP: index.html does not reference ' + src.name + ' once')
idx.write_text(html.replace(src.name, name))
print(f'patched {src.name} -> {name}; route reads rewritten: {left}')
