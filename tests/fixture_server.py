"""A local fixture website served on 127.0.0.1 for end-to-end tests.

Deliberately flawed so the audit engine has something to find:
- /post1 is thin, has no meta description, an image without alt
- /post2 is in the sitemap but never linked (orphan)
- /private/secret is linked but disallowed in robots.txt (must be skipped)
- home carries an Amazon affiliate link (rel=sponsored), a disclosure,
  an AdSense signature and an email-capture form
"""

from __future__ import annotations

import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


HOME = """<!DOCTYPE html>
<html lang="en">
<head>
<title>Fixtures Home — Bike Repair Guides</title>
<meta name="description" content="Practical bike repair guides for everyday riders with step by step photos.">
<link rel="canonical" href="{origin}/">
<script type="application/ld+json">{{"@context":"https://schema.org","@type":"WebSite","name":"Fixtures"}}</script>
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>
</head>
<body>
<h1>Bike repair guides</h1>
<h2>Popular guides</h2>
<p>Welcome to the fixture site about bike repair and maintenance. This paragraph exists so the home page
has some words. We write about chains, tires, brakes and gears. Affiliate disclosure: we may earn a
commission at no extra cost to you when you buy through links on this page.</p>
<ul><li><a href="/about">About the team</a></li>
<li><a href="/post1">Fixing a flat tire</a></li><li><a href="/private/secret">Hidden page</a></li></ul>
<p><a href="https://www.amazon.com/dp/B01EXAMPLE?tag=fixtures-20" rel="sponsored nofollow">Our favorite tire levers</a></p>
<form action="/subscribe" method="post"><input type="email" name="email"><button>Subscribe</button></form>
</body></html>"""

ABOUT = """<!DOCTYPE html>
<html lang="en"><head><title>About the fixture team</title>
<meta name="description" content="Who writes these bike repair guides and how we test the tools.">
</head><body>
<h1>About us</h1>
<h2>Our privacy policy</h2>
<p>This privacy policy explains how we collect and use your data, which cookies we set, and how
you can contact us. We only store your email if you subscribe.</p>
<p>Read our full guides on the <a href="/">home page</a>.</p>
</body></html>"""

POST1 = """<!DOCTYPE html>
<html lang="en"><head><title>Fixing a flat</title></head><body>
<h1>Fixing a flat tire quickly</h1>
<p>Remove the wheel, find the puncture, patch it, reassemble. That is basically the idea,
and most riders can finish in ten minutes once they have done it twice. You need levers,
a patch kit, and a pump. Start by letting the remaining air out completely so the bead
loosens from the rim, otherwise the lever will fight you on the last stretch.</p>
<img src="/images/flat.jpg">
<p>Press the tire away from the rim on the opposite side and slip the first lever under
the bead. Hook its end on a spoke, then insert a second lever a hand width along and
slide it around until one side of the tire lifts off entirely. Pull the tube out, keeping
note of where the valve sat relative to the tire label, because that orientation helps
you find the hole in the casing later when you match it to the puncture in the tube.</p>
<p>Find the leak by listening, or by holding the tube under water and watching for
bubbles. Mark the spot with chalk, buff it with sandpaper, spread the glue, wait for the
sheen to fade, then press the patch on and hold it for half a minute.</p>
</body></html>"""

POST2 = """<!DOCTYPE html>
<html lang="en"><head><title>Brake adjustment for city bikes</title>
<meta name="description" content="How to adjust caliper brakes on a city bike without special tools, step by step.">
</head><body>
<h1>Adjusting caliper brakes</h1>
<h2>Check pad wear</h2>
<p>City brakes wear slowly. Inspect the pads every month and look for the wear indicator line.
If the line has disappeared, replace the pads before adjusting anything else, otherwise you will
chase cable tension that cannot be solved. Pads cost little and take five minutes to swap once
you have removed the wheel and unplugged the cable housing from the arm.</p>
<h2>Cable tension</h2>
<p>Turn the barrel adjuster clockwise half a turn at a time and squeeze the lever between turns
until the pads hit the rim squarely. If the lever reaches the handlebar, the cable has stretched
enough that you should open the pinch bolt and pull slack through by hand, then retighten and
fine-tune with the barrel again.</p>
<p>Repeat the same procedure on the front brake. Front brakes provide most of your stopping power,
so test the lever feel at low speed before riding in traffic again.</p>
</body></html>"""

SECRET = """<!DOCTYPE html><html><head><title>Secret</title></head>
<body><h1>Secret page</h1><p>This page is disallowed in robots.txt.</p></body></html>"""


class _Handler(BaseHTTPRequestHandler):
    origin = "http://127.0.0.1"

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):  # noqa: N802
        pages = {
            "/": (HOME, "text/html"),
            "/about": (ABOUT, "text/html"),
            "/post1": (POST1, "text/html"),
            "/post2": (POST2, "text/html"),
            "/private/secret": (SECRET, "text/html"),
            "/images/flat.jpg": (b"\xff\xd8\xff\xe0 fake jpg", "image/jpeg"),
        }
        if self.path == "/robots.txt":
            body = (
                "User-agent: *\nDisallow: /private\n"
                f"Sitemap: {self.origin}/sitemap.xml\n"
            ).encode()
            self._send(body, "text/plain")
            return
        if self.path == "/sitemap.xml":
            urls = ["/", "/about", "/post1", "/post2", "/private/secret"]
            body = ('<?xml version="1.0"?><urlset>' + "".join(
                f"<url><loc>{self.origin}{u}</loc></url>" for u in urls) + "</urlset>").encode()
            self._send(body, "application/xml")
            return
        entry = pages.get(self.path.split("?")[0])
        if entry is None:
            self._send(b"not found", "text/plain", 404)
            return
        content, ctype = entry
        if isinstance(content, str):
            content = content.replace("{origin}", self.origin).encode()
        self._send(content, ctype)

    def _send(self, body, ctype, status=200):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class FixtureSite:
    """Start/stop the fixture website on an ephemeral port."""

    def __init__(self) -> None:
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def start(self) -> str:
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        port = self._server.server_address[1]
        _Handler.origin = f"http://127.0.0.1:{port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return _Handler.origin

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
