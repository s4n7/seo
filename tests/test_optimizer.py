import unittest

from seo_studio.optimizer import analyze_article, generate_meta_desc, title_variants


GOOD_TITLE = "How to Fix a Flat Bike Tire: A Complete Step-by-Step Guide"

GOOD_BODY = """## Why tires go flat

Punctures happen when glass, thorns or sharp gravel cut through the rubber. Most flats on
city bikes are slow leaks caused by tiny shards embedded in the tread. Check your tire
after every ride across debris and you will catch most problems early before you need to
fix a flat bike tire on the roadside in the rain. Commuters who ride daily through
industrial neighborhoods report far more punctures than weekend riders, simply because
their tires collect more debris per week and the casing wears thinner over the same miles.

## Tools you need

- Tire levers
- A patch kit or spare tube
- A pump
- A bucket of soapy water for finding slow leaks

To fix a flat bike tire you first remove the wheel, then insert the lever under the bead.
Work slowly around the rim so the tire pops off without pinching the tube. Run a finger
inside the tire casing to find the offending shard before installing the new tube,
otherwise the same piece of glass will cut the fresh rubber within a week and you will
repeat the whole job on the shoulder of a busy road. Keep a small brush handy to sweep
the inside of the casing clean; a dry rag often misses the smallest slivers, and those
slivers cause the mystery leaks nobody can reproduce at the workbench.

## Patching the tube

Roughen the area with sandpaper, apply a thin layer of glue, wait until it is tacky, then
press the patch down hard for thirty seconds. Inflating slightly helps the tube hold its
shape while you reinstall it inside the tire. Patch kits cost a fraction of a new tube and
a practiced hand can finish the repair in under five minutes, which matters when you carry
only one spare and the forecast looks threatening. Date your patches with a marker so you
know which repairs have survived a full season; a patch older than a year deserves an
inspection before the next long ride, because rubber cement slowly loses its grip.

## Reinstalling the wheel

Drop the wheel back into the dropouts and confirm the brakes sit centered on the rim.
Close the quick release firmly enough that it leaves a mark on your palm. Spin the wheel
and watch the brake pads; any rub means the axle is not fully seated, so loosen the quick
release, seat the axle with your body weight, and tighten again before riding away.

## Preventing future flats

- Use tire liners for daily commuting
- Keep pressure at the rated maximum, checked weekly
- Replace worn tires instead of gambling on them
- Store the bike away from ozone sources like motors and heaters, which age the rubber

Riders who follow the maintenance schedule above report dramatically fewer roadside
stops. The routine takes ten minutes a week and pays for itself the first time you avoid
a walk home in the rain with a dead tire and a missed dinner reservation.

See also our guides on [brake adjustment](/brakes), [wheel truing](/truing), and
[choosing commuter tires](/tires).
![A patched inner tube](/images/patched-tube.jpg)
"""


class TestAnalyzer(unittest.TestCase):
    def test_good_article_scores_well(self):
        r = analyze_article(GOOD_TITLE, GOOD_BODY, "fix a flat bike tire", "")
        self.assertGreaterEqual(r["score"], 70, msg=str([(c["check"], c["detail"]) for c in r["checks"]]))
        self.assertEqual(r["word_count"], r["readability"]["word_count"])

    def test_title_length_check(self):
        r = analyze_article("x", "some content here " * 40, "kw", "")
        titles = [c for c in r["checks"] if c["check"].startswith("Title length")]
        self.assertTrue(titles and not titles[0]["passed"])

    def test_missing_keyword_flagged(self):
        r = analyze_article("A title about cooking at home", "Cooking pasta and sauce at home is fun. " * 30, "bike repair", "")
        fails = {c["check"] for c in r["checks"] if not c["passed"]}
        self.assertIn("Keyword in title", fails)

    def test_generated_meta_desc_from_content(self):
        md = generate_meta_desc(
            "Punctures happen when glass cuts through the rubber of your tire and causes a slow leak overnight.",
            "flat tire",
        )
        self.assertLessEqual(len(md), 160)
        self.assertTrue(md[0].isupper())

    def test_generated_meta_prefers_keyword_sentence(self):
        md = generate_meta_desc(
            "Intro without the term. Fix a flat bike tire in ten minutes using levers and a patch kit.",
            "fix a flat bike tire",
        )
        self.assertIn("fix a flat bike tire", md.lower())

    def test_title_variants_reasonable(self):
        for t in title_variants("fix a flat tire"):
            self.assertGreaterEqual(len(t), 20)
            self.assertLessEqual(len(t), 70)


class TestSaveAndLoad(unittest.TestCase):
    def test_save_and_reload_roundtrip(self):
        import tempfile

        from seo_studio import db
        from seo_studio.optimizer import optimize_and_save

        with tempfile.TemporaryDirectory() as tmp:
            db.set_data_home(tmp)
            db.init_db()
            aid, analysis = optimize_and_save(None, GOOD_TITLE, GOOD_BODY, "fix a flat bike tire")
            self.assertTrue(analysis["saved"])
            loaded = db.get_article(aid)
            self.assertEqual(loaded["title"], GOOD_TITLE)
            self.assertEqual(loaded["keyword"], "fix a flat bike tire")
            self.assertIn("fix a flat bike tire", loaded["meta_desc"].lower())
            self.assertIsNotNone(loaded["score"])
            # update path
            aid2, _ = optimize_and_save(None, "New title", GOOD_BODY, "kw", article_id=aid)
            self.assertEqual(aid2, aid)
            self.assertEqual(db.get_article(aid)["title"], "New title")


if __name__ == "__main__":
    unittest.main()
