#!/bin/sh

fail() {
    printf '%s\n' "$1" >&2
    if [ "$(uname -s)" = Darwin ]; then
        /usr/bin/osascript -e 'on run args' -e 'display alert "Trade Bridge" message (item 1 of args)' -e 'end run' "$1"
    elif command -v zenity >/dev/null 2>&1; then
        zenity --error --title="Trade Bridge" --text="$1"
    elif [ -t 0 ]; then
        printf '%s\n' 'Press Enter to close.'
        read -r ignored
    fi
    exit 1
}

base=$(CDPATH= cd "$(dirname "$0")" && pwd -P) || exit 1
program="$base/TradeBridge.exe"
[ -f "$program" ] || fail 'Keep TradeBridge.exe next to the launcher.'

mac_wine() {
    for app in "/Applications/MetaTrader 5.app" "$HOME/Applications/MetaTrader 5.app" /Applications/*MetaTrader*.app "$HOME"/Applications/*MetaTrader*.app; do
        [ -d "$app/Contents" ] || continue
        find "$app/Contents" \( -name wine64 -o -name wine \) -print 2>/dev/null |
            while IFS= read -r candidate; do
                if [ -f "$candidate" ] && [ -x "$candidate" ]; then
                    printf '%s\n' "$candidate"
                    break
                fi
            done
    done
}

find_wine() {
    if [ -n "$TRADE_BRIDGE_WINE" ]; then
        command -v "$TRADE_BRIDGE_WINE"
    elif [ "$system" = Darwin ]; then
        mac_wine | head -n 1
    else
        command -v wine || command -v wine64
    fi
}

system=$(uname -s)
case "$system" in
    Darwin) prefix="$HOME/Library/Application Support/net.metaquotes.wine.metatrader5" ;;
    Linux) prefix="$HOME/.mt5" ;;
    *) fail 'This launcher is for macOS or Linux.' ;;
esac
prefix="${WINEPREFIX:-$prefix}"
[ -f "$prefix/system.reg" ] && [ -d "$prefix/drive_c" ] ||
    fail 'MT5 Wine environment not found. For a custom installation, set WINEPREFIX to the prefix used by MT5.'

wine=$(find_wine)
[ -n "$wine" ] && [ -x "$wine" ] ||
    fail 'Wine not found. Set TRADE_BRIDGE_WINE to the Wine executable used by your MT5 installation.'

export WINEPREFIX="$prefix"
export TRADE_BRIDGE_WINE="$wine"
export TRADE_BRIDGE_HOST="$system"
export TRADE_BRIDGE_HOST_LAUNCHER="$base/$(basename "$0")"
export TRADE_BRIDGE_HOST_HOME="$HOME"
export TRADE_BRIDGE_HOST_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"
export PATH="$(dirname "$wine"):$PATH"
exec "$wine" "$program" "$@"
