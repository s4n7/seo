/**
 * Readability metrics (deterministic, no AI).
 * Flesch Reading Ease + supporting statistics.
 */

const VOWEL_GROUPS = /[aeiouy]+/gi;

export function countSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  let s = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').match(VOWEL_GROUPS)?.length ?? 0;
  s = Math.max(1, s);
  return s;
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export interface ReadabilityResult {
  fleschScore: number | null;
  label: string;
  avgSentenceLength: number | null;
  avgSyllablesPerWord: number | null;
  complexWordRatio: number | null;
  words: number;
  sentences: number;
}

export function readabilityLabel(score: number): string {
  if (score >= 90) return 'Very easy (5th grade)';
  if (score >= 80) return 'Easy (6th grade)';
  if (score >= 70) return 'Fairly easy (7th grade)';
  if (score >= 60) return 'Plain English (8-9th grade)';
  if (score >= 50) return 'Fairly difficult (10-12th grade)';
  if (score >= 30) return 'Difficult (college)';
  return 'Very difficult (college graduate)';
}

/** 0-100 "readability for web" score: Flesch rescaled (Flesch 60+ maps high). */
export function readabilityScoreForScoring(flesch: number | null): number {
  if (flesch === null) return 50;
  // Web content sweet spot: Flesch 60-80.
  if (flesch >= 80) return 100;
  if (flesch >= 60) return 90;
  if (flesch >= 50) return 75;
  if (flesch >= 40) return 60;
  if (flesch >= 30) return 45;
  return 30;
}

export function analyzeReadability(text: string): ReadabilityResult {
  const words = text.split(/\s+/).filter((w) => /[a-zA-Z]/.test(w));
  const sentences = splitSentences(text);
  if (words.length < 30 || sentences.length === 0) {
    return { fleschScore: null, label: 'Not enough text', avgSentenceLength: null, avgSyllablesPerWord: null, complexWordRatio: null, words: words.length, sentences: sentences.length };
  }

  const totalSyllables = words.reduce((acc, w) => acc + countSyllables(w), 0);
  const complexWords = words.filter((w) => countSyllables(w) >= 3).length;
  const wps = words.length / sentences.length;
  const spw = totalSyllables / words.length;
  const flesch = Math.round((206.835 - 1.015 * wps - 84.6 * spw) * 10) / 10;

  return {
    fleschScore: Math.max(0, Math.min(100, flesch)),
    label: readabilityLabel(flesch),
    avgSentenceLength: Math.round(wps * 10) / 10,
    avgSyllablesPerWord: Math.round(spw * 100) / 100,
    complexWordRatio: Math.round((complexWords / words.length) * 1000) / 1000,
    words: words.length,
    sentences: sentences.length,
  };
}
