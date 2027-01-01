from hashlib import sha256
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
paths = subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split(chr(0))
rows = []
for name in sorted(paths):
    if name and name != 'SHA256SUMS':
        rows.append(sha256((root/name).read_bytes()).hexdigest()+'  '+name)
(root/'SHA256SUMS').write_bytes(('\n'.join(rows)+'\n').encode('utf8'))
