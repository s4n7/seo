import { describe, it, expect } from 'vitest';
import { checkCannibalization, canTransition, CONTENT_STATUSES, STATUS_TRANSITIONS } from '@/lib/planner';

describe('content planner workflow (spec §11)', () => {
  it('exposes all 8 required statuses', () => {
    expect(CONTENT_STATUSES).toEqual([
      'idea', 'researching', 'outline_ready', 'drafting',
      'seo_review', 'ready_to_publish', 'published', 'needs_update',
    ]);
  });

  it('enforces valid status transitions', () => {
    expect(canTransition('idea', 'researching')).toBe(true);
    expect(canTransition('idea', 'published')).toBe(false);
    expect(canTransition('drafting', 'seo_review')).toBe(true);
    expect(canTransition('seo_review', 'drafting')).toBe(true);
    expect(canTransition('published', 'needs_update')).toBe(true);
    expect(canTransition('needs_update', 'researching')).toBe(true);
    expect(canTransition('ready_to_publish', 'published')).toBe(true);
    expect(canTransition('published', 'idea')).toBe(false);
  });

  it('the full editorial lifecycle is walkable', () => {
    let status: string = 'idea';
    for (const next of ['researching', 'outline_ready', 'drafting', 'seo_review', 'ready_to_publish', 'published']) {
      expect(canTransition(status as never, next as never)).toBe(true);
      status = next;
    }
  });
});

describe('cannibalization guard (spec §11 — check BEFORE assigning a keyword)', () => {
  it('flags an exact duplicate keyword as high risk', () => {
    const warning = checkCannibalization('email marketing', [
      { id: '1', title: 'Email marketing guide', status: 'published', target_keyword: 'email marketing', assigned_url: 'https://example.com/a' },
    ]);
    expect(warning?.risk).toBe('high');
    expect(warning?.conflicts.length).toBe(1);
    expect(warning?.reason).toMatch(/cannibalization/i);
  });

  it('flags near-duplicate keywords (≥75% token overlap)', () => {
    const warning = checkCannibalization('best email marketing software', [
      { id: '1', title: 'Best email marketing tools', status: 'idea', target_keyword: 'best email marketing tools', assigned_url: null },
    ]);
    expect(warning).not.toBeNull();
    expect(warning?.risk).toBe('medium');
  });

  it('does not warn for genuinely different keywords', () => {
    const warning = checkCannibalization('email marketing', [
      { id: '1', title: 'Car insurance guide', status: 'published', target_keyword: 'car insurance quotes', assigned_url: null },
    ]);
    expect(warning).toBeNull();
  });

  it('ignores items without target keywords', () => {
    const warning = checkCannibalization('email marketing', [
      { id: '1', title: 'Untitled idea', status: 'idea', target_keyword: null, assigned_url: null },
    ]);
    expect(warning).toBeNull();
  });
});
