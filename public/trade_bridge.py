"""Read-only browser bridge for a selected MetaTrader 5 terminal on Windows."""

import argparse
import json
import re
import secrets
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

HOST = "127.0.0.1"
PORT = 8765
SNAPSHOT_ROUTE = "/v1/snapshot"
ACCOUNTS_ROUTE = "/v1/accounts"
REFRESH_ROUTE = "/v1/refresh"
DEVELOPMENT_PAGE = "http://127.0.0.1:5173/"
PRODUCTION_PAGE = "https://wujiesixing.github.io/analyzer-mt5/"
DEFAULT_PAGE = DEVELOPMENT_PAGE
IPC_TIMEOUT = 12000
MAX_REQUEST_BYTES = 8192
TRADE_DIRECTIONS = ("buy", "sell")
ORDER_TYPES = (
    "buy", "sell", "buy_limit", "sell_limit", "buy_stop", "sell_stop",
    "buy_stop_limit", "sell_stop_limit", "close_by",
)
ORDER_STATES = (
    "started", "placed", "canceled", "partial", "filled", "rejected",
    "expired", "request_add", "request_modify", "request_cancel",
)
DEAL_TYPES = (
    "buy", "sell", "balance", "credit", "charge", "correction", "bonus",
    "commission", "commission_daily", "commission_monthly", "commission_agent_daily",
    "commission_agent_monthly", "interest", "buy_canceled", "sell_canceled",
    "dividend", "dividend_franked", "tax",
)
DEAL_ENTRIES = ("in", "out", "in/out", "out by")
MT5_API_LOCK = Lock()


class BridgeError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(message)
        self.status = status
        self.code = code

    def response(self):
        body = {"error": str(self)}
        if self.code:
            body["code"] = self.code
        return body


def enum_value(values, value):
    return values[value] if 0 <= value < len(values) else str(value)


def ticket(value):
    return str(value) if value else ""


def timestamp(value):
    return datetime.fromtimestamp(value, timezone.utc).strftime("%Y.%m.%d %H:%M:%S")


def report_table(columns, rows):
    return {"columns": columns.split("|"), "rows": rows}


def snapshot_payload(account, orders, deals, positions, captured_at):
    return {
        "format": "mt5-analyzer-bridge",
        "version": 1,
        "capturedAt": timestamp(captured_at),
        "account": {
            "login": ticket(account.login),
            "server": account.server,
            "company": account.company,
            "currency": account.currency,
            "balance": account.balance,
            "credit": account.credit,
            "equity": account.equity,
            "profit": account.profit,
            "margin": account.margin,
            "freeMargin": account.margin_free,
        },
        "tables": {
            "orders": report_table(
                "Ticket|Position ID|Time|Time MSC|Symbol|Type|Volume|Price|State|Magic|Comment",
                [[
                    ticket(row.ticket), ticket(row.position_id), timestamp(row.time_setup),
                    row.time_setup_msc, row.symbol, enum_value(ORDER_TYPES, row.type),
                    row.volume_initial, row.price_open, enum_value(ORDER_STATES, row.state),
                    ticket(row.magic), row.comment,
                ] for row in orders],
            ),
            "deals": report_table(
                "Ticket|Order|Position ID|Time|Time MSC|Symbol|Type|Entry|Volume|Price|Profit|Commission|Swap|Fee|Magic|Comment",
                [[
                    ticket(row.ticket), ticket(row.order), ticket(row.position_id),
                    timestamp(row.time), row.time_msc, row.symbol,
                    enum_value(DEAL_TYPES, row.type), enum_value(DEAL_ENTRIES, row.entry),
                    row.volume, row.price, row.profit, row.commission, row.swap, row.fee,
                    ticket(row.magic), row.comment,
                ] for row in deals],
            ),
            "positions": report_table(
                "Ticket|Position ID|Time|Time MSC|Symbol|Type|Volume|Price|Market Price|Profit|Swap|Magic|Comment",
                [[
                    ticket(row.ticket), ticket(row.identifier), timestamp(row.time),
                    row.time_msc, row.symbol, enum_value(TRADE_DIRECTIONS, row.type),
                    row.volume, row.price_open, row.price_current, row.profit, row.swap,
                    ticket(row.magic), row.comment,
                ] for row in positions],
            ),
        },
    }


