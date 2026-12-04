import http.client
import json
import unittest
from pathlib import Path
from threading import Thread
from types import SimpleNamespace

from public.trade_bridge import BridgeError, BridgeServer, TerminalBridge, browser_origin


class FakeTerminal:
    def __init__(self):
        self.path = Path.cwd() / "terminal64.exe"
        self.server = "Broker-A"
        self.logins = []
        self.changed_during_read = False
        self.requires_password = False

    def initialize(self, path, timeout):
        return path == str(self.path)

    def shutdown(self):
        pass

    def terminal_info(self):
        return SimpleNamespace(path=str(self.path.parent), connected=True)

    def account_info(self):
        return SimpleNamespace(
            login=123, server=self.server, company="Test", currency="USD", balance=100,
            credit=0, equity=100, profit=0, margin=0, margin_free=100,
        )

    def login(self, login, *, server, timeout, **options):
        self.logins.append((login, server, options))
        if self.requires_password and not options.get("password"):
            return False
        self.server = server
        return True

    def history_orders_get(self, date_from, date_to):
        return ()

    def history_deals_get(self, date_from, date_to):
        return ()

    def positions_get(self):
        if self.changed_during_read:
            self.server = "Different-Server"
        return ()


class TerminalBridgeTests(unittest.TestCase):
    def setUp(self):
        self.terminal = FakeTerminal()
        self.bridge = TerminalBridge(self.terminal, self.terminal.path)

    def test_live_switch_distinguishes_equal_account_numbers_on_different_servers(self):
        current = self.bridge.snapshot({})
        first_login = self.bridge.snapshot({"login": "123", "server": "Broker-B", "password": "fixture"})
        second_login = self.bridge.snapshot({"login": "123", "server": "Broker-A"})
        self.assertEqual(current["account"]["server"], "Broker-A")
        self.assertEqual(first_login["account"]["server"], "Broker-B")
        self.assertEqual(second_login["account"]["server"], "Broker-A")
        self.assertEqual(self.terminal.logins, [
            (123, "Broker-B", {"password": "fixture"}),
            (123, "Broker-A", {}),
        ])
        self.assertNotIn("password", first_login["account"])

    def test_does_not_return_history_when_terminal_account_changes_during_read(self):
        self.terminal.changed_during_read = True
        with self.assertRaises(BridgeError) as failure:
            self.bridge.snapshot({})
        self.assertEqual(failure.exception.status, 409)

    def test_list_includes_navigator_accounts_without_logging_into_them(self):
        def navigator(terminal, current):
            self.assertEqual(terminal, self.terminal.path)
            self.assertEqual(current, {"login": "123", "server": "Broker-A"})
            return [
                {"login": "123", "server": "broker-a"},
                {"login": "123", "server": "Broker-B"},
                {"login": "456", "server": "Broker-C"},
            ]

        self.bridge.navigator_reader = navigator
        result = self.bridge.accounts({})
        self.assertTrue(result["navigatorAvailable"])
        self.assertEqual(len(result["accounts"]), 3)
        self.assertEqual(self.terminal.logins, [])

    def test_passwordless_switch_reports_when_the_terminal_needs_a_password(self):
        self.terminal.requires_password = True
        with self.assertRaises(BridgeError) as failure:
            self.bridge.snapshot({"login": "123", "server": "Broker-B"})
        self.assertEqual(failure.exception.status, 401)
        self.assertEqual(failure.exception.code, "mt5_password_required")

    def test_refresh_reads_current_account_and_rejects_login_parameters(self):
        result = self.bridge.refresh({"login": "123", "server": "broker-a"})
        self.assertEqual(result["account"]["server"], "Broker-A")
        with self.assertRaises(BridgeError) as wrong_account:
            self.bridge.refresh({"login": "123", "server": "Broker-B"})
        self.assertEqual(wrong_account.exception.code, "refresh_account_mismatch")
        with self.assertRaises(BridgeError) as password:
            self.bridge.refresh({"login": "123", "server": "Broker-A", "password": ""})
        self.assertEqual(password.exception.status, 400)
        self.assertEqual(self.terminal.logins, [])

    def test_website_address_path_does_not_become_part_of_allowed_origin(self):
        self.assertEqual(browser_origin("http://127.0.0.1:5173/"), "http://127.0.0.1:5173")
        self.assertEqual(browser_origin("https://example.org/analyzer-mt5/"), "https://example.org")

    def test_cors_preflight_and_pairing_protect_mt5_commands(self):
        origin = "https://test.example"
        with BridgeServer(self.bridge, [origin], "test-pairing", port=0) as server:
            runner = Thread(target=server.serve_forever, daemon=True)
            runner.start()
            try:
                def request(method, request_origin, *, token="", path="/v1/snapshot"):
                    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    headers = {"Origin": request_origin, "Content-Type": "application/json"}
                    if method == "OPTIONS":
                        headers["Access-Control-Request-Method"] = "POST"
                        headers["Access-Control-Request-Headers"] = "authorization,content-type"
                    if token:
                        headers["Authorization"] = "Bearer " + token
                    body = json.dumps({} if path == "/v1/accounts" else {"login": "123", "server": "Broker-B"})
                    try:
                        connection.request(method, path, body=body if method == "POST" else None, headers=headers)
                        response = connection.getresponse()
                        return response.status, response.getheader("Access-Control-Allow-Origin"), response.read()
                    finally:
                        connection.close()

                self.assertEqual(request("OPTIONS", origin)[:2], (204, origin))
                self.assertEqual(request("OPTIONS", origin, path="/v1/refresh")[:2], (204, origin))
                self.assertEqual(request("POST", "https://other.example", token="test-pairing")[:2], (403, None))
                self.assertEqual(request("POST", origin)[:2], (401, origin))
                self.assertEqual(request("POST", origin, token="test-pairing", path="/order")[:2], (404, origin))
                self.assertEqual(request("POST", origin, path="/v1/accounts")[:2], (401, origin))
                status, _, roster = request("POST", origin, token="test-pairing", path="/v1/accounts")
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(roster)["accounts"], [{"login": "123", "server": "Broker-A"}])
                self.assertEqual(self.terminal.logins, [])
                status, _, conflict = request("POST", origin, token="test-pairing", path="/v1/refresh")
                self.assertEqual(status, 409)
                self.assertEqual(json.loads(conflict)["code"], "refresh_account_mismatch")
                self.assertEqual(self.terminal.logins, [])
                status, allow_origin, data = request("POST", origin, token="test-pairing")
                self.assertEqual((status, allow_origin), (200, origin))
                self.assertEqual(json.loads(data)["account"]["server"], "Broker-B")
            finally:
                server.shutdown()
                runner.join(timeout=3)
