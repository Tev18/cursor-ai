"""Hand keyboard focus back to the window you were using, so showing the answer never steals it."""
import ctypes
import os


def remember():
    """The window that is in front right now (None if it is one of ours or unknown)."""
    try:
        u = ctypes.windll.user32
        h = u.GetForegroundWindow()
        if not h:
            return None
        pid = ctypes.c_ulong(0)
        u.GetWindowThreadProcessId(h, ctypes.byref(pid))
        return None if pid.value == os.getpid() else h
    except Exception:
        return None


def restore(h):
    if not h:
        return
    try:
        u = ctypes.windll.user32
        if u.IsWindow(h):
            u.SetForegroundWindow(h)
    except Exception:
        pass
