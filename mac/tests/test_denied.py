import io
import os
import tempfile
import unittest

os.environ["CURSORAI_ACCESS_SERVER"] = ""

import tkinter as tk

import access
import denied


def pic(kind):
    from PIL import Image
    b = io.BytesIO()
    if kind == "gif":
        frames = [Image.new("RGB", (60, 40), c) for c in ("red", "green", "blue")]
        frames[0].save(b, "GIF", save_all=True, append_images=frames[1:], duration=80, loop=0)
    else:
        Image.new("RGB", (60, 40), "red").save(b, kind.upper())
    return b.getvalue()


class Denied(unittest.TestCase):
    def test_red_text_without_a_picture(self):
        root = tk.Tk()
        try:
            win = denied.show(root, "Turned off")
            root.update()
            texts = [w.cget("text") for w in win.winfo_children()[0].winfo_children()]
            self.assertEqual(texts[0], "ACCESS DENIED")
            self.assertIn("Turned off", texts)
            win.event_generate("<Button-1>")
            root.update()
            self.assertFalse(win.winfo_exists())
        finally:
            root.destroy()

    def test_still_picture_replaces_the_text(self):
        root = tk.Tk()
        try:
            win = denied.show(root, "", pic("png"))
            root.update()
            self.assertIsNotNone(win.player); self.assertFalse(win.player.animated)
            self.assertFalse([w for w in win.winfo_children()[0].winfo_children() if w.cget("text") == "ACCESS DENIED"])
            win.event_generate("<Key>"); root.update()
            self.assertFalse(win.winfo_exists())
        finally:
            root.destroy()

    def test_gif_plays_frames_and_stops_cleanly(self):
        root = tk.Tk()
        try:
            denied.SHOW_MS_ANIMATED = 60000
            win = denied.show(root, "", pic("gif"))
            self.assertTrue(win.player.animated); self.assertEqual(win.player.count, 3)
            import time
            end = time.time() + 1.0
            while time.time() < end:
                root.update(); time.sleep(0.01)
            self.assertEqual(len(win.player.cache), 3)          # every frame was shown
            win.event_generate("<Button-1>"); root.update()
            self.assertFalse(win.winfo_exists()); root.update()
        finally:
            root.destroy()

    def test_broken_picture_falls_back_to_the_red_text(self):
        root = tk.Tk()
        try:
            win = denied.show(root, "", b"not a picture")
            root.update()
            self.assertIsNone(win.player)
            self.assertEqual([w.cget("text") for w in win.winfo_children()[0].winfo_children()][0], "ACCESS DENIED")
            win.destroy()
        finally:
            root.destroy()


class DenyDownload(unittest.TestCase):
    def setUp(self):
        self._old = access.DEFAULT_SERVER; access.DEFAULT_SERVER = "https://default.example"
    def tearDown(self):
        access.DEFAULT_SERVER = self._old
    def mk(self):
        a = access.Access(directory=tempfile.mkdtemp(), fetcher=lambda: {}, dev_id="a" * 12, name="PC"); a.refresh(); return a

    def test_blocked_device_downloads_once_per_version_and_clears_when_removed(self):
        a = self.mk(); gif = pic("gif"); calls = []
        def getter(url, t): calls.append(url); return gif
        blocked = lambda deny: {"allowed": False, "message": "x", **({"deny": deny} if deny else {})}
        self.assertIsNone(a.deny_media())
        a.report("1", "mac", "", poster=lambda u, b, t: blocked({"v": "100", "type": "gif"}), getter=getter)
        self.assertEqual(a.deny_media(), gif); self.assertEqual(calls, ["https://default.example/deny?v=100"])
        a.report("1", "mac", "", poster=lambda u, b, t: blocked({"v": "100", "type": "gif"}), getter=getter)
        self.assertEqual(len(calls), 1)                                       # same version: not downloaded again
        a.report("1", "mac", "", poster=lambda u, b, t: blocked({"v": "101", "type": "gif"}), getter=getter)
        self.assertEqual(len(calls), 2)                                       # new version: fetched
        a.report("1", "mac", "", poster=lambda u, b, t: blocked(None), getter=getter)
        self.assertIsNone(a.deny_media())                                     # owner went back to red text

    def test_allowed_device_is_not_told_and_bad_downloads_are_ignored(self):
        a = self.mk(); calls = []
        a.report("1", "mac", "", poster=lambda u, b, t: {"allowed": True, "message": "", "key": ""}, getter=lambda u, t: calls.append(u))
        self.assertEqual(calls, [])
        def boom(u, t): raise OSError("offline")
        a.report("1", "mac", "", poster=lambda u, b, t: {"allowed": False, "deny": {"v": "5", "type": "png"}}, getter=boom)
        self.assertIsNone(a.deny_media())
        a.report("1", "mac", "", poster=lambda u, b, t: {"allowed": False, "deny": {"v": "5", "type": "png"}}, getter=lambda u, t: b"x" * (access.DENY_MAX + 1))
        self.assertIsNone(a.deny_media())


if __name__ == "__main__":
    unittest.main()
