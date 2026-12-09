"""Renders the film (src/film.js) to a video: no panel, no status line, just the picture.

    python tools/film.py [--name ascii_knight_120fps] [--fps 120] [--size 1920x1080] [--from 0] [--to N] [--crf 17] [--query wings=4]

Starts a small server for this folder that also takes the frames, opens the page in shoot mode in headless
Edge (its own throwaway profile, never the user's browser) and feeds every frame the page posts straight into
ffmpeg: nothing is kept on disk but the video, film/<name>.mp4, with a short fade in and out.
--from/--to render a part of it (frame numbers) for a test.
"""
import argparse
import base64
import http.server
import pathlib
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
PORT = 8932

ap = argparse.ArgumentParser()
ap.add_argument("--name", default="ascii_knight_120fps")
ap.add_argument("--fps", type=int, default=120)
ap.add_argument("--size", default="1920x1080")
ap.add_argument("--from", dest="first", type=int, default=0)
ap.add_argument("--to", dest="last", type=int, default=10 ** 9)
ap.add_argument("--crf", type=int, default=17)
ap.add_argument("--query", default="")            # more page settings, e.g. "wings=4"
a = ap.parse_args()
W, H = (int(v) for v in a.size.split("x"))

(ROOT / "film").mkdir(exist_ok=True)
out = ROOT / "film" / f"{a.name}.mp4"
LOG = ROOT / "film" / f"{a.name}.ffmpeg.log"       # what the encoder said, kept only when something went wrong
done = threading.Event()
lock = threading.Lock()
st = {"got": 0, "want": 0, "enc": None, "error": ""}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(ROOT), **kw)

    def log_message(self, *args):
        pass

    def end_headers(self):
        # never let the browser keep a script: a film must be shot with the code as it is now
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        with lock:
            if u.path == "/begin":
                # the page says how many frames are coming and how large it is: start the encoder
                st["want"] = int(q["frames"][0])
                if (int(q["w"][0]), int(q["h"][0])) != (W, H):
                    st["error"] = f"the page is {q['w'][0]}x{q['h'][0]}, not {W}x{H}"
                    done.set()
                else:
                    length = st["want"] / a.fps
                    fade = f"fade=t=in:st=0:d=0.5,fade=t=out:st={length - 0.7:.3f}:d=0.7" if length >= 3 else "null"
                    st["enc"] = subprocess.Popen(
                        ["ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(a.fps), "-c:v", "png", "-i", "-",
                         "-vf", fade, "-c:v", "libx264", "-preset", "medium", "-crf", str(a.crf), "-pix_fmt", "yuv420p",
                         "-movflags", "+faststart", str(out)], stdin=subprocess.PIPE, stderr=open(LOG, "wb"))
            elif u.path == "/frame":
                n = int(q["n"][0])
                if n == st["got"] - 1:
                    pass                                         # the page sent it again after a lost answer: we have it
                elif n != st["got"]:
                    st["error"] = f"frame {n} arrived when {st['got']} was due"
                    done.set()
                elif st["enc"]:
                    try:
                        st["enc"].stdin.write(base64.b64decode(body.split(b",", 1)[1]))   # a data URL: the picture is after the comma
                        st["got"] += 1
                    except Exception as e:                       # the encoder has gone: say so instead of hanging
                        st["error"] = f"frame {n} could not be handed to ffmpeg: {e!r} (see {LOG.name})"
                        done.set()
            elif u.path == "/done":
                done.set()
        self.send_response(204)
        self.end_headers()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


srv = Server(("127.0.0.1", PORT), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()

last = "" if a.last >= 10 ** 9 else f"&to={a.last}"
edge = subprocess.Popen([EDGE, "--headless=new", "--enable-unsafe-swiftshader", "--hide-scrollbars", "--no-first-run",
                         # the headless window is larger than the page it shows by 24 x 92: ask for that much more
                         "--force-device-scale-factor=1", f"--window-size={W + 24},{H + 92}",
                         f"--user-data-dir={ROOT / '.edge-profile-film'}",
                         f"http://127.0.0.1:{PORT}/?shoot=1&fps={a.fps}&from={a.first}{last}" + (f"&{a.query}" if a.query else "")],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
t0 = time.time()
try:
    seen, since = -1, time.time()
    while not done.wait(20):
        print(f"  {st['got']}/{st['want']} frames, {time.time() - t0:.0f} s", flush=True)
        if st["got"] != seen:
            seen, since = st["got"], time.time()
        if time.time() - since > 90:
            st["error"] = f"no new frame for 90 s after frame {seen}: the page has stopped"
            break
        if edge.poll() is not None:
            st["error"] = st["error"] or "the browser stopped"
            break
finally:
    edge.terminate()
    try:
        edge.wait(10)
    except subprocess.TimeoutExpired:
        edge.kill()
    srv.shutdown()
    if st["enc"]:
        st["enc"].stdin.close()
        st["enc"].wait()

print(f"frames {st['got']}/{st['want']} in {time.time() - t0:.0f} s")
if st["error"] or st["got"] != st["want"] or not st["want"]:
    out.unlink(missing_ok=True)
    sys.exit("no video made: " + (st["error"] or "not all frames arrived"))
if st["enc"].returncode != 0:
    sys.exit(f"ffmpeg failed, see {LOG}")
LOG.unlink(missing_ok=True)
print("wrote", out, f"{out.stat().st_size / 1e6:.1f} MB")