def account_request(body):
    if not isinstance(body, dict) or set(body) - {"login", "server", "password"}:
        raise BridgeError(400, "Invalid account request.", "invalid_request")
    if not body:
        return None
    login, server, password = body.get("login"), body.get("server"), body.get("password", "")
    if (
        not isinstance(login, str)
        or not re.fullmatch(r"[1-9][0-9]{0,18}", login)
        or int(login) >= 2**63
        or not isinstance(server, str)
        or not server.strip()
        or len(server) > 255
        or not isinstance(password, str)
        or len(password) > 1024
        or "\0" in server
        or "\0" in password
    ):
        raise BridgeError(400, "Enter a valid MT5 account number and broker server.", "invalid_account")
    return int(login), server.strip(), password


def account_identity(account):
    return (account.login, account.server.strip().lower()) if account else None


class TerminalBridge:
    def __init__(self, mt5, terminal, navigator_reader=None):
        self.mt5 = mt5
        self.terminal = terminal
        self.navigator_reader = navigator_reader

    @contextmanager
    def connection(self):
        # The Python package owns a single terminal connection per process.
        with MT5_API_LOCK:
            if not self.mt5.initialize(str(self.terminal), timeout=IPC_TIMEOUT):
                raise BridgeError(503, "Could not connect to the selected MT5 terminal.", "terminal_unavailable")
            try:
                terminal = self.mt5.terminal_info()
                if not terminal or Path(terminal.path).resolve() != self.terminal.parent:
                    raise BridgeError(409, "MT5 connected to a different terminal.", "terminal_mismatch")
                yield terminal
            finally:
                self.mt5.shutdown()

    def accounts(self, body):
        if body != {}:
            raise BridgeError(400, "The account list does not accept login details.", "invalid_request")
        with self.connection():
            account = self.mt5.account_info()
            current = None
            if account and account.login and account.server:
                current = {"login": str(account.login), "server": account.server}

        navigator = self.navigator_reader(self.terminal, current) if self.navigator_reader else []
        accounts = {
            (item["login"], item["server"].casefold()): item
            for item in ([current] if current else []) + navigator
        }
        return {"accounts": list(accounts.values()), "navigatorAvailable": bool(navigator)}

    def terminal_connected(self):
        with self.connection() as terminal:
            return bool(terminal.connected)

    def snapshot(self, body):
        requested = account_request(body)
        with self.connection() as terminal:
            return self.read_snapshot(requested, terminal)

    def refresh(self, body):
        if not isinstance(body, dict) or set(body) != {"login", "server"}:
            raise BridgeError(400, "Refresh requires an account and server only.", "invalid_request")
        requested = account_request(body)
        with self.connection() as terminal:
            return self.read_snapshot(requested, terminal, allow_login=False)

    def read_snapshot(self, requested, terminal, allow_login=True):
        account = self.mt5.account_info()
        if not allow_login and (not account or not terminal.connected):
            raise BridgeError(409, "Sign in to MT5 or reconnect, then try again.", "not_connected")
        if requested:
            login, server, password = requested
            expected = (login, server.lower())
            if password or account_identity(account) != expected or not terminal.connected:
                if not allow_login:
                    raise BridgeError(409, "Switch to this account in MT5 before refreshing.", "refresh_account_mismatch")
                options = {"password": password} if password else {}
                if not self.mt5.login(login, server=server, timeout=IPC_TIMEOUT, **options):
                    if not password:
                        raise BridgeError(401, "Enter the investor password for this account and try again.",
                                          "mt5_password_required")
                    raise BridgeError(401, "MT5 login failed. Check the server and investor password.", "login_failed")
                account = self.mt5.account_info()
            if account_identity(account) != expected:
                raise BridgeError(409, "The active MT5 account does not match the request.", "account_mismatch")
        terminal = self.mt5.terminal_info()
        if not account or not account.login or not account.server or not terminal or not terminal.connected:
            raise BridgeError(409, "Sign in to MT5 or reconnect, then try again.", "not_connected")

        end = datetime.now(timezone.utc)
        start = datetime(1970, 1, 1, tzinfo=timezone.utc)
        # Use a date beyond the current session's trading day for servers with different clocks.
        until = end + timedelta(days=1)
        orders = self.mt5.history_orders_get(start, until)
        deals = self.mt5.history_deals_get(start, until)
        positions = self.mt5.positions_get()
        if orders is None or deals is None or positions is None:
            raise BridgeError(502, "MT5 did not return the complete history and positions.", "history_failed")

        current = self.mt5.account_info()
        terminal = self.mt5.terminal_info()
        if account_identity(current) != account_identity(account) or not terminal or not terminal.connected:
            raise BridgeError(409, "The account or connection changed during the read. Try again.", "account_changed")
        return snapshot_payload(current, orders, deals, positions, end.timestamp())


