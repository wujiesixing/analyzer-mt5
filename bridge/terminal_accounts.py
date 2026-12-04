"""Read account numbers and server labels from the selected terminal's Navigator."""

import ctypes
import re
from ctypes import wintypes
from pathlib import Path

try:
    import comtypes
    from comtypes.client import CreateObject
except (ImportError, OSError):
    comtypes = None

ACCOUNT_ROOTS = {"accounts", "账户", "帐户", "帳戶", "賬戶"}
ACCOUNT_LABEL = re.compile(r"([1-9][0-9]{0,18})(?:\s*:.*)?")


def process_image(process_id):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = (
        wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD),
    )
    kernel.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel.CloseHandle.restype = wintypes.BOOL
    handle = kernel.OpenProcess(0x1000, False, process_id)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return None
    try:
        image = ctypes.create_unicode_buffer(32768)
        size = wintypes.DWORD(len(image))
        if kernel.QueryFullProcessImageNameW(handle, 0, image, ctypes.byref(size)):
            return Path(image.value)
        return None
    finally:
        kernel.CloseHandle(handle)


def elements(array):
    for index in range(array.Length):
        yield array.GetElement(index)


def read_navigator(automation, uia, executable, current):
    matches = {}
    walker = automation.ControlViewWalker
    window_type = automation.CreatePropertyCondition(uia.UIA_ControlTypePropertyId, uia.UIA_WindowControlTypeId)
    tree_item_type = automation.CreatePropertyCondition(uia.UIA_ControlTypePropertyId, uia.UIA_TreeItemControlTypeId)
    windows = automation.GetRootElement().FindAll(uia.TreeScope_Children, window_type)
    for window in elements(windows):
        image = process_image(window.CurrentProcessId)
        if image is None or image.name.lower() != executable.name.lower() or image.resolve() != executable:
            continue
        groups = {}
        for item in elements(window.FindAll(uia.TreeScope_Descendants, tree_item_type)):
            label = ACCOUNT_LABEL.fullmatch(item.CurrentName.strip())
            if label is None:
                continue
            login = label[1]
            server_node = walker.GetParentElement(item)
            if not server_node or server_node.CurrentControlType != uia.UIA_TreeItemControlTypeId:
                continue
            account_root = walker.GetParentElement(server_node)
            if not account_root or account_root.CurrentControlType != uia.UIA_TreeItemControlTypeId:
                continue
            server = server_node.CurrentName.strip()
            if server:
                group = groups.setdefault(account_root.CurrentName.strip().casefold(), {})
                group[(login, server.casefold())] = {"login": login, "server": server}
        for name, group in groups.items():
            current_in_group = current and (current["login"], current["server"].casefold()) in group
            if name in ACCOUNT_ROOTS or current_in_group:
                matches.update(group)
    return list(matches.values())


def navigator_accounts(executable, current):
    if comtypes is None:
        return []
    try:
        from comtypes.gen import UIAutomationClient as uia
        comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
        try:
            automation = CreateObject(uia.CUIAutomation, interface=uia.IUIAutomation)
            return read_navigator(automation, uia, executable, current)
        finally:
            comtypes.CoUninitialize()
    except (ImportError, OSError, AttributeError, comtypes.COMError):
        # Some Wine providers and a closed Navigator expose no account tree.
        return []
