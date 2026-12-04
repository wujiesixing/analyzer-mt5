"""Build the desktop bridge and the two launchers for MT5 Wine installations."""

import argparse
import io
import json
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from importlib.metadata import distribution
from os import pathsep
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BRIDGE = ROOT / "bridge"
LOGO = ROOT / "public" / "brand" / "mark.png"
sys.path.insert(0, str(BRIDGE))

from bridge_release import VERSION, package_names, remove_previous_packages


PACKAGES = package_names(VERSION)
WINDOWS = PACKAGES["windows"]
MAC = PACKAGES["mac"]
LINUX = PACKAGES["linux"]

WINE_GUIDE = """Trade Bridge

On macOS, open TradeBridge.command. On Linux, run TradeBridge.desktop.
You can also run TradeBridge.sh as a program from the Linux file manager.
The launcher uses the Wine prefix of an existing MT5 installation.
Custom Wine setups can specify WINEPREFIX and TRADE_BRIDGE_WINE.
Choose terminal64.exe, confirm the website address, and start the bridge.
Enter the pairing code in the Local MT5 panel on the website.
Use Exit in the tray menu to stop the bridge.
"""


def write_licenses(target):
    licenses = []
    for name in ("MetaTrader5", "comtypes", "numpy", "Pillow", "pystray", "pyinstaller"):
        package = distribution(name)
        for item in package.files or []:
            if item.name.lower().startswith(("license", "copying", "notice")):
                source = package.locate_file(item)
                if source.is_file():
                    licenses.append((f"{name} {package.version} / {item}", source))
    python_home = Path(sys.base_prefix)
    for name in ("LICENSE.txt", "LICENSE"):
        license_file = python_home / name
        if license_file.is_file():
            licenses.append(("Python / " + name, license_file))
    for license_file in (python_home / "tcl").glob("*/license.terms"):
        licenses.append((str(license_file.relative_to(python_home)), license_file))

    target.write_text(
        "\n\n".join(f"{label}\n\n{source.read_text(encoding='utf-8', errors='replace')}"
                    for label, source in licenses),
        encoding="utf-8",
    )


def build_executable(build, profile):
    notices = build / "third-party-notices.txt"
    preferences = build / "build-profile.txt"
    preferences.write_text(profile, encoding="ascii")
    icon = build / "TradeBridge.ico"
    with Image.open(LOGO) as image:
        image.save(icon, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    write_licenses(notices)
    subprocess.run(
        [sys.executable, "-c", "from comtypes.client import GetModule; GetModule('UIAutomationCore.dll')"],
        check=True,
    )
    subprocess.run(
        [sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile", "--windowed",
         "--noupx", "--name", "TradeBridge", "--icon", str(icon), "--paths", str(ROOT / "public"),
         "--add-data", str(notices) + pathsep + ".", "--collect-all", "MetaTrader5",
         "--add-data", str(preferences) + pathsep + ".",
         "--add-data", str(LOGO) + pathsep + ".",
         "--hidden-import", "numpy",
         "--hidden-import", "pystray._win32",
         "--hidden-import", "comtypes.gen.UIAutomationClient",
         "--distpath", str(build / "dist"), "--workpath", str(build / "build"),
         "--specpath", str(build), str(BRIDGE / "desktop.py")],
        check=True,
    )
    return build / "dist" / "TradeBridge.exe"


def write_mac(path, files):
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for name, data, mode in files:
            entry = zipfile.ZipInfo(f"TradeBridge/{name}")
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=1)


def write_linux(path, files):
    with tarfile.open(path, "w:gz", compresslevel=1) as archive:
        for name, data, mode in files:
            entry = tarfile.TarInfo(f"TradeBridge/{name}")
            entry.size = len(data)
            entry.mode = mode
            archive.addfile(entry, io.BytesIO(data))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "public" / "bridge-downloads")
    parser.add_argument("--profile", choices=("development", "production"), default="development")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.maxsize <= 2**32:
        parser.error("Build these packages with 64-bit Windows Python.")
    target = args.output.resolve()
    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="trade-bridge-build-") as temp:
        build = Path(temp)
        executable = build_executable(build, args.profile)
        launcher = (BRIDGE / "wine-launcher.sh").read_text(encoding="utf-8").encode("utf-8")
        desktop = (BRIDGE / "TradeBridge.desktop").read_text(encoding="utf-8").encode("utf-8")
        shared = [("TradeBridge.exe", executable.read_bytes(), 0o644),
                  ("README.txt", WINE_GUIDE.encode("utf-8"), 0o644)]
        write_mac(build / MAC, shared + [("TradeBridge.command", launcher, 0o755)])
        write_linux(build / LINUX, shared + [("TradeBridge.sh", launcher, 0o755),
                                           ("TradeBridge.desktop", desktop, 0o755)])
        script = build / "trade_bridge.py"
        desktop_script = (ROOT / "public" / "trade_bridge.py").read_text(encoding="utf-8")
        if args.profile == "production":
            desktop_script = desktop_script.replace("DEFAULT_PAGE = DEVELOPMENT_PAGE", "DEFAULT_PAGE = PRODUCTION_PAGE")
        script.write_text(desktop_script, encoding="utf-8")
        for source, name in ((executable, WINDOWS), (build / MAC, MAC), (build / LINUX, LINUX), (script, script.name)):
            temporary = target / (name + ".tmp")
            shutil.copyfile(source, temporary)
            temporary.replace(target / name)
        manifest = target / "manifest.json"
        temporary = manifest.with_suffix(".tmp")
        temporary.write_text(json.dumps({"version": VERSION, **PACKAGES}), encoding="utf-8")
        temporary.replace(manifest)
        remove_previous_packages(target)
    for name in (WINDOWS, MAC, LINUX):
        print(f"{name} {(target / name).stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
