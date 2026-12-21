import unittest

from seo_studio.monetize import analyze_monetization, extract_html_signals, _affiliate_tag


AFF_HTML = """
<html><body>
<a href="https://www.amazon.com/dp/B01?tag=mytag-20" rel="sponsored nofollow">lever</a>
<a href="https://clickbank.net/?hop=abc">ebook</a>
<a href="https://example.com/normal">plain internal</a>
<a href="https://example.com/?ref=123">param affiliate</a>
<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>
<p>Affiliate disclosure: we may earn a commission.</p>
<input type="email" name="email">
</body></html>
"""


class TestHtmlSignals(unittest.TestCase):
    def setUp(self):
        self.signals = extract_html_signals(AFF_HTML, "https://example.com/")

    def test_affiliate_links_detected(self):
        links = self.signals["affiliate_links"]
        hrefs = {l["href"] for l in links}
        self.assertTrue(any("amazon" in h for h in hrefs))
        self.assertTrue(any("clickbank" in h for h in hrefs))
        self.assertTrue(any("ref=123" in h for h in hrefs))
        self.assertEqual(len(links), 3)

    def test_plain_link_not_flagged(self):
        hrefs = {l["href"] for l in self.signals["affiliate_links"]}
        self.assertNotIn("https://example.com/normal", hrefs)

    def test_ad_network_signature(self):
        self.assertIn("Google AdSense", self.signals["ad_networks"])

    def test_disclosure_and_email_capture(self):
        self.assertTrue(self.signals["disclosures"])
        self.assertTrue(self.signals["email_capture"])

    def test_affiliate_tag_by_domain_and_param(self):
        self.assertEqual(_affiliate_tag("https://amzn.to/xyz"), "Amazon Associates")
        self.assertEqual(_affiliate_tag("https://shop.example/?tag=abc"), "tracking param (tag)")
        self.assertIsNone(_affiliate_tag("https://example.com/page"))


class TestAnalysis(unittest.TestCase):
    def _pages(self):
        return [
            {
                "url": "https://example.com/",
                "title": "Home",
                "text": "welcome",
                "html_signals": extract_html_signals(AFF_HTML, "https://example.com/"),
                "forms": 1,
                "stats": {"schema_types": ["Product"]},
            },
            {
                "url": "https://example.com/about",
                "title": "About",
                "text": "about us and privacy policy and contact",
                "html_signals": {"ad_networks": [], "disclosures": [], "privacy_hits": ["privacy policy"],
                                  "affiliate_links": [], "email_capture": False, "mailto_cta": False},
                "forms": 0,
                "stats": {"schema_types": []},
            },
            {
                "url": "https://example.com/post-with-aff-no-disclosure",
                "title": "Post",
                "text": "recommendation",
                "html_signals": {
                    "ad_networks": [], "disclosures": [], "privacy_hits": [],
                    "affiliate_links": [{"href": "https://www.amazon.com/dp/2?tag=x", "network": "Amazon Associates", "rel": ""}],
                    "email_capture": False, "mailto_cta": False,
                },
                "forms": 0,
                "stats": {"schema_types": []},
            },
        ]

    def test_measured_affiliate_numbers(self):
        report = analyze_monetization({"pages": self._pages()}, {})
        aff = report["affiliate"]
        self.assertEqual(aff["pages_with_affiliate_links"], 2)
        self.assertEqual(aff["total_affiliate_links"], 4)
        self.assertEqual(aff["pages_with_disclosure"], 1)
        self.assertIn("Amazon Associates", aff["networks"])
        # one affiliate link has no rel attribute → dofollow (2 in AFF_HTML:
        # clickbank + ref=123, plus the untagged amazon link on post 3)
        self.assertEqual(aff["rel_hygiene"]["dofollow"], 3)

    def test_trust_pages_detected(self):
        report = analyze_monetization({"pages": self._pages()}, {})
        trust = report["ads"]["adsense_readiness"]
        self.assertTrue(trust["about"])
        self.assertTrue(trust["privacy"])

    def test_disclosure_and_rel_recommendations_fire(self):
        report = analyze_monetization({"pages": self._pages()}, {})
        titles = [r["title"] for r in report["recommendations"]]
        self.assertTrue(any("rel=\"sponsored\"" in t for t in titles))
        self.assertTrue(any("disclosure" in t.lower() for t in titles))

    def test_revenue_model_math(self):
        report = analyze_monetization({"pages": self._pages()}, {
            "monthly_sessions": 20000,
            "display_rpm": [10, 10, 10],
            "affiliate_conversion_pct": [2, 2, 2],
            "commission_per_sale": 25,
            "money_page_share_pct": 60,
        })
        mid = report["revenue_model"]["scenarios"][1]
        # display: 20 × $10 = $200 ; affiliate: 12000 × 2% × $25 = $6000
        self.assertEqual(mid["monthly_display"], 200)
        self.assertEqual(mid["monthly_affiliate"], 6000)
        self.assertEqual(mid["monthly_total"], 6200)
        self.assertIn("Planning assumptions", report["revenue_model"]["assumptions"]["disclaimer"])

    def test_revenue_model_without_sessions_asks_for_input(self):
        report = analyze_monetization({"pages": self._pages()}, {})
        self.assertIsNone(report["revenue_model"]["scenarios"][0]["monthly_total"])
        self.assertIn("Enter your monthly sessions", report["revenue_model"]["scenarios"][0]["note"])

    def test_empty_audit_degrades_gracefully(self):
        report = analyze_monetization(None, {})
        self.assertEqual(report["basis"]["pages_analyzed"], 0)
        self.assertGreaterEqual(len(report["recommendations"]), 1)
        self.assertIn("no crawl data", report["basis"]["source"])

    def test_score_bounds(self):
        report = analyze_monetization({"pages": self._pages()}, {})
        self.assertTrue(0 <= report["monetization_score"] <= 100)


if __name__ == "__main__":
    unittest.main()
