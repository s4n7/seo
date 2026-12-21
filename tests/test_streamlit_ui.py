"""Streamlit UI tests (AppTest): boot the app, walk through every page,
verify no exceptions and that real data from the fixture site shows up.

Skipped automatically when streamlit is not installed — the analysis core
keeps working stdlib-only.
"""

import os
import tempfile
import unittest

try:
    from streamlit.testing.v1 import AppTest

    HAVE_STREAMLIT = True
except ImportError:  # pragma: no cover - depends on environment
    HAVE_STREAMLIT = False

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PAGE_LABELS = [
    "🏠 Overview",
    "📁 Projects",
    "🔍 Site audit",
    "🔑 Keywords",
    "💰 Monetization",
    "✍️ Article optimizer",
    "🗓️ Content planner",
    "💾 Reports & data",
]


@unittest.skipUnless(HAVE_STREAMLIT, "streamlit is not installed")
class TestStreamlitUI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from seo_studio import db
        from seo_studio.audit import run_audit
        from .fixture_server import FixtureSite

        cls.tmp = tempfile.TemporaryDirectory()
        db.set_data_home(cls.tmp.name)
        db.init_db()
        cls.site = FixtureSite()
        cls.origin = cls.site.start()
        report = run_audit(cls.origin + "/", max_pages=6)
        cls.project = db.create_project("Fixture", cls.origin)
        aid = db.create_audit(cls.project["id"], cls.origin, 6)
        db.complete_audit(aid, report, float(report["overall_score"]), str(report["grade"]))
        # seed the other tables so every page renders against real data
        from seo_studio.keywords import research
        from seo_studio.monetize import analyze_monetization
        from seo_studio.optimizer import optimize_and_save
        from seo_studio.planner import build_plan

        kw = research(seeds=["bike repair"], pages=report["pages"], max_results=30)
        db.save_keyword_set(cls.project["id"], "bike repair", "test", kw)
        db.save_monetization_report(
            cls.project["id"], aid, {"monthly_sessions": 10000},
            analyze_monetization(report, {"monthly_sessions": 10000}),
        )
        build_plan(cls.project["id"], seed_keywords=["bike repair"])
        optimize_and_save(cls.project["id"], "Test article", "Bike repair content. " * 60, "bike repair", "")

    @classmethod
    def tearDownClass(cls):
        cls.site.stop()
        cls.tmp.cleanup()

    def test_boot_and_every_page_renders(self):
        at = AppTest.from_file(os.path.join(ROOT, "streamlit_app.py"), default_timeout=120)
        at.run()
        self.assertEqual(len(at.exception), 0, at.exception)
        self.assertTrue(any("SEO Studio" in str(t.value) for t in at.title))

        for label in PAGE_LABELS:
            with self.subTest(page=label):
                at.sidebar.radio[0].set_value(label)
                at.run()
                self.assertEqual(len(at.exception), 0, [str(e.value) for e in at.exception])

    def test_audit_page_shows_fixture_results(self):
        at = AppTest.from_file(os.path.join(ROOT, "streamlit_app.py"), default_timeout=120)
        at.run()
        at.sidebar.radio[0].set_value("🔍 Site audit")
        at.run()
        self.assertEqual(len(at.exception), 0)
        # the stored fixture audit is offered in the past-audits selectbox
        sel = at.selectbox[0]
        self.assertIn(self.origin, str(sel.label) + str(sel.options))
        # select the fixture project in the sidebar
        at.sidebar.selectbox[0].set_value("Fixture")
        at.run()
        self.assertEqual(len(at.exception), 0)
        # overview reports the latest audit for the project
        at.sidebar.radio[0].set_value("🏠 Overview")
        at.run()
        body = " ".join(
            str(e.value)
            for group in (at.markdown, at.info, at.success, at.toast)
            for e in group
        )
        self.assertIn("Fixture", body)


if __name__ == "__main__":
    unittest.main()
