"""Hand keyboard focus back to the app you were using, so showing the answer never steals it."""
import os


def remember():
    """The app that is in front right now (None if it is Cursor AI itself or unknown)."""
    try:
        from AppKit import NSWorkspace
        app = NSWorkspace.sharedWorkspace().frontmostApplication()
        if app is not None and app.processIdentifier() != os.getpid():
            return app
    except Exception:
        pass
    return None


def restore(app):
    if app is None:
        return
    try:
        if not app.isTerminated():
            app.activateWithOptions_(2)   # NSApplicationActivateIgnoringOtherApps
    except Exception:
        pass
