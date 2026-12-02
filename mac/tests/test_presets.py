import io
import os
import tempfile
import unittest

os.environ["CURSORAI_ACCESS_SERVER"] = ""

import presets
import settings_store as ss


class FakeKR:
    def __init__(self): self.d = {}
    def get_password(self, s, u): return self.d.get((s, u))
    def set_password(self, s, u, p): self.d[(s, u)] = p
    def delete_password(self, s, u): self.d.pop((s, u), None)


class Store(unittest.TestCase):
    def test_save_overwrite_delete(self):
        p = presets.PresetStore(tempfile.mkdtemp())
        self.assertEqual(p.names("prompts"), [])
        self.assertEqual(p.put("prompts", "  Chess   mode ", "Best move only"), "Chess mode")
        p.put("prompts", "Chess mode", "Updated")
        self.assertEqual(p.get("prompts", "Chess mode"), "Updated"); self.assertEqual(p.names("prompts"), ["Chess mode"])
        self.assertTrue(p.delete("prompts", "Chess mode")); self.assertFalse(p.delete("prompts", "Chess mode"))

    def test_rules_and_persistence(self):
        d = tempfile.mkdtemp(); p = presets.PresetStore(d)
        with self.assertRaises(ValueError): p.put("prompts", "", "x")
        with self.assertRaises(ValueError): p.put("prompts", "a", "   ")
        p.put("configs", "Fast", {"model": "claude-haiku-5-5", "full_screen": True, "api_key": "SECRET", "capture_hotkey": "x"})
        got = presets.PresetStore(d).get("configs", "Fast")
        self.assertEqual(got, {"model": "claude-haiku-5-5", "full_screen": True})   # nothing outside CONFIG_KEYS, no key
        self.assertNotIn("SECRET", open(p.path).read())
        for i in range(presets.MAX_ITEMS): p.put("prompts", f"p{i}", "x")
        with self.assertRaises(ValueError): p.put("prompts", "one more", "x")
        p.put("prompts", "p0", "changed")   # overwriting is still fine at the limit

    def test_corrupt_file_is_ignored(self):
        d = tempfile.mkdtemp(); open(os.path.join(d, "presets.json"), "w").write("{nope")
        self.assertEqual(presets.PresetStore(d).names("configs"), [])


class Ui(unittest.TestCase):
    def test_save_and_load_through_the_app(self):
        import tkinter as tk, app
        root = tk.Tk(); st = ss.SettingsStore(tempfile.mkdtemp(), FakeKR()); st.set_key("k")
        a = app.App(root, st); root.update()
        a.instr.delete("1.0", "end"); a.instr.insert("1.0", "Chess prompt")
        a.model_var.set("claude-haiku-5-5"); a.full_var.set(True)
        a.pre_name.set("Chess"); a.save_prompt_preset(); a.save_config_preset()
        self.assertEqual(a.pp_var.get(), "Chess"); self.assertEqual(a.pc_var.get(), "Chess")
        # change everything, then bring it back
        a.instr.delete("1.0", "end"); a.instr.insert("1.0", "other"); a.model_var.set("claude-opus-5-5"); a.full_var.set(False)
        a.use_prompt_preset(); self.assertEqual(a.instr.get("1.0", "end").strip(), "Chess prompt")
        a.instr.delete("1.0", "end"); a.load_config_preset()
        self.assertEqual(a.model_var.get(), "claude-haiku-5-5"); self.assertTrue(a.full_var.get())
        self.assertEqual(a.instr.get("1.0", "end").strip(), "Chess prompt")
        self.assertTrue(st.load()["full_screen"]); self.assertEqual(st.load()["model"], "claude-haiku-5-5")
        a.delete_prompt_preset(); a.delete_config_preset()
        self.assertEqual(a.pp_var.get(), presets.NONE_SAVED); self.assertEqual(a.pc_var.get(), presets.NONE_SAVED)
        a.use_prompt_preset(); self.assertIn("No saved prompt", a.status.cget("text"))
        a.pre_name.set(""); a.save_prompt_preset(); self.assertIn("name", a.status.cget("text"))
        a.hk.stop(); root.destroy()


if __name__ == "__main__":
    unittest.main()
