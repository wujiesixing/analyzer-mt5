"""Register the bridge for the current user's desktop login."""

import os
import plistlib
import subprocess
import sys
from pathlib import Path

RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "Trade Bridge"


def desktop_quote(value):
    for source, target in (("\\", "\\\\\\\\"), ('"', '\\\\"'), ("$", "\\\\$"), ("%", "%%")):
        value = value.replace(source, target)
    return '"' + value.replace(chr(96), "\\\\" + chr(96)) + '"'


def wine_startup(host, enabled):
    launcher = os.environ["TRADE_BRIDGE_HOST_LAUNCHER"]
    environment = {name: os.environ[name] for name in ("WINEPREFIX", "TRADE_BRIDGE_WINE")}
    command = ["/bin/sh", launcher, "--background"]
    if host == "Darwin":
        home = os.environ["TRADE_BRIDGE_HOST_HOME"]
        label = "io.tradebridge.user"
        path = f"{home}/Library/LaunchAgents/{label}.plist"
        data = plistlib.dumps({
            "Label": label, "ProgramArguments": command, "RunAtLoad": True,
            "EnvironmentVariables": environment,
        })
    else:
        config = os.environ["TRADE_BRIDGE_HOST_CONFIG"]
        path = f"{config}/autostart/trade-bridge.desktop"
        arguments = ["/usr/bin/env", *(f"{key}={value}" for key, value in environment.items()), *command]
        entry = " ".join(desktop_quote(arg) for arg in arguments)
        data = f"[Desktop Entry]\nType=Application\nName=Trade Bridge\nExec={entry}\n".encode()
    if not path.startswith("/") or not launcher.startswith("/"):
        raise OSError("The Wine launcher did not provide an absolute path.")
    entry_path = Path("Z:" + path.replace("/", "\\"))
    if enabled:
        entry_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = entry_path.with_suffix(".tmp")
        temporary.write_bytes(data)
        temporary.replace(entry_path)
    else:
        entry_path.unlink(missing_ok=True)


def configure_startup(enabled):
    host = os.environ.get("TRADE_BRIDGE_HOST")
    if host in ("Darwin", "Linux"):
        wine_startup(host, enabled)
        return

    import winreg

    if enabled:
        command = [sys.executable]
        if not getattr(sys, "frozen", False):
            command.append(str(Path(__file__).with_name("desktop.py")))
        command.append("--background")
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, RUN_KEY, access=winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, RUN_NAME, 0, winreg.REG_SZ, subprocess.list2cmdline(command))
    else:
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, access=winreg.KEY_SET_VALUE) as key:
                winreg.DeleteValue(key, RUN_NAME)
        except FileNotFoundError:
            pass
