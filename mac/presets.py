"""Saved prompts and saved configurations ("presets"), kept in presets.json next to settings.json.
Your API key is never stored here."""
import json
import os

# What a saved configuration remembers (hotkeys, name and the API key stay per computer).
CONFIG_KEYS = ("model", "instruction", "opacity", "popup_scale", "always_on_top", "full_screen", "dark_text")
MAX_NAME = 40
MAX_ITEMS = 50
MAX_PROMPT = 4000
NONE_SAVED = "(none saved)"


def clean_name(name):
    return " ".join(str(name or "").split())[:MAX_NAME]


class PresetStore:
    def __init__(self, directory):
        self.path = os.path.join(directory, "presets.json")

    def _load(self):
        data = {"prompts": {}, "configs": {}}
        try:
            with open(self.path, encoding="utf-8") as f:
                raw = json.load(f)
            for kind in data:
                if isinstance(raw.get(kind), dict):
                    data[kind] = {clean_name(k): v for k, v in raw[kind].items() if clean_name(k)}
        except (OSError, ValueError, AttributeError):
            pass
        data["prompts"] = {k: str(v)[:MAX_PROMPT] for k, v in data["prompts"].items() if isinstance(v, str) and v.strip()}
        data["configs"] = {k: {x: v[x] for x in CONFIG_KEYS if x in v} for k, v in data["configs"].items() if isinstance(v, dict)}
        return data

    def _save(self, data):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        os.replace(tmp, self.path)

    def names(self, kind):
        return sorted(self._load()[kind], key=str.lower)

    def get(self, kind, name):
        return self._load()[kind].get(name)

    def put(self, kind, name, value):
        """Save or overwrite. Returns the cleaned name; raises ValueError for an empty name or value, or too many items."""
        name = clean_name(name)
        if not name:
            raise ValueError("Type a name first.")
        if kind == "prompts":
            value = str(value or "").strip()[:MAX_PROMPT]
            if not value:
                raise ValueError("The prompt is empty.")
        else:
            value = {k: value[k] for k in CONFIG_KEYS if k in value}
        data = self._load()
        if name not in data[kind] and len(data[kind]) >= MAX_ITEMS:
            raise ValueError(f"You can save up to {MAX_ITEMS}. Delete one first.")
        data[kind][name] = value
        self._save(data)
        return name

    def delete(self, kind, name):
        data = self._load()
        if name in data[kind]:
            del data[kind][name]
            self._save(data)
            return True
        return False