class BridgeServer(ThreadingHTTPServer):
    def __init__(self, bridge, origins, token, port=PORT):
        super().__init__((HOST, port), BridgeHandler)
        self.bridge = bridge
        self.origins = frozenset(origins)
        self.token = ("Bearer " + token).encode("ascii")
        self.host_header = f"{HOST}:{self.server_port}"


class BridgeHandler(BaseHTTPRequestHandler):
    server_version = "TradeBridge"
    sys_version = ""
    timeout = 10

    def log_message(self, *_):
        pass

    def send_response_json(self, status, body=None):
        data = b"" if body is None else json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
        if status == 204:
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if body is not None:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def check_route(self):
        if self.path not in (SNAPSHOT_ROUTE, ACCOUNTS_ROUTE, REFRESH_ROUTE):
            raise BridgeError(404, "This bridge endpoint does not exist.", "unsupported_route")
        if self.headers.get("Host") != self.server.host_header or self.headers.get("Origin") not in self.server.origins:
            raise BridgeError(403, "This website is not allowed by the local bridge.", "origin_forbidden")

    def do_OPTIONS(self):
        try:
            self.check_route()
            if self.headers.get("Access-Control-Request-Method") != "POST":
                raise BridgeError(405, "Use POST for this request.", "invalid_request")
            self.send_response_json(204)
        except BridgeError as error:
            self.send_response_json(error.status, error.response())

    def do_POST(self):
        try:
            self.check_route()
            authorized = self.headers.get("Authorization", "").encode("latin-1")
            if not secrets.compare_digest(authorized, self.server.token):
                raise BridgeError(401, "The pairing code is incorrect. Copy it from Trade Bridge.", "pairing_invalid")
            size = self.headers.get("Content-Length", "")
            if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
                raise BridgeError(415, "Send the request as JSON.", "invalid_request")
            if not size.isascii() or not size.isdecimal() or len(size) > 4 or not 0 < int(size) <= MAX_REQUEST_BYTES:
                raise BridgeError(400, "Invalid request length.", "invalid_request")
            try:
                body = json.loads(self.rfile.read(int(size)).decode("utf-8"))
            except (UnicodeError, ValueError, TimeoutError):
                raise BridgeError(400, "Invalid JSON request.", "invalid_request") from None
            read = {
                SNAPSHOT_ROUTE: self.server.bridge.snapshot,
                ACCOUNTS_ROUTE: self.server.bridge.accounts,
                REFRESH_ROUTE: self.server.bridge.refresh,
            }[self.path]
            self.send_response_json(200, read(body))
        except BridgeError as error:
            self.send_response_json(error.status, error.response())
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.send_response_json(502, {"error": "Trade Bridge could not read MT5 data.", "code": "bridge_failed"})


def browser_origin(value):
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        raise argparse.ArgumentTypeError("Enter a valid website address.") from None
    if (
        not url.hostname
        or url.username
        or url.password
        or any(character.isspace() for character in value)
        or (url.scheme != "https" and (url.scheme != "http" or url.hostname not in (HOST, "localhost")))
    ):
        raise argparse.ArgumentTypeError("Enter an HTTPS website address or a local development address.")
    default_port = 443 if url.scheme == "https" else 80
    host = url.hostname if ":" not in url.hostname else f"[{url.hostname}]"
    return f"{url.scheme}://{host}" + (f":{port}" if port and port != default_port else "")


def main():
    parser = argparse.ArgumentParser(description="Local read-only MT5 bridge")
    parser.add_argument("--terminal", type=Path, required=True, help="Full path to terminal64.exe")
    parser.add_argument("--origin", action="append", type=browser_origin, help="Website address allowed to use Trade Bridge")
    args = parser.parse_args()
    terminal = args.terminal.resolve()
    if terminal.name.lower() != "terminal64.exe" or not terminal.is_file():
        parser.error("--terminal must point to an existing terminal64.exe.")
    try:
        import MetaTrader5 as mt5
    except ImportError:
        raise SystemExit("Install MetaTrader5 in 64-bit Windows Python.") from None

    token = secrets.token_urlsafe(24)
    origins = args.origin or [browser_origin(DEFAULT_PAGE)]
    try:
        with BridgeServer(TerminalBridge(mt5, terminal), origins, token) as server:
            print(f"Trade Bridge is listening at http://{HOST}:{PORT}", flush=True)
            print("Allowed website origins: " + ", ".join(origins), flush=True)
            print("Pairing code: " + token, flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except OSError:
        raise SystemExit(f"Could not listen on {HOST}:{PORT}. Check whether the port is already in use.") from None


if __name__ == "__main__":
    main()
