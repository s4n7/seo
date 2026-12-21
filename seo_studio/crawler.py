"""Robots.txt-respecting, same-site web crawler built on the standard library.

Politeness rules (private tool, white-hat):
- fetches and obeys robots.txt (including Crawl-delay when present)
- only follows links on the same host (www-insensitive)
- 0.25s delay between requests by default
- identifies itself with a clear User-Agent
- never executes JavaScript, never submits forms
"""

from __future__ import annotations

import html as html_mod
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from typing import Callable, Dict, List, Optional, Tuple

from . import USER_AGENT

DEFAULT_DELAY = 0.25
DEFAULT_TIMEOUT = 15.0
MAX_HTML_BYTES = 3 * 1024 * 1024

MIXED_CONTENT_RE = re.compile(r'(?:src|href)=["\']http://[^"\']+["\']', re.I)


def normalize_url(url: str, base: Optional[str] = None) -> Optional[str]:
    """Resolve against base, drop fragments, normalize www-less host + trailing slash."""
    try:
        if base:
            url = urllib.parse.urljoin(base, url)
        p = urllib.parse.urlsplit(url.strip())
        if p.scheme not in ("http", "https") or not p.netloc:
            return None
        netloc = p.netloc.lower()
        if netloc.startswith("www."):
            netloc = netloc[4:]
        path = p.path or "/"
        if path != "/" and path.endswith("/"):
            path = path.rstrip("/")
        return urllib.parse.urlunsplit((p.scheme.lower(), netloc, path, p.query, ""))
    except ValueError:
        return None


def same_site(a: str, b: str) -> bool:
    pa, pb = urllib.parse.urlsplit(a), urllib.parse.urlsplit(b)
    ha, hb = pa.netloc.lower(), pb.netloc.lower()
    if ha.startswith("www."):
        ha = ha[4:]
    if hb.startswith("www."):
        hb = hb[4:]
    return ha == hb and pa.scheme in ("http", "https") and pb.scheme in ("http", "https")


