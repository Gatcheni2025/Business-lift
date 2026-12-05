"""Build the directory source kit. Production data and operator notices stay private."""
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parents[1]
service = root / 'services/teyza-places-v34'
files = [root / 'firebase.teyza-places-v34.json', root / 'VERIFY-PLACES.ps1',
         root / 'scripts/teyza_directory_gate.py', root / 'docs/TEYZA_OPEN_DIRECTORY_20261204.md']
files.extend(service / name for name in (
    'index.js', 'open-directory.js', 'open-directory-schema.sql', 'open-directory.test.js',
    'places.js', 'places.test.js', 'package.json', 'package-lock.json', 'verify-package.cjs', 'DEPLOY.md'))
target = root / 'TEYZA_OPEN_DIRECTORY_SOURCE.zip'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for file in files:
        archive.write(file, file.relative_to(root).as_posix())
with zipfile.ZipFile(target) as archive:
    assert archive.testzip() is None and len(archive.namelist()) == len(files)
print(target.name)
