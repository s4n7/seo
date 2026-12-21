import unittest

from seo_studio.audit import _page_issues, grade_for, CATEGORIES
from seo_studio.crawler import PageData

# Varied sentences so no single content term exceeds the 5.5% stuffing threshold.
CLEAN_TEXT = " ".join([
    "The quick brown fox jumps over the lazy dog near the river bank every morning.",
    "Riders carry patch kits and spare tubes on long country roads during spring.",
    "Gardeners plant tomatoes after the last frost when soil warms through.",
    "Students practice scales on pianos before breakfast and again at dusk.",
    "Bakers fold butter into dough slowly so the layers stay thin and even.",
    "Hikers refill bottles at mountain streams filtered through clean cloth.",
    "Readers mark favorite pages with paper strips instead of bending corners.",
    "Painters mix ochre with white to soften portraits painted from life.",
    "Swimmers count laps quietly while morning light crosses the pool.",
    "Baristas steam milk until it sounds like tearing paper, never boiling.",
    "Cyclists check brake pads and tire pressure before each weekly commute.",
    "Neighbors trade lemons for herbs across the fence every summer month.",
]) * 3


def make_page(**over):
    base = {
        "url": "https://example.com/page",
        "final_url": "https://example.com/page",
        "title": "A perfectly reasonable page title here",
        "meta_desc": "A meta description that has a sensible length for search results.",
        "meta_robots": "",
        "canonical": "https://example.com/page",
        "lang": "en",
        "hreflang": [],
        "headings": [[1, "Topic"], [2, "Section"]],
        "h1s": ["Topic"],
        "images": [{"src": "/a.png", "alt": "A photo"}],
        "links": [{"href": "https://example.com/", "rel": [], "text": "home", "external": False}],
        "jsonld": ['{"@context":"https://schema.org","@type":"Article"}'],
        "forms": 0,
        "email_fields": 0,
        "text": CLEAN_TEXT,
        "html_signals": {"ad_networks": [], "disclosures": [], "privacy_hits": [],
                          "affiliate_links": [], "email_capture": False, "mailto_cta": False},
        "mixed_content": False,
        "status": 200,
        "elapsed_ms": 120,
        "redirect_chain": [],
        "inlinks": ["https://example.com/"],
    }
    base.update(over)
    return PageData(base)


class TestPageIssues(unittest.TestCase):
    def test_clean_page_has_no_issues(self):
        issues, stats = _page_issues(make_page())
        self.assertEqual(issues, [])
        self.assertGreaterEqual(stats["word_count"], 300)

    def test_missing_title_meta_h1(self):
        page = make_page(title="", meta_desc="", h1s=[], headings=[])
        issues, _ = _page_issues(page)
        titles = {i["title"] for i in issues}
        self.assertIn("Missing <title>", titles)
        self.assertIn("Missing meta description", titles)
        self.assertIn("No H1 heading", titles)
        self.assertTrue(all(i["severity"] == "high" for i in issues if i["title"] == "Missing <title>"))

    def test_thin_content_and_stuffing(self):
        stuffed = " ".join(["bike"] * 30)
        page = make_page(text=stuffed, title="T", meta_desc="")
        issues, _ = _page_issues(page)
        titles = {i["title"] for i in issues}
        self.assertIn("Very thin content", titles)
        self.assertIn("Possible keyword stuffing", titles)

    def test_title_too_long(self):
        page = make_page(title="A" * 80)
        issues, _ = _page_issues(page)
        self.assertIn("Title too long", {i["title"] for i in issues})

    def test_image_alt_missing(self):
        page = make_page(images=[{"src": "/a.png", "alt": None}, {"src": "/b.png", "alt": "ok"}])
        issues, _ = _page_issues(page)
        self.assertIn("Images missing alt text", {i["title"] for i in issues})

    def test_noindex_is_high_severity(self):
        page = make_page(meta_robots="noindex, follow")
        issues, _ = _page_issues(page)
        noindex = [i for i in issues if i["title"] == "Page blocked by noindex"]
        self.assertEqual(len(noindex), 1)
        self.assertEqual(noindex[0]["severity"], "high")

    def test_broken_jsonld_flagged(self):
        page = make_page(jsonld=["{not valid json"])
        issues, _ = _page_issues(page)
        self.assertIn("Invalid JSON-LD block", {i["title"] for i in issues})

    def test_orphan_page_flagged(self):
        page = make_page(url="https://example.com/orphan", inlinks=[])
        issues, _ = _page_issues(page)
        self.assertIn("No internal inlinks (orphan risk)", {i["title"] for i in issues})

    def test_slow_page_flagged(self):
        page = make_page(elapsed_ms=4000)
        issues, _ = _page_issues(page)
        self.assertIn("Slow response (measured locally)", {i["title"] for i in issues})


class TestMethodology(unittest.TestCase):
    def test_weights_sum_to_one(self):
        total = sum(float(m["weight"]) for m in CATEGORIES.values())
        self.assertAlmostEqual(total, 1.0)

    def test_grade_bands(self):
        self.assertEqual(grade_for(95), "A")
        self.assertEqual(grade_for(85), "B")
        self.assertEqual(grade_for(75), "C")
        self.assertEqual(grade_for(65), "D")
        self.assertEqual(grade_for(10), "F")


if __name__ == "__main__":
    unittest.main()
