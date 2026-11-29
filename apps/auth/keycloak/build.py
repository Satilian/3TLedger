from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


source = Path(__file__).resolve().parent / "src"
with ZipFile(sys.argv[1], "w") as archive:
    for file in sorted(source.rglob("*")):
        if not file.is_file():
            continue
        entry = ZipInfo(file.relative_to(source).as_posix())
        archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED)
