"""Full-screen notice shown when a blocked (or not yet approved) device tries to use the app: the owner's picture or
GIF from the dashboard if there is one, otherwise ACCESS DENIED in big red bold text."""
import base64
import io
import tkinter as tk

SHOW_MS = 3500          # still picture / red text
SHOW_MS_ANIMATED = 8000  # GIF
MAX_FRAMES = 150


def _red_text(win, box, w, message):
    size = max(48, min(140, w // 12))
    tk.Label(box, text="ACCESS DENIED", fg="#ff1e1e", bg="#000000", font=("Helvetica", size, "bold")).pack()
    if message:
        tk.Label(box, text=message, fg="#ffb3b3", bg="#000000", font=("Helvetica", 20),
                 wraplength=int(w * 0.7), justify="center").pack(pady=(24, 0))


class _Player:
    """Shows a picture, or plays a GIF frame by frame (decoded as it goes, then cached)."""

    def __init__(self, win, label, media, max_w, max_h):
        from PIL import Image
        self.win, self.label, self.max_w, self.max_h = win, label, max_w, max_h
        self.im = Image.open(io.BytesIO(media))
        self.im.load()
        self.count = max(1, min(getattr(self.im, "n_frames", 1), MAX_FRAMES))
        self.cache, self.delays = {}, {}
        self.job = None
        self._show(0)                 # raises on a broken file: the caller falls back to the red text

    @property
    def animated(self):
        return self.count > 1

    def _show(self, i):
        from PIL import Image
        if i not in self.cache:
            self.im.seek(i)
            fr = self.im.convert("RGBA")
            s = min(self.max_w / fr.width, self.max_h / fr.height, 3.0)
            if s != 1:
                fr = fr.resize((max(1, int(fr.width * s)), max(1, int(fr.height * s))), Image.LANCZOS)
            buf = io.BytesIO()
            fr.save(buf, "PNG")
            self.cache[i] = tk.PhotoImage(master=self.win, data=base64.b64encode(buf.getvalue()).decode("ascii"))
            self.delays[i] = max(30, int(self.im.info.get("duration", 100) or 100))
        self.label.configure(image=self.cache[i])
        self.label.image = self.cache[i]

    def play(self):
        if not self.animated:
            return
        i = [0]

        def step():
            self.job = None
            try:
                if not self.win.winfo_exists():
                    return
                i[0] = (i[0] + 1) % self.count
                self._show(i[0])
                self.job = self.win.after(self.delays[i[0]], step)
            except Exception:
                pass

        self.job = self.win.after(self.delays[0], step)

    def stop(self):
        if self.job:
            try:
                self.win.after_cancel(self.job)
            except Exception:
                pass
            self.job = None


def show(root, message="", media=None):
    """Dim the whole screen and show `media` (PNG/JPG/GIF/WebP bytes from the owner) or, without it, ACCESS DENIED in big
    red bold text in the middle. Closes by itself after a few seconds, or on click / any key."""
    win = tk.Toplevel(root)
    win.overrideredirect(True)
    win.configure(bg="#000000")
    w, h = win.winfo_screenwidth(), win.winfo_screenheight()
    win.geometry(f"{w}x{h}+0+0")
    try:
        win.attributes("-topmost", True)
        win.attributes("-alpha", 0.92 if media else 0.88)
    except tk.TclError:
        pass
    box = tk.Frame(win, bg="#000000")
    box.place(relx=0.5, rely=0.5, anchor="center")
    player, ms = None, SHOW_MS
    if media:
        try:
            label = tk.Label(box, bg="#000000", bd=0)
            player = _Player(win, label, media, int(w * 0.85), int(h * 0.8))
            label.pack()
            if message:
                tk.Label(box, text=message, fg="#ffb3b3", bg="#000000", font=("Helvetica", 20),
                         wraplength=int(w * 0.7), justify="center").pack(pady=(16, 0))
            if player.animated:
                ms = SHOW_MS_ANIMATED
        except Exception:      # unreadable picture: the red text is always the fallback
            player = None
            for child in box.winfo_children():
                child.destroy()
    if player is None:
        _red_text(win, box, w, message)
    else:
        player.play()

    def close(_e=None):
        if player:
            player.stop()
        try:
            win.destroy()
        except tk.TclError:
            pass

    win.bind("<Button-1>", close)
    win.bind("<Key>", close)
    win.after(ms, close)
    win.lift()
    try:
        win.focus_force()
    except tk.TclError:
        pass
    win.player = player
    return win
