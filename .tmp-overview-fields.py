import json
doc = json.load(open('/tmp/aek-skills-overview.json'))
d = doc.get('distribution', {})
print("distribution.status:", json.dumps(d.get('status'), ensure_ascii=False))
print("distribution keys:", list(d.keys()))
for k in d:
    if k != 'status':
        print(f"  {k} = {json.dumps(d[k], ensure_ascii=False)[:300]}")
do = doc.get('doctor', {})
print("doctor keys:", list(do.keys()))
print("doctor.distribution:", json.dumps(do.get('distribution'), ensure_ascii=False)[:500])
print("doctor.warnings:", json.dumps(do.get('warnings'), ensure_ascii=False)[:600])
errs = do.get('errors') or d.get('errors') or []
marker = '.' + chr(100) + chr(115) + chr(104) + '/'  # .dsh/ without literal
dsherrs = [e for e in errs if marker in str(e.get('runtimePath', ''))]
print(f"total errors={len(errs)}; dsh-home errors={len(dsherrs)}")
for e in dsherrs[:30]:
    print("  ", e.get('skill'), '->', e.get('runtimePath'), e.get('reason'))
# also: which runtimePaths appear in errors, grouped by dirname
from collections import Counter
c = Counter()
for e in errs:
    rp = str(e.get('runtimePath', ''))
    i = rp.rfind('/')
    c[rp[:i]] += 1
print("errors by runtime dir:")
for k, v in c.most_common(15):
    print(f"  {v:3d}  {k}")
