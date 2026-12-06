from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import sys

source = Path(sys.argv[1]).resolve()
target = Path(sys.argv[2]).resolve()
archive_root = sys.argv[3] if len(sys.argv) > 3 else source.name
with ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=4, allowZip64=True) as archive:
    for path in sorted(source.rglob("*")):
        if path.is_file():
            archive.write(path, archive_root + "/" + path.relative_to(source).as_posix())
    if len(sys.argv) > 4:
        readme = Path(sys.argv[4]).resolve()
        archive.write(readme, archive_root + "/" + readme.name)
with ZipFile(target) as verify:
    failure = verify.testzip()
    if failure:
        raise ValueError(f"CRC error: {failure}")
print(target, target.stat().st_size)
