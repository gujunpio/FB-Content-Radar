import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCORING_CONFIG,
  computeEngagement,
  computeHotScore,
  computeMedian,
  type ScoringConfig,
} from '../scoring.js';

describe('scoring engine (Section 9)', () => {
  it('computes weighted engagement skipping null terms without inventing values', () => {
    expect(
      computeEngagement({ reactions: 100, comments: 20, shares: 10 }, DEFAULT_SCORING_CONFIG),
    ).toBe(100 + 3 * 20 + 5 * 10);

    expect(
      computeEngagement({ reactions: 100, comments: null, shares: null }, DEFAULT_SCORING_CONFIG),
    ).toBe(100);

    expect(
      computeEngagement({ reactions: null, comments: null, shares: null }, DEFAULT_SCORING_CONFIG),
    ).toBe(0);
  });

  it('computes exact median for odd, even, and empty arrays', () => {
    expect(computeMedian([])).toBe(0);
    expect(computeMedian([50, 10, 30])).toBe(30);
    expect(computeMedian([10, 20, 30, 40])).toBe(25);
  });

  it('computes exact Section 9 hot_score formula with outlier cap, velocity, and 36h half-life', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    const result = computeHotScore(
      {
        metrics: { reactions: 120, comments: 34, shares: 10 },
        postedAt: '2026-12-29T00:00:00.000Z', // 36h ago -> exact half-life decay = 0.5
        firstSeenAt: '2026-12-29T01:00:00.000Z',
        now,
        groupMedianE30d: 50,
        previousEngagement: 200,
        hoursBetweenSnapshots: 2,
      },
      DEFAULT_SCORING_CONFIG,
    );

    const expectedE = 120 + 3 * 34 + 5 * 10; // 272
    const expectedOutlier = Math.min(expectedE / 50, 10); // 5.44
    const expectedVel = (expectedE - 200) / 2; // 36
    const expectedScore =
      Math.log(1 + expectedE) *
      (1 + expectedOutlier / 5) *
      (1 + Math.log(1 + expectedVel) / 5) *
      0.5;

    expect(result.engagement).toBe(expectedE);
    expect(result.ageHours).toBeCloseTo(36, 5);
    expect(result.outlier).toBeCloseTo(expectedOutlier, 5);
    expect(result.velocity).toBeCloseTo(expectedVel, 5);
    expect(result.decay).toBeCloseTo(0.5, 5);
    expect(result.score).toBeCloseTo(expectedScore, 5);
  });

  it('clamps age_h to >= 1 hour, floors median at 10, and caps outlier at 10', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    const result = computeHotScore(
      {
        metrics: { reactions: 5000, comments: null, shares: null },
        postedAt: '2026-12-30T11:55:00.000Z', // 5 minutes ago -> clamped to 1h
        firstSeenAt: '2026-12-30T11:56:00.000Z',
        now,
        groupMedianE30d: 2, // floored at 10
      },
      DEFAULT_SCORING_CONFIG,
    );

    expect(result.ageHours).toBe(1);
    expect(result.outlier).toBe(10);
    expect(result.velocity).toBe(0);
    expect(result.score).toBeGreaterThan(0);
  });

  it('respects custom configurable scoring weights and half-life', () => {
    const customConfig: ScoringConfig = {
      ...DEFAULT_SCORING_CONFIG,
      reactionWeight: 2,
      commentWeight: 1,
      shareWeight: 1,
      halfLifeHours: 12,
    };

    const now = new Date('2026-12-30T12:00:00.000Z');
    const fastDecay = computeHotScore(
      {
        metrics: { reactions: 100, comments: 0, shares: 0 },
        postedAt: '2026-12-29T12:00:00.000Z', // 24h -> 2 half-lives = 0.25
        firstSeenAt: '2026-12-29T12:00:00.000Z',
        now,
        groupMedianE30d: 20,
      },
      customConfig,
    );

    expect(fastDecay.engagement).toBe(200);
    expect(fastDecay.decay).toBeCloseTo(0.25, 5);
  });
});
