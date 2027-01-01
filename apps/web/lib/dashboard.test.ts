import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanonicalEvent, LonLat, NearbyResource } from "@harborline/event-schema";
import { DEFAULT_RADIUS_M, fetchResources } from "./api";
import { eventDistance, eventWhere } from "./eventPosition";
import { isSourceFailing } from "./queries";
import { rankShelters } from "./ranking";
import { mergeEvent } from "./useLiveFeed";

const NOW = new Date("2026-08-02T12:00:00Z");
const ME: LonLat = [-121.84, 39.73];
const SHELTER_AT: LonLat = [-121.846, 39.7525];

const shelter: NearbyResource = {
  resource_id: "s1",
  resource_type: "shelter",
  name: "Oak Hall",
  location: { type: "Point", coordinates: SHELTER_AT },
  address: null,
  operational_status: "open",
  capacity_total: 100,
  capacity_available: 50,
  accessibility_features: [],
  health_advisory: null,
  pet_policy: null,
  contact_information: null,
  last_verified_at: "2026-08-02T11:50:00Z",
  provider: "Test",
  provider_tier: "B",
  source_url: null,
  distance_m: 2_500,
};

function square([lon, lat]: LonLat, half: number): CanonicalEvent["geometry"] {
  return {
    type: "Polygon",
    coordinates: [
      [
        [lon - half, lat - half],
        [lon + half, lat - half],
        [lon + half, lat + half],
        [lon - half, lat + half],
        [lon - half, lat - half],
      ],
    ],
  };
}

function event(over: Partial<CanonicalEvent>): CanonicalEvent {
  return {
    event_id: "e1",
    event_type: "fire",
    severity: "severe",
    status: "active",
    last_verified_at: "2026-08-02T11:55:00Z",
    geometry: square(SHELTER_AT, 0.002),
    ...over,
  } as CanonicalEvent;
}

const rank = (events: CanonicalEvent[], resource = shelter) => rankShelters([resource], events, [], NOW);

describe("rankShelters", () => {
  it("recommends a clear, open shelter", () => {
    expect(rank([]).recommended?.resource_id).toBe("s1");
  });

  it.each<[string, Partial<CanonicalEvent>]>([
    ["a moderate evacuation order", { event_type: "evacuation_order", severity: "moderate" }],
    ["a severe satellite fire detection", { event_type: "fire_detection" }],
    ["a severe fire reported as a point 200 m away", { geometry: { type: "Point", coordinates: [-121.846, 39.7543] } }],
  ])("leaves out a shelter inside %s", (_label, over) => {
    expect(rank([event(over)]).excluded[0]?.reason).toBe("inside_hazard");
  });

  it("does not leave out a shelter for an area-wide weather warning or an ended fire", () => {
    expect(rank([event({ event_type: "weather_warning" })]).recommended).not.toBeNull();
    expect(rank([event({ status: "expired" })]).recommended).not.toBeNull();
  });

  it("keeps the dashboard's own words for an unknown status", () => {
    expect(rank([], { ...shelter, operational_status: "unknown" }).excluded[0]?.reason).toBe("status_unknown");
  });
});

describe("event position", () => {
  it("measures to the edge, and says so when the person is inside", () => {
    const wide = event({ geometry: square([ME[0] + 0.03, ME[1]], 0.025) });
    expect(eventDistance(wide, ME)).toBeLessThan(450);
    expect(eventWhere(wide, ME)).toMatch(/^\d+ m east$/);
    expect(eventWhere(event({ geometry: square(ME, 0.01) }), ME)).toBe("At your location");
  });
});

describe("live feed merge", () => {
  it("never turns one stream frame into the whole list", () => {
    expect(mergeEvent(undefined, event({}))).toBeUndefined();
  });

  it("updates a shown event when it ends, and ignores an ended one that was not shown", () => {
    const list = { events: [event({})] };
    expect(mergeEvent(list, event({ status: "expired" }))?.events[0]?.status).toBe("expired");
    expect(mergeEvent(list, event({ event_id: "e2", status: "expired" }))).toBe(list);
    expect(mergeEvent(list, event({ event_id: "e2" }))?.events).toHaveLength(2);
  });
});

describe("requests and source health", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("searches for shelters in the radius the dashboard states", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ resources: [] })));
    vi.stubGlobal("fetch", fetchMock);
    await fetchResources({ lat: ME[1], lon: ME[0] });
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get("radius_m")).toBe(String(DEFAULT_RADIUS_M));
  });

  it("does not call a source that was never tried a failure", () => {
    const source = {
      id: "x", label: "X", healthy: false, last_success_at: null, last_error: null,
      consecutive_failures: 0, circuit_open: false, last_success_records: null,
    };
    expect(isSourceFailing(source)).toBe(false);
    expect(isSourceFailing({ ...source, consecutive_failures: 1 })).toBe(true);
  });
});
