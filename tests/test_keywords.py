import unittest

from seo_studio.keywords import (
    classify_intent, expand_seed, mine_corpus, research, _difficulty_heuristic,
)


class TestIntent(unittest.TestCase):
    def test_transactional(self):
        self.assertEqual(classify_intent("buy bike helmet online"), "transactional")

    def test_commercial(self):
        self.assertEqual(classify_intent("best bike helmet 2026"), "commercial")
        self.assertEqual(classify_intent("garmin vs wahoo comparison"), "commercial")

    def test_informational(self):
        self.assertEqual(classify_intent("how to fix a flat tire"), "informational")

    def test_navigational(self):
        self.assertEqual(classify_intent("strava login"), "navigational")


class TestExpansion(unittest.TestCase):
    def test_generates_variants(self):
        kws = expand_seed("electric bikes")
        phrases = [k["phrase"] for k in kws]
        self.assertIn("electric bikes", phrases)
        self.assertIn("best electric bikes", phrases)
        self.assertIn("how to electric bikes", phrases)
        self.assertTrue(any("guide" in p for p in phrases))
        self.assertTrue(any("vs" in p for p in phrases))
        self.assertTrue(any(p.endswith("2026") for p in phrases))

    def test_no_duplicates(self):
        kws = expand_seed("coffee")
        phrases = [k["phrase"] for k in kws]
        self.assertEqual(len(phrases), len(set(phrases)))

    def test_every_keyword_has_honesty_fields(self):
        for k in expand_seed("coffee"):
            self.assertIsNone(k["volume"])           # never fabricated
            self.assertIn("heuristic", k["difficulty_note"])
            self.assertIn("intent", k)

    def test_difficulty_bounds(self):
        for phrase in ["bike", "best bike", "best carbon gravel bike frame for racing"]:
            self.assertTrue(5 <= _difficulty_heuristic(phrase) <= 95)


class TestCorpusMining(unittest.TestCase):
    PAGES = [
        {"text": "bike repair is easy when you know bike repair basics and have bike tools ready"},
        {"text": "bike tools and bike repair basics make maintenance simple"},
    ]

    def test_mines_recurring_ngrams(self):
        kws = mine_corpus(self.PAGES)
        phrases = {k["phrase"] for k in kws}
        self.assertIn("bike repair", phrases)
        self.assertIn("bike tools", phrases)
        for k in kws:
            self.assertIsNotNone(k["corpus_frequency"])
            self.assertEqual(k["source"], "mined from your pages")

    def test_full_research_combines_sources(self):
        result = research(seeds=["bike repair"], pages=self.PAGES)
        self.assertIn("seed expansion", result["sources"])
        self.assertIn("corpus mining", result["sources"])
        self.assertGreater(result["count"], 30)
        self.assertIn("never fabricates", result["methodology"])


class TestOpportunityOrdering(unittest.TestCase):
    def test_transactional_beats_informational_from_same_seed(self):
        # "bike pricing" (transactional) vs "bike guide" (informational) are
        # both generated from the seed "bike": transactional intent carries
        # more monetization value, so its opportunity score must be higher.
        r = research(seeds=["bike"], max_results=200)
        pricing = next(k for k in r["keywords"] if k["phrase"] == "bike pricing")
        guide = next(k for k in r["keywords"] if k["phrase"] == "bike guide")
        self.assertEqual(pricing["intent"], "transactional")
        self.assertEqual(guide["intent"], "informational")
        self.assertGreater(float(pricing["opportunity"]), float(guide["opportunity"]))

    def test_transactional_queries_are_harder_heuristic(self):
        self.assertGreater(_difficulty_heuristic("bike pricing"), _difficulty_heuristic("bike guide"))


if __name__ == "__main__":
    unittest.main()
