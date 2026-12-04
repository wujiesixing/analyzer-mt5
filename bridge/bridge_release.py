"""Published version and download metadata for the desktop bridge."""

import json
import re
from http.client import HTTPException
from urllib.request import Request, urlopen

VERSION = "1.4.0"
MANIFEST_LIMIT = 16_384
WINDOWS_PACKAGE = re.compile(r"TradeBridge-Windows-x64(?:-([0-9]+\.[0-9]+(?:\.[0-9]+)?))?\.exe")


def package_names(version):
    return {
        "windows": f"TradeBridge-Windows-x64-{version}.exe",
        "mac": "TradeBridge-macOS-Wine.zip",
        "linux": "TradeBridge-Linux-Wine.tar.gz",
    }


def version_parts(version):
    if isinstance(version, str) and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){1,2}", version):
        parts = tuple(map(int, version.split(".")))
        return parts if len(parts) == 3 else (*parts, 0)
    return None


def remove_previous_packages(directory):
    current = version_parts(VERSION)
    for path in directory.glob("TradeBridge-Windows-x64*.exe"):
        match = WINDOWS_PACKAGE.fullmatch(path.name)
        if match and path.is_file():
            packaged = version_parts(match.group(1)) if match.group(1) else (0, 0, 0)
            if packaged is not None and packaged < current:
                path.unlink(missing_ok=True)


def check_for_update(download_base, host):
    manifest_url = download_base + "manifest.json"
    request = Request(manifest_url, headers={"Accept": "application/json", "Cache-Control": "no-cache"})
    try:
        with urlopen(request, timeout=5) as response:
            if response.geturl() != manifest_url:
                return None
            body = response.read(MANIFEST_LIMIT + 1)
        if len(body) > MANIFEST_LIMIT:
            return None
        manifest = json.loads(body)
    except (OSError, HTTPException, ValueError):
        return None

    if not isinstance(manifest, dict):
        return None
    version = manifest.get("version")
    published = version_parts(version)
    if published is None or published <= version_parts(VERSION):
        return None

    platform = {"Darwin": "mac", "Linux": "linux"}.get(host, "windows")
    filename = package_names(version)[platform]
    if manifest.get(platform) == filename:
        return version, download_base + filename
    return None
