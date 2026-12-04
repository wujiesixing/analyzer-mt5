"""Desktop entry point for Trade Bridge."""

import argparse
import json
import os
import secrets
import sys
import tkinter as tk
import webbrowser
from pathlib import Path
from queue import Empty, SimpleQueue
from threading import Thread
from tkinter import filedialog, ttk

if not getattr(sys, "frozen", False):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "public"))

from bridge_release import VERSION, check_for_update
from startup import configure_startup
from terminal_accounts import navigator_accounts
from trade_bridge import (
    BridgeError, BridgeServer, DEVELOPMENT_PAGE, HOST, PORT, PRODUCTION_PAGE, TerminalBridge, browser_origin,
)


SETTINGS = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "TradeBridge" / "settings.json"
LOGO = (Path(__file__).with_name("mark.png") if getattr(sys, "frozen", False)
        else Path(__file__).resolve().parents[1] / "public" / "brand" / "mark.png")


def saved_settings():
    try:
        settings = json.loads(SETTINGS.read_text(encoding="utf-8"))
        return settings if isinstance(settings, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings(changes):
    settings = saved_settings()
    settings.update(changes)
    SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    temporary = SETTINGS.with_suffix(".tmp")
    temporary.write_text(json.dumps(settings), encoding="utf-8")
    temporary.replace(SETTINGS)


def build_profile():
    try:
        profile = Path(__file__).with_name("build-profile.txt").read_text(encoding="ascii").strip()
    except OSError:
        profile = "development"
    return ("production", PRODUCTION_PAGE) if profile == "production" else ("development", DEVELOPMENT_PAGE)


def terminal_path(value):
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        path = Path(value.strip()).resolve()
        if path.name.lower() == "terminal64.exe" and path.is_file():
            return path
    except (OSError, ValueError):
        pass
    return None


def installed_terminals():
    paths = set()
    appdata = os.environ.get("APPDATA")
    if appdata:
        for origin in (Path(appdata) / "MetaQuotes" / "Terminal").glob("*/origin.txt"):
            try:
                raw = origin.read_bytes()
                encoding = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
                folder = raw.decode(encoding).strip().rstrip("\0")
            except (OSError, UnicodeError):
                continue
            path = terminal_path(str(Path(folder) / "terminal64.exe"))
            if path:
                paths.add(path)
    for name in ("ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"):
        base = os.environ.get(name)
        if base:
            paths.update(Path(base).glob("*/terminal64.exe"))
    return sorted({str(path.resolve()) for path in paths if path.is_file()}, key=str.casefold)


class BridgeWindow(tk.Tk):
    def __init__(self, terminal=None, origin=None, background=False):
        super().__init__()
        self.title(f"Trade Bridge {VERSION}")
        self.iconphoto(True, tk.PhotoImage(file=str(LOGO)))
        self.minsize(560, 375)
        self.server = None
        self.runner = None
        self.tray = None
        self.tray_ready = False
        self.available_update = None
        self.background = background
        self.events = SimpleQueue()
        self.protocol("WM_DELETE_WINDOW", self.close)
        self.bind("<Unmap>", self.window_minimized)
        self.columnconfigure(0, weight=1)

        settings = saved_settings()
        self.profile, default_page = build_profile()
        terminals = installed_terminals()
        selected = terminal or settings.get("terminal")
        saved_terminal = terminal_path(selected)
        default_path = str(saved_terminal) if saved_terminal else (terminals[0] if len(terminals) == 1 else "")
        previous_page = settings.get("website", settings.get("origin"))
        if settings.get("profile", "development") != self.profile:
            previous_page = None
        self.terminal = tk.StringVar(value=default_path)
        self.origin = tk.StringVar(value=origin or previous_page or default_page)
        self.run_at_login = tk.BooleanVar(value=settings.get("run_at_login", True))
        self.minimize_to_tray = tk.BooleanVar(value=settings.get("minimize_to_tray", True))
        self.check_updates = tk.BooleanVar(value=settings.get("check_updates") is not False)
        self.pairing_code = tk.StringVar()
        self.status = tk.StringVar(value="Choose an MT5 terminal, confirm the website address and start the bridge.")
        self.startup_warning = tk.StringVar()
        self.update_message = tk.StringVar()

        panel = ttk.Frame(self, padding=20)
        panel.grid(sticky="nsew")
        panel.columnconfigure(0, weight=1)
        ttk.Label(panel, text="MT5 terminal").grid(row=0, column=0, sticky="w")
        self.terminal_entry = ttk.Combobox(panel, textvariable=self.terminal, values=terminals)
        self.terminal_entry.grid(row=1, column=0, sticky="ew", padx=(0, 8), pady=(4, 12))
        self.browse_button = ttk.Button(panel, text="Browse…", command=self.choose_terminal)
        self.browse_button.grid(row=1, column=1, sticky="ew", pady=(4, 12))

        ttk.Label(panel, text="Allowed website address").grid(row=2, column=0, sticky="w")
        self.origin_entry = ttk.Entry(panel, textvariable=self.origin)
        self.origin_entry.grid(row=3, column=0, columnspan=2, sticky="ew", pady=(4, 12))

        ttk.Label(panel, text="Pairing code").grid(row=4, column=0, sticky="w")
        self.code_entry = ttk.Entry(panel, textvariable=self.pairing_code, state="readonly")
        self.code_entry.grid(row=5, column=0, sticky="ew", padx=(0, 8), pady=(4, 12))
        self.copy_button = ttk.Button(panel, text="Copy code", command=self.copy_code, state="disabled")
        self.copy_button.grid(row=5, column=1, sticky="ew", pady=(4, 12))

        options = ttk.Frame(panel)
        options.grid(row=6, column=0, columnspan=2, sticky="w", pady=(0, 10))
        ttk.Checkbutton(
            options, text="Start at sign-in", variable=self.run_at_login, command=self.update_preferences,
        ).pack(side="left", padx=(0, 12))
        ttk.Checkbutton(
            options, text="Minimize to system tray", variable=self.minimize_to_tray, command=self.update_preferences,
        ).pack(side="left")
        ttk.Checkbutton(
            panel, text="Check for updates at startup", variable=self.check_updates, command=self.save_update_preference,
        ).grid(row=7, column=0, columnspan=2, sticky="w", pady=(0, 10))

        ttk.Label(panel, textvariable=self.status, wraplength=500, justify="left").grid(
            row=8, column=0, columnspan=2, sticky="ew",
        )
        ttk.Label(panel, textvariable=self.startup_warning, wraplength=500, justify="left").grid(
            row=9, column=0, columnspan=2, sticky="ew",
        )
        self.update_panel = ttk.Frame(panel)
        self.update_panel.grid(row=10, column=0, columnspan=2, sticky="ew", pady=(10, 0))
        ttk.Label(self.update_panel, textvariable=self.update_message).pack(side="left", padx=(0, 10))
        ttk.Button(self.update_panel, text="Download update", command=self.download_update).pack(side="left")
        self.update_panel.grid_remove()
        actions = ttk.Frame(panel)
        actions.grid(row=11, column=0, columnspan=2, sticky="ew", pady=(15, 0))
        self.start_button = ttk.Button(actions, text="Start bridge", command=self.toggle)
        self.start_button.pack(side="left")
        ttk.Button(actions, text="Exit", command=self.exit).pack(side="left", padx=8)
        licenses = Path(__file__).with_name("third-party-notices.txt")
        if licenses.is_file():
            ttk.Button(actions, text="Third-party licenses", command=lambda: self.show_licenses(licenses)).pack(side="right")

        self.events_timer = self.after(100, self.poll_events)
        if self.check_updates.get():
            Thread(target=self.check_latest_release, daemon=True).start()
        if saved_terminal:
            self.after_idle(self.start)

    def choose_terminal(self):
        choice = filedialog.askopenfilename(
            parent=self, title="Choose terminal64.exe",
            filetypes=[("MT5 terminal", "terminal64.exe"), ("Applications", "*.exe")],
        )
        if choice:
            self.terminal.set(choice)

    def copy_code(self):
        code = self.pairing_code.get()
        if code:
            self.clipboard_clear()
            self.clipboard_append(code)
            self.status.set("Pairing code copied. Paste it into the Local MT5 panel on the website.")

    def show_licenses(self, path):
        dialog = tk.Toplevel(self)
        dialog.title("Third-party licenses")
        field = tk.Text(dialog, wrap="word", width=80, height=28)
        scrollbar = ttk.Scrollbar(dialog, orient="vertical", command=field.yview)
        field.configure(yscrollcommand=scrollbar.set)
        field.insert("1.0", path.read_text(encoding="utf-8"))
        field.configure(state="disabled")
        field.pack(side="left", fill="both", expand=True)
        scrollbar.pack(side="right", fill="y")

    def update_preferences(self):
        terminal = terminal_path(self.terminal.get())
        website = self.origin.get().strip()
        self.startup_warning.set("")
        try:
            browser_origin(website)
            if not terminal:
                raise ValueError("No terminal selected")
        except (argparse.ArgumentTypeError, ValueError):
            self.status.set("Choose a terminal and a valid website address to save these settings.")
            return
        try:
            save_settings({
                "terminal": str(terminal), "website": website, "profile": self.profile,
                "run_at_login": self.run_at_login.get(), "minimize_to_tray": self.minimize_to_tray.get(),
                "check_updates": self.check_updates.get(),
            })
            configure_startup(self.run_at_login.get())
        except (ImportError, OSError, KeyError):
            self.startup_warning.set("Could not save the startup settings. Check the current user's permissions.")
        self.update_tray()

    def save_update_preference(self):
        try:
            save_settings({"check_updates": self.check_updates.get()})
        except OSError:
            self.startup_warning.set("Could not save the update preference.")
        self.show_update()

    def check_latest_release(self):
        update = check_for_update(PRODUCTION_PAGE + "bridge-downloads/", os.environ.get("TRADE_BRIDGE_HOST"))
        if update:
            self.events.put(("update", update))

    def show_update(self):
        if self.available_update and self.check_updates.get():
            version, _ = self.available_update
            self.update_message.set(f"Trade Bridge {version} is available.")
            self.update_panel.grid()
        else:
            self.update_panel.grid_remove()

    def notify_update(self):
        if not (self.available_update and self.check_updates.get() and self.tray_ready and
                self.state() == "withdrawn" and self.tray.HAS_NOTIFICATION):
            return
        version, _ = self.available_update
        try:
            self.tray.notify(f"Version {version} is available. Open Trade Bridge to download it.", "Trade Bridge update")
        except (OSError, NotImplementedError):
            pass

    def download_update(self):
        if self.available_update:
            _, url = self.available_update
            try:
                if webbrowser.open_new_tab(url):
                    return
            except (OSError, webbrowser.Error):
                pass
            self.startup_warning.set("Could not open the download. Use Local MT5 on the website.")

    def update_tray(self):
        if not self.minimize_to_tray.get():
            if self.tray:
                self.tray.stop()
                self.tray = None
                self.tray_ready = False
            return
        if self.tray:
            return
        try:
            import pystray
            from PIL import Image
            with Image.open(LOGO) as logo:
                image = logo.resize((64, 64), Image.Resampling.LANCZOS)
        except (ImportError, OSError):
            self.status.set("The system tray is unavailable. You can keep Trade Bridge open in this window.")
            return
        tray = pystray.Icon(
            "TradeBridge", image, "Trade Bridge",
            pystray.Menu(
                pystray.MenuItem("Open Trade Bridge", lambda *_: self.events.put(("open", None)), default=True),
                pystray.MenuItem("Copy pairing code", lambda *_: self.events.put(("copy", None))),
                pystray.MenuItem("Exit", lambda *_: self.events.put(("exit", None))),
            ),
        )
        self.tray = tray

        def ready(icon):
            try:
                icon.visible = True
            except OSError:
                icon.stop()
                self.events.put(("tray_error", icon))
                return
            self.events.put(("tray", icon))

        def run():
            try:
                tray.run(setup=ready)
            except Exception:
                self.events.put(("tray_error", tray))

        Thread(target=run, daemon=True).start()

    def poll_events(self):
        self.events_timer = None
        try:
            while True:
                action, data = self.events.get_nowait()
                if action == "open":
                    self.deiconify()
                    self.lift()
                elif action == "copy":
                    self.copy_code()
                elif action == "exit":
                    self.exit()
                    return
                elif action == "tray" and data is self.tray:
                    self.tray_ready = True
                    if self.background and self.server:
                        self.withdraw()
                        self.background = False
                        self.notify_update()
                elif action == "tray_error" and data is self.tray:
                    self.tray = None
                    self.tray_ready = False
                    self.status.set("The system tray is unavailable. Keep this window open.")
                elif action == "terminal":
                    server, message = data
                    if server is self.server:
                        self.status.set(message)
                elif action == "update":
                    self.available_update = data
                    self.show_update()
                    self.notify_update()
        except Empty:
            pass
        self.events_timer = self.after(100, self.poll_events)

    def window_minimized(self, event):
        if event.widget is self and self.tray_ready and self.state() == "iconic":
            self.withdraw()

    def toggle(self):
        if self.server:
            self.stop()
        else:
            self.start()

    def start(self):
        terminal = terminal_path(self.terminal.get())
        if not terminal:
            self.status.set("Choose terminal64.exe from your MT5 installation.")
            return
        try:
            origin = browser_origin(self.origin.get().strip())
        except argparse.ArgumentTypeError:
            self.status.set("Enter the website address you use. Hosted pages require HTTPS.")
            return
        try:
            import MetaTrader5 as mt5
        except (ImportError, OSError):
            self.status.set("Could not load MT5. Use Windows x64 or the Wine environment used by MT5.")
            return
        code = secrets.token_urlsafe(24)
        try:
            server = BridgeServer(TerminalBridge(mt5, terminal, navigator_accounts), [origin], code)
        except OSError:
            self.status.set(f"Could not start on {HOST}:{PORT}. Check for another running bridge.")
            return
        self.server = server
        self.runner = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.15}, daemon=True)
        self.runner.start()
        self.pairing_code.set(code)
        self.terminal_entry.configure(state="disabled")
        self.origin_entry.configure(state="disabled")
        self.browse_button.configure(state="disabled")
        self.copy_button.configure(state="normal")
        self.start_button.configure(text="Stop bridge")
        self.status.set(f"Bridge running at {HOST}:{PORT}. Checking the selected MT5 terminal…")
        self.update_preferences()
        if self.background and self.tray_ready:
            self.withdraw()
            self.background = False
            self.notify_update()
        Thread(target=self.check_terminal, args=(server,), daemon=True).start()

    def check_terminal(self, server):
        try:
            if server.bridge.terminal_connected():
                message = "Bridge running. MT5 is connected."
            else:
                message = "Bridge running. Sign in to MT5 and read the account from the website."
        except (BridgeError, OSError):
            message = "Bridge running. MT5 did not start or connect. Open it and retry from the website."
        self.events.put(("terminal", (server, message)))

    def stop(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()
            self.runner.join()
            self.server = self.runner = None
        self.pairing_code.set("")
        self.terminal_entry.configure(state="normal")
        self.origin_entry.configure(state="normal")
        self.browse_button.configure(state="normal")
        self.copy_button.configure(state="disabled")
        self.start_button.configure(text="Start bridge")
        self.status.set("Bridge stopped.")

    def close(self):
        if self.tray_ready and self.minimize_to_tray.get():
            self.withdraw()
        else:
            self.exit()

    def exit(self):
        if self.events_timer is not None:
            self.after_cancel(self.events_timer)
        self.stop()
        if self.tray:
            self.tray.stop()
        self.destroy()


def main():
    parser = argparse.ArgumentParser(description="Trade Bridge")
    parser.add_argument("--terminal")
    parser.add_argument("--origin")
    parser.add_argument("--background", action="store_true")
    args = parser.parse_args()
    BridgeWindow(args.terminal, args.origin, args.background).mainloop()


if __name__ == "__main__":
    main()
