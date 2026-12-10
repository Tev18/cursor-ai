import os
import tempfile
import time
import unittest

os.environ["CURSORAI_ACCESS_SERVER"] = ""

import settings_store as ss


class KR:
    def __init__(self): self.d = {}
    def get_password(self, s, u): return self.d.get((s, u))
    def set_password(self, s, u, p): self.d[(s, u)] = p
    def delete_password(self, s, u): self.d.pop((s, u), None)


class GiveFocusBack(unittest.TestCase):
    def test_answer_hands_the_keyboard_back_to_your_app(self):
        import tkinter as tk, app, focus
        root = tk.Tk(); store = ss.SettingsStore(tempfile.mkdtemp(), KR()); store.set_key("k"); store.save({"full_screen": True})
        a = app.App(root, store); a.hk.stop(); a.access.approved = True; a.access.remote_blocked = False
        restored = []
        old = (focus.remember, focus.restore, app.capture.grab_screen, app.claude_client.ask_about_image)
        self.addCleanup(lambda: (setattr(focus, "remember", old[0]), setattr(focus, "restore", old[1]),
                                 setattr(app.capture, "grab_screen", old[2]), setattr(app.claude_client, "ask_about_image", old[3])))
        from PIL import Image
        import io
        b = io.BytesIO(); Image.new("RGB", (40, 30), "white").save(b, "PNG")
        focus.remember = lambda: "MY-BROWSER"
        focus.restore = lambda h: restored.append(h)
        app.capture.grab_screen = lambda *x, **y: b.getvalue()
        app.claude_client.ask_about_image = lambda *x, **y: "OK"
        a.start_capture()
        for _ in range(60): root.update(); time.sleep(0.05)
        self.assertEqual(a.answer.text.cget("text"), "OK")
        self.assertGreaterEqual(restored.count("MY-BROWSER"), 8)     # after "Thinking…" and again after the answer
        a.hk.stop(); root.destroy()

    def test_nothing_to_restore_is_fine(self):
        import focus
        focus.restore(None)
        self.assertIsNone(focus.remember()) if os.name != "nt" else None


if __name__ == "__main__":
    unittest.main()
