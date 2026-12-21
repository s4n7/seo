import unittest

from seo_studio import text as T


class TestReadability(unittest.TestCase):
    def test_easy_text_scores_high(self):
        text = "The cat sat on the mat. It looked at the bird. The bird flew away fast."
        r = T.readability(text)
        self.assertGreater(r["flesch_reading_ease"], 70)
        self.assertEqual(r["word_count"], 16)

    def test_difficult_text_scores_low(self):
        text = (
            "Notwithstanding the preceding considerations, the organizational implementation "
            "of institutional frameworks necessitates comprehensive methodological scrutiny "
            "prioritizing administrative consolidation throughout multifaceted operational hierarchies."
        )
        r = T.readability(text)
        self.assertLess(r["flesch_reading_ease"], 30)

    def test_syllable_heuristic(self):
        self.assertEqual(T.syllables("cat"), 1)
        self.assertEqual(T.syllables("table"), 2)   # ta-ble
        self.assertEqual(T.syllables("banana"), 3)  # ba-na-na

    def test_empty_text(self):
        r = T.readability("")
        self.assertEqual(r["word_count"], 1)  # max(1, 0) guard


class TestDensityAndTerms(unittest.TestCase):
    def test_keyword_density_exact(self):
        text = "bike repair is great. bike repair saves money."
        d = T.keyword_density(text, "bike repair")
        self.assertEqual(d["count"], 2)
        self.assertAlmostEqual(d["exact"], 100.0 * 4 / 8)

    def test_density_missing_keyword(self):
        self.assertEqual(T.keyword_density("nothing here", "bike")["count"], 0)

    def test_stuffiness_detects_dominant_term(self):
        text = " ".join(["bike"] * 10 + ["and", "the", "road"])
        term, density = T.stuffiness(text)
        self.assertEqual(term, "bike")
        self.assertGreater(density, 70)

    def test_top_terms_excludes_stopwords(self):
        terms = dict(T.top_terms("the cat and the dog sat with the cat", 5))
        self.assertIn("cat", terms)
        self.assertNotIn("the", terms)


class TestDuplication(unittest.TestCase):
    def test_identical_texts_jaccard_one(self):
        a = T.shingles("one two three four five six seven eight")
        b = T.shingles("one two three four five six seven eight")
        self.assertAlmostEqual(T.jaccard(a, b), 1.0)

    def test_different_texts_low_jaccard(self):
        a = T.shingles("alpha beta gamma delta epsilon zeta eta theta")
        b = T.shingles("red green blue yellow purple orange pink white")
        self.assertLess(T.jaccard(a, b), 0.2)


class TestMarkdown(unittest.TestCase):
    def test_strip_markdown(self):
        md = "# Title\n\nSome **bold** text with a [link](https://x.example) and ![alt text](img.png).\n\n```code here```"
        plain = T.strip_markdown(md)
        self.assertNotIn("#", plain)
        self.assertNotIn("**", plain)
        self.assertNotIn("```", plain)
        self.assertIn("bold", plain)
        self.assertIn("link", plain)


if __name__ == "__main__":
    unittest.main()