class _RedirectRecorder(urllib.request.HTTPRedirectHandler):
    """Follow redirects like the default handler, but remember the chain."""

    def __init__(self) -> None:
        super().__init__()
        self.chain: List[str] = []

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        self.chain.append(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class PageParser(HTMLParser):
    """Single-pass extraction of everything the analyzers need from a page."""

    def __init__(self, page_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.page_url = page_url
        self.title_parts: List[str] = []
        self._in_title = 0
        self._skip = 0  # inside script/style/noscript
        self._skip_headings = 0
        self._current_heading_level: Optional[int] = None
        self._heading_parts: List[str] = []
        self._in_body = False
        self.text_parts: List[str] = []
        self.meta: List[Dict[str, str]] = []
        self.links: List[Dict[str, object]] = []
        self.images: List[Dict[str, Optional[str]]] = []
        self.jsonld: List[str] = []
        self._jsonld_parts: List[str] = []
        self._in_jsonld = 0
        self.lang: Optional[str] = None
        self.hreflang: List[Tuple[str, str]] = []
        self.canonical: Optional[str] = None
        self.forms = 0
        self.email_fields = 0
        self.headings: List[Tuple[int, str]] = []

    # ── start/end tags ───────────────────────────────────────────────────
    def handle_starttag(self, tag: str, attrs) -> None:
        a = {k.lower(): (v if v is not None else "") for k, v in attrs}
        if tag == "html":
            self.lang = a.get("lang") or None
        elif tag == "body":
            self._in_body = True
        elif tag in ("script", "style", "noscript"):
            self._skip += 1
            if tag == "script" and "application/ld+json" in (a.get("type") or "").lower():
                self._in_jsonld += 1
        elif tag == "title":
            self._in_title += 1
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._current_heading_level = int(tag[1])
            self._heading_parts = []
        elif tag == "a":
            href = a.get("href", "")
            if href:
                resolved = normalize_url(href, self.page_url)
                if resolved:
                    self.links.append(
                        {
                            "href": resolved,
                            "rel": (a.get("rel") or "").lower().split(),
                            "text": "",
                            "external": not same_site(resolved, self.page_url),
                        }
                    )
        elif tag == "img":
            self.images.append({"src": a.get("src", ""), "alt": a.get("alt")})
        elif tag == "link":
            rel = (a.get("rel") or "").lower()
            if "canonical" in rel and a.get("href"):
                self.canonical = normalize_url(a.get("href", ""), self.page_url)
            if "alternate" in rel and a.get("hreflang") and a.get("href"):
                self.hreflang.append((a.get("hreflang", ""), normalize_url(a.get("href", ""), self.page_url) or ""))
        elif tag == "form":
            self.forms += 1
        elif tag == "input" and a.get("type", "").lower() == "email":
            self.email_fields += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style", "noscript"):
            if tag == "script" and self._in_jsonld:
                self._in_jsonld -= 1
                self.jsonld.append("".join(self._jsonld_parts))
                self._jsonld_parts = []
            if self._skip:
                self._skip -= 1
        elif tag == "title":
            self._in_title = max(0, self._in_title - 1)
        elif tag == "body":
            self._in_body = False
        elif self._current_heading_level is not None and tag == f"h{self._current_heading_level}":
            text = re.sub(r"\s+", " ", "".join(self._heading_parts)).strip()
            if text:
                self.headings.append((self._current_heading_level, text))
            self._current_heading_level = None
            self._heading_parts = []

    def handle_data(self, data: str) -> None:
        if self._in_jsonld:
            self._jsonld_parts.append(data)
        elif self._in_title:
            self.title_parts.append(data)
        if self._current_heading_level is not None:
            self._heading_parts.append(data)
        if self._in_body and not self._skip:
            if data.strip():
                self.text_parts.append(data)

    # ── meta via overridden handle_startendtag ───────────────────────────
    def handle_startendtag(self, tag: str, attrs) -> None:
        if tag == "meta":
            a = {k.lower(): (v if v is not None else "") for k, v in attrs}
            name = (a.get("name") or a.get("property") or "").lower()
            if name:
                self.meta.append({"name": name, "content": a.get("content", "")})
        self.handle_starttag(tag, attrs)


class PageData(Dict[str, object]):
    """Parsed result for one fetched page (dict subclass for easy JSON)."""


def fetch(url: str, timeout: float = DEFAULT_TIMEOUT) -> Tuple[int, Optional[str], Optional[str], float, List[str], str]:
    """Fetch a URL. Returns (status, final_url, body, elapsed_ms, redirect_chain, content_type).

    body is None on network errors (status < 0) or non-HTML content.
    """
    start = time.time()
    redirector = _RedirectRecorder()
    opener = urllib.request.build_opener(redirector)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"})
    try:
        with opener.open(req, timeout=timeout) as resp:
            body_bytes = resp.read(MAX_HTML_BYTES)
            ctype = resp.headers.get("Content-Type", "")
            final = resp.geturl()
            elapsed = (time.time() - start) * 1000
            # Textual bodies (html, plain text, xml, json) are returned so that
            # robots.txt and sitemap.xml can be parsed; binaries yield None.
            low = ctype.lower()
            textual = (not low.strip()) or any(t in low for t in ("html", "text", "xml", "json"))
            if not textual:
                return resp.status, final, None, elapsed, redirector.chain, ctype
            return resp.status, final, body_bytes.decode("utf-8", "replace"), elapsed, redirector.chain, ctype
    except urllib.error.HTTPError as e:
        elapsed = (time.time() - start) * 1000
        body = None
        try:
            body = e.read(65536).decode("utf-8", "replace")
        except Exception:
            pass
        return e.code, getattr(e, "url", url) or url, body, elapsed, redirector.chain, e.headers.get("Content-Type", "") if e.headers else ""
    except (urllib.error.URLError, socket.timeout, ConnectionError, OSError) as e:
        elapsed = (time.time() - start) * 1000
        return -1, url, None, elapsed, [], f"network error: {getattr(e, 'reason', e) or e}"


def parse_page(page_url: str, final_url: str, html_text: str) -> PageData:
    p = PageParser(page_url)
    try:
        p.feed(html_text)
        p.close()
    except Exception:
        pass  # malformed HTML: keep whatever was collected

    def meta_val(name: str) -> str:
        for m in p.meta:
            if m["name"] == name:
                return m["content"]
        return ""

    title = re.sub(r"\s+", " ", html_mod.unescape("".join(p.title_parts))).strip()
    meta_desc = html_mod.unescape(meta_val("description")).strip()
    meta_robots = meta_val("robots").lower()

    # Annotate link anchors with their text.
    open_links: List[int] = []
    for i, ln in enumerate(p.links):
        if not ln.get("external"):
            open_links.append(i)
    # We cannot pair exact open/close with this parser, so approximate: total
    # link text is captured from <a> inner data by a second lightweight scan.
    anchors = re.findall(r"<a\b[^>]*>(.*?)</a>", html_text, re.S | re.I)
    anchor_texts = [re.sub(r"<[^>]+>", " ", a) for a in anchors]
    anchor_texts = [re.sub(r"\s+", " ", html_mod.unescape(a)).strip() for a in anchor_texts]
    for i, ln in enumerate(p.links):
        ln["text"] = anchor_texts[i] if i < len(anchor_texts) else ""

    # Monetization HTML signals are computed here to avoid storing raw HTML.
    from .monetize import extract_html_signals

    signals = extract_html_signals(html_text, page_url)

    return PageData(
        {
            "url": page_url,
            "final_url": final_url,
            "title": title,
            "meta_desc": meta_desc,
            "meta_robots": meta_robots,
            "canonical": p.canonical,
            "lang": p.lang,
            "hreflang": [list(h) for h in p.hreflang],
            "headings": [[lvl, txt] for lvl, txt in p.headings],
            "h1s": [t for lvl, t in p.headings if lvl == 1],
            "images": [{"src": im["src"] or "", "alt": im["alt"]} for im in p.images],
            "links": [dict(ln) for ln in p.links],
            "jsonld": p.jsonld,
            "forms": p.forms,
            "email_fields": p.email_fields,
            "text": re.sub(r"\s+", " ", " ".join(p.text_parts)).strip(),
            "html_signals": signals,
            "mixed_content": bool(MIXED_CONTENT_RE.search(html_text)) and page_url.startswith("https://"),
        }
    )


def load_robots(origin: str, timeout: float = DEFAULT_TIMEOUT) -> Tuple[Optional[urllib.robotparser.RobotFileParser], str]:
    robots_url = urllib.parse.urljoin(origin, "/robots.txt")
    status, _final, body, _ms, _chain, _ct = fetch(robots_url, timeout=timeout)
    rp = urllib.robotparser.RobotFileParser()
    if status == 200 and body:
        rp.parse(body.splitlines())
        return rp, body
    rp.parse([])  # missing robots.txt → allow all
    return rp, ""


def sitemap_urls_from_robots(robots_body: str, origin: str) -> List[str]:
    urls: List[str] = []
    for line in robots_body.splitlines():
        m = re.match(r"\s*sitemap\s*:\s*(\S+)", line, re.I)
        if m:
            u = normalize_url(m.group(1))
            if u:
                urls.append(u)
    return urls[:20]


def parse_sitemap(url: str, timeout: float = DEFAULT_TIMEOUT) -> Tuple[List[str], List[str]]:
    """Fetch a sitemap (plain or sitemapindex); returns (page_urls, child_sitemaps)."""
    status, _final, body, _ms, _chain, ct = fetch(url, timeout=timeout)
    if status != 200 or not body:
        return [], []
    try:
        root = ET.fromstring(re.sub(r"\s+xmlns=[^>]+", "", body[: 2 * 1024 * 1024]))
    except ET.ParseError:
        return [], []
    page_urls: List[str] = []
    children: List[str] = []
    tag = root.tag.lower()
    if tag.endswith("sitemapindex"):
        for loc in root.iter():
            if loc.tag.lower().endswith("loc") and loc.text:
                children.append(loc.text.strip())
    else:
        for loc in root.iter():
            if loc.tag.lower().endswith("loc") and loc.text:
                page_urls.append(loc.text.strip())
    return page_urls[: 2000], children[: 20]


def crawl_site(
    start_url: str,
    max_pages: int = 25,
    delay: float = DEFAULT_DELAY,
    respect_robots: bool = True,
    use_sitemap: bool = True,
    on_progress: Optional[Callable[[int, int, str], None]] = None,
) -> Dict[str, object]:
    """Crawl a site from start_url (or its sitemap) up to max_pages.

    Returns a dict: {start_url, origin, robots, sitemaps, pages, skipped,
    inlinks, duration_ms}. `skipped` records (url, reason) tuples so nothing
    is silently dropped.
    """
    start = time.time()
    norm = normalize_url(start_url)
    if not norm:
        return {"error": f"Invalid start URL: {start_url}", "pages": [], "skipped": []}
    origin = f"{urllib.parse.urlsplit(norm).scheme}://{urllib.parse.urlsplit(norm).netloc}"

    robots_body = ""
    rp: Optional[urllib.robotparser.RobotFileParser] = None
    if respect_robots:
        rp, robots_body = load_robots(norm)

    crawl_delay = None
    if rp is not None:
        try:
            cd = rp.crawl_delay("*")
            crawl_delay = float(cd) if cd else None
        except Exception:
            crawl_delay = None
    eff_delay = max(delay, crawl_delay or 0)

    sitemaps: List[str] = []
    sitemap_pages: List[str] = []
    if use_sitemap:
        sitemaps = sitemap_urls_from_robots(robots_body, origin)
        if not sitemaps:
            guess = normalize_url(f"{origin}/sitemap.xml")
            page_urls, children = parse_sitemap(guess)
            if page_urls or children:
                sitemaps = [guess]
            for child in children:
                child_urls, _ = parse_sitemap(child)
                page_urls.extend(child_urls)
            sitemap_pages = page_urls
        else:
            for sm in sitemaps:
                page_urls, children = parse_sitemap(sm)
                for child in children:
                    child_urls, _ = parse_sitemap(child)
                    page_urls.extend(child_urls)
                sitemap_pages.extend(page_urls)

    queue: List[str] = [norm]
    if use_sitemap:
        for u in sitemap_pages:
            un = normalize_url(u)
            if un and same_site(un, norm) and un not in queue:
                queue.append(un)

    seen: Dict[str, PageData] = {}
    skipped: List[Tuple[str, str]] = []
    inlinks: Dict[str, List[str]] = {}
    crawled = 0

    def report(msg: str) -> None:
        if on_progress:
            on_progress(crawled, max_pages, msg)

    while queue and crawled < max_pages:
        url = queue.pop(0)
        if url in seen:
            continue
        if rp is not None and not rp.can_fetch("*", url):
            skipped.append((url, "blocked by robots.txt"))
            continue

        report(f"Fetching {url}")
        status, final_url, body, elapsed_ms, chain, ctype_or_err = fetch(url)

        if status < 0:
            skipped.append((url, str(ctype_or_err)))
            continue
        # Parse only actual HTML pages (missing content-type is treated as HTML).
        low_ct = (ctype_or_err or "").lower()
        is_html_page = body is not None and (not low_ct.strip() or "html" in low_ct)
        if not is_html_page:
            skipped.append((url, f"non-HTML content (status {status}, {ctype_or_err or 'unknown type'})"))
            continue
        if status >= 400:
            skipped.append((url, f"HTTP {status}"))
            continue

        page = parse_page(url, final_url or url, body)
        page["status"] = status
        page["elapsed_ms"] = round(elapsed_ms)
        page["redirect_chain"] = chain
        seen[url] = page
        crawled += 1

        # Record inlinks (from this page to others we know/queue).
        for ln in page["links"]:  # type: ignore[union-attr]
            href = ln["href"]  # type: ignore[index]
            if not ln.get("external"):  # type: ignore[union-attr]
                inlinks.setdefault(str(href), []).append(url)
                if href not in seen and href not in queue and crawled < max_pages + 50:
                    queue.append(str(href))

        if crawled < max_pages:
            time.sleep(eff_delay)

    for url, page in seen.items():
        page["inlinks"] = inlinks.get(url, [])  # type: ignore[assignment]

    return {
        "start_url": norm,
        "origin": origin,
        "robots_txt_present": bool(robots_body),
        "robots_txt_body": robots_body[: 20_000],
        "crawl_delay_used_sec": eff_delay,
        "sitemaps": sitemaps,
        "sitemap_urls": sitemap_pages[: 2000],
        "pages": list(seen.values()),
        "skipped": skipped,
        "duration_ms": round((time.time() - start) * 1000),
    }
