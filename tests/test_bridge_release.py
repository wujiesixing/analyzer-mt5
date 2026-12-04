import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

from bridge.bridge_release import VERSION, check_for_update, package_names, remove_previous_packages


DOWNLOAD_BASE = "https://test.example/bridge-downloads/"
major, minor, _ = map(int, VERSION.split("."))
NEWER_VERSION = f"{major}.{minor + 10}.0"


class BridgeReleaseTests(unittest.TestCase):
    def response(self, manifest, url=DOWNLOAD_BASE + "manifest.json"):
        stream = io.BytesIO(json.dumps(manifest).encode("utf-8"))
        stream.geturl = lambda: url
        return stream

    @patch("bridge.bridge_release.urlopen")
    def test_newer_version_uses_validated_package_for_each_desktop(self, open_url):
        manifest = {"version": NEWER_VERSION, **package_names(NEWER_VERSION)}
        for host, platform in ((None, "windows"), ("Darwin", "mac"), ("Linux", "linux")):
            with self.subTest(host=host):
                open_url.return_value = self.response(manifest)
                self.assertEqual(check_for_update(DOWNLOAD_BASE, host), (NEWER_VERSION, DOWNLOAD_BASE + manifest[platform]))
                request = open_url.call_args.args[0]
                self.assertEqual(request.full_url, DOWNLOAD_BASE + "manifest.json")
                self.assertEqual(request.get_method(), "GET")
                self.assertIsNone(request.data)

    @patch("bridge.bridge_release.urlopen")
    def test_current_or_older_versions_do_not_offer_a_download(self, open_url):
        for version in (VERSION, "1.3.1"):
            open_url.return_value = self.response({"version": version, **package_names(version)})
            self.assertIsNone(check_for_update(DOWNLOAD_BASE, None))

    @patch("bridge.bridge_release.urlopen")
    def test_corrupt_or_redirected_manifests_and_offline_checks_are_ignored(self, open_url):
        manifest = {"version": NEWER_VERSION, **package_names(NEWER_VERSION)}
        open_url.return_value = self.response({**manifest, "windows": "my-backup.exe"})
        self.assertIsNone(check_for_update(DOWNLOAD_BASE, None))
        open_url.return_value = self.response(manifest, "https://other.example/manifest.json")
        self.assertIsNone(check_for_update(DOWNLOAD_BASE, None))
        open_url.side_effect = URLError("offline")
        self.assertIsNone(check_for_update(DOWNLOAD_BASE, None))

    def test_cleanup_only_removes_older_windows_outputs(self):
        keep = {*package_names(VERSION).values(), package_names(NEWER_VERSION)["windows"], "my-backup.exe", "manifest.json"}
        old = {"TradeBridge-Windows-x64.exe", "TradeBridge-Windows-x64-1.1.exe", "TradeBridge-Windows-x64-1.3.1.exe"}
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory)
            for filename in keep | old:
                (target / filename).touch()
            remove_previous_packages(target)
            self.assertEqual({file.name for file in target.iterdir()}, keep)
