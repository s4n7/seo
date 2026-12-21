import os
import tempfile
import unittest

from seo_studio import db


class TestDb(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        db.set_data_home(self.tmp.name)
        db.init_db()

    def tearDown(self):
        self.tmp.cleanup()

    def test_project_crud(self):
        p = db.create_project("Site", "https://site.example", "note")
        self.assertEqual(p["name"], "Site")
        self.assertEqual(db.list_projects()[0]["id"], p["id"])
        db.update_project(p["id"], notes="updated")
        self.assertEqual(db.get_project(p["id"])["notes"], "updated")
        db.delete_project(p["id"])
        self.assertEqual(db.list_projects(), [])

    def test_audit_lifecycle(self):
        p = db.create_project("S", "https://s.example")
        aid = db.create_audit(p["id"], "https://s.example", 10)
        db.update_audit_progress(aid, 5, 10, "working")
        row = [a for a in db.list_audits(p["id"]) if a["id"] == aid][0]
        self.assertEqual(row["status"], "running")
        self.assertEqual(row["progress"], 5)
        db.complete_audit(aid, {"pages": [], "overall_score": 0}, 88.5, "B")
        full = db.get_audit(aid)
        self.assertEqual(full["status"], "completed")
        self.assertEqual(full["score"], 88.5)
        self.assertEqual(full["data"], {"pages": [], "overall_score": 0})

    def test_article_roundtrip_and_update(self):
        aid = db.save_article(None, "T", "content", "kw", "md", 75.0, {"score": 75.0})
        self.assertEqual(db.list_articles()[0]["title"], "T")
        db.save_article(None, "T2", "content2", "kw", "md", 80.0, {}, article_id=aid)
        arts = db.list_articles()
        self.assertEqual(len(arts), 1)
        self.assertEqual(arts[0]["title"], "T2")
        self.assertEqual(db.get_article(aid)["content"], "content2")
        db.delete_article(aid)
        self.assertEqual(db.list_articles(), [])

    def test_plan_items_save_list_update(self):
        pid = db.create_project("P", "https://p.example")["id"]
        db.save_plan_items(pid, [
            {"cluster": "C", "title": "Pillar", "keywords": ["a"], "item_type": "pillar", "due_date": "2026-01-05"},
            {"cluster": "C", "title": "Support", "keywords": ["a b"], "item_type": "supporting", "due_date": "2026-01-08"},
        ])
        items = db.list_plan_items(pid)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["keywords"], ["a"])
        db.update_plan_item(items[1]["id"], stage="draft")
        self.assertEqual(db.list_plan_items(pid)[1]["stage"], "draft")
        # replace=True wipes old items
        db.save_plan_items(pid, [{"cluster": "C", "title": "New", "keywords": []}], replace=True)
        self.assertEqual(len(db.list_plan_items(pid)), 1)

    def test_job_records(self):
        jid = db.create_job("audit", 10)
        db.update_job(jid, progress=3, message="fetching")
        job = db.get_job(jid)
        self.assertEqual(job["progress"], 3)
        db.update_job(jid, status="completed", result_id=7)
        self.assertEqual(db.get_job(jid)["status"], "completed")

    def test_report_registration(self):
        path = os.path.join(db.reports_dir(), "x.html")
        with open(path, "w") as f:
            f.write("<html></html>")
        rid = db.register_report(None, None, "audit", "html", path)
        reports = db.list_reports()
        self.assertEqual(reports[0]["id"], rid)
        self.assertEqual(reports[0]["path"], path)


if __name__ == "__main__":
    unittest.main()
