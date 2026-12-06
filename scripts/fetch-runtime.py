import hashlib
import io
import json
import pathlib
import urllib.request
import zipfile

dest = pathlib.Path(__file__).resolve().parents[1] / "runtime"
manifest = json.loads((dest / "manifest.json").read_text(encoding="utf-8"))

def install(entry, wanted):
    with urllib.request.urlopen(entry["url"], timeout=140) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise ValueError(f"SHA-256 mismatch for {entry['url']}")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for original, target in wanted.items():
            source = next(n for n in archive.namelist() if n.split("/")[-1] == original)
            (dest / target).write_bytes(archive.read(source))

install(manifest["go2rtc"], {"go2rtc_windows_amd64.exe": "go2rtc.exe"})
install(manifest["ffmpeg"], {"ffmpeg.exe": "ffmpeg.exe", "ffprobe.exe": "ffprobe.exe", "LICENSE.txt": "ffmpeg-LICENSE.txt"})
print("Runtime restored from verified ZIP archives")
