import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiGet, counterRowSchema, heroStatsRowSchema, query, synergyRowSchema } from "./api";
import { retryLater } from "./retry";

const DAY = 24 * 3600;

/**
 * Rounded to the start of the day (UTC): the request stays the same all day, for everyone, so the
 * API answers from its cache in 0.1 s instead of counting for up to 10 s.
 */
export function sinceDays(days: number): number {
  return (Math.floor(Date.now() / 1000 / DAY) - days) * DAY;
}

export type Filters = { days: number; minBadge: number | null; maxBadge: number | null };
export const defaultFilters: Filters = { days: 14, minBadge: null, maxBadge: null };

export function filterParams(f: Filters) {
  return {
    min_unix_timestamp: sinceDays(f.days),
    min_average_badge: f.minBadge ?? undefined,
    max_average_badge: f.maxBadge ?? undefined,
  };
}

export const heroStatsPath = (filters: Filters) => `/v1/analytics/hero-stats${query(filterParams(filters))}`;
export const countersPath = (filters: Filters) => `/v1/analytics/hero-counter-stats${query({ ...filterParams(filters), min_matches: 100 })}`;
export const synergiesPath = (filters: Filters) => `/v1/analytics/hero-synergy-stats${query({ ...filterParams(filters), min_matches: 100 })}`;

export function useHeroStats(filters: Filters) {
  return useQuery({
    queryKey: ["hero-stats", filters],
    queryFn: () => apiGet(heroStatsPath(filters), z.array(heroStatsRowSchema)),
    refetchInterval: retryLater,
  });
}

// The counter and synergy endpoints have no hero filter; one answer serves every hero.
export function useCounters(filters: Filters) {
  return useQuery({
    queryKey: ["hero-counters", filters],
    queryFn: () => apiGet(countersPath(filters), z.array(counterRowSchema)),
  });
}

export function useSynergies(filters: Filters) {
  return useQuery({
    queryKey: ["hero-synergies", filters],
    queryFn: () => apiGet(synergiesPath(filters), z.array(synergyRowSchema)),
  });
}
