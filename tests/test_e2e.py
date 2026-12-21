"""End-to-end: crawl the local fixture site → audit → opportunities →
keywords → monetization → optimizer → planner → reports, all offline."""

import os
import tempfile
import unittest

from seo_studio import db, reports as R
from seo_studio.audit import run_audit
from seo_studio.crawler import crawl_site
from seo_studio.keywords import research
from seo_studio.monetize import analyze_monetization
from seo_studio.opportunities import build_opportunities
from seo_studio.planner import build_plan

from .fixture_server import FixtureSite


class TestEndToEnd(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        db.set_data_home(cls.tmp.name)
        db.init_db()
        cls.site = FixtureSite()
        cls.origin = cls.site.start()

    @classmethod
    def tearDownClass(cls):
        cls.site.stop()
        cls.tmp.cleanup()

    def test_01_crawl(self):
        result = crawl_site(self.origin + "/", max_pages=10, delay=0.01)
        urls = {p["url"] for p in result["pages"]}
        self.assertIn(f"{self.origin}/", urls)
        self.assertIn(f"{self.origin}/about", urls)
        self.assertIn(f"{self.origin}/post1", urls)
        # post2 is in the sitemap but not linked → still crawled via sitemap
        self.assertIn(f"{self.origin}/post2", urls)
        # robots-blocked page must NOT be crawled even though it is linked
        self.assertNotIn(f"{self.origin}/private/secret", urls)
        skipped = dict(result["skipped"])
        self.assertIn(f"{self.origin}/private/secret", skipped)
        self.assertIn("robots.txt", skipped[f"{self.origin}/private/secret"])
        # sitemap discovered via robots.txt
        self.assertEqual(result["sitemaps"], [f"{self.origin}/sitemap.xml"])
        # affiliate + adsense signals extracted from home
        home = next(p for p in result["pages"] if p["url"] == f"{self.origin}/")
        self.assertTrue(home["html_signals"]["affiliate_links"])
        self.assertIn("Google AdSense", home["html_signals"]["ad_networks"])
        self.assertTrue(home["html_signals"]["disclosures"])

    def test_02_audit(self):
        report = run_audit(self.origin + "/", max_pages=10)
        self.assertNotIn("error", report)
        self.assertGreaterEqual(len(report["pages"]), 4)
        self.assertTrue(0 <= report["overall_score"] <= 100)
        self.assertIn(report["grade"], "ABCDF")
        titles = {i["title"] for i in report["site_issues"]}
        self.assertIn("Sitemap orphans", titles)  # post2 has no inlinks
        pages_by_url = {p["url"]: p for p in report["pages"]}
        post1 = pages_by_url[f"{self.origin}/post1"]
        post1_titles = {i["title"] for i in post1["issues"]}
        self.assertIn("Thin content", post1_titles)          # ~20 words
        self.assertIn("Missing meta description", post1_titles)
        self.assertIn("Images missing alt text", post1_titles)
        self.assertLess(post1["score"]["overall"], 90)
        # scores for every category present
        for cat in ("technical", "on_page", "content", "structure"):
            self.assertIn(cat, report["category_scores"])
        self.audit_report = report
        TestEndToEnd.report = report

    def test_03_opportunities(self):
        report = getattr(TestEndToEnd, "report", None) or run_audit(self.origin + "/", max_pages=10)
        opps = build_opportunities(report)
        self.assertTrue(opps)
        blobs = " ".join(o["title"] + o["description"] for o in opps)
        self.assertIn("thin", blobs.lower())
        self.assertTrue(all(o["priority"] in ("high", "medium", "low") for o in opps))
        # sorted: high first
        priorities = [o["priority"] for o in opps]
        self.assertEqual(priorities, sorted(priorities, key={"high": 0, "medium": 1, "low": 2}.get))

    def test_04_keywords_from_crawl(self):
        report = getattr(TestEndToEnd, "report", None) or run_audit(self.origin + "/", max_pages=10)
        result = research(seeds=["bike repair"], pages=report["pages"])
        self.assertIn("corpus mining", result["sources"])
        mined = [k for k in result["keywords"] if k["corpus_frequency"]]
        self.assertTrue(mined)
        self.assertTrue(all(k["volume"] is None for k in result["keywords"]))

    def test_05_monetization(self):
        report = getattr(TestEndToEnd, "report", None) or run_audit(self.origin + "/", max_pages=10)
        result = analyze_monetization(report, {"monthly_sessions": 10000})
        aff = result["affiliate"]
        self.assertGreaterEqual(aff["pages_with_affiliate_links"], 1)
        self.assertIn("Amazon Associates", aff["networks"])
        self.assertEqual(aff["rel_hygiene"]["sponsored"], 1)  # fixture link has rel=sponsored
        self.assertIn("Google AdSense", result["ads"]["networks_detected"])
        mid = result["revenue_model"]["scenarios"][1]
        self.assertIsNotNone(mid["monthly_total"])
        recs = " ".join(r["title"] for r in result["recommendations"])
        self.assertTrue(recs)

    def test_06_planner(self):
        project = db.create_project("Fixture", self.origin)
        items = build_plan(project["id"], seed_keywords=["bike repair", "bike maintenance"])
        self.assertGreaterEqual(len(items), 6)
        clusters = {i["cluster"] for i in items}
        self.assertGreaterEqual(len(clusters), 2)
        pillars = [i for i in items if i["item_type"] == "pillar"]
        self.assertGreaterEqual(len(pillars), 2)
        stored = db.list_plan_items(project["id"])
        self.assertEqual(len(stored), len(items))
        self.assertTrue(all(i["due_date"] for i in stored))

    def test_07_reports_written(self):
        report = getattr(TestEndToEnd, "report", None) or run_audit(self.origin + "/", max_pages=10)
        files = R.save_audit_report(report, None, None)
        kinds = {f["format"] for f in files}
        self.assertEqual(kinds, {"html", "csv", "json"})
        for f in files:
            self.assertTrue(os.path.isfile(f["path"]))
            self.assertGreater(os.path.getsize(f["path"]), 500, f["path"])
        # HTML report must contain the real measured numbers
        html = open([f["path"] for f in files if f["format"] == "html"][0], encoding="utf-8").read()
        self.assertIn(str(report["overall_score"]), html)
        self.assertIn(report["target"], html)
        self.assertIn("methodology", html.lower())
        # CSV has one row per page
        csv_path = [f["path"] for f in files if f["format"] == "csv"][0]
        rows = open(csv_path, encoding="utf-8").read().strip().splitlines()
        self.assertEqual(len(rows), len(report["pages"]) + 1)


if __name__ == "__main__":
    unittest.main()
