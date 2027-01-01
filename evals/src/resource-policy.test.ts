/**
 * The recommendation policy shared by the server and the dashboard, the
 * nearest-edge distance, and the named-status validator rule.
 */
import { describe, expect, it } from "vitest";
import { composeResponse, gatherEvidence, tools, validateResponse } from "@harborline/agent-tools";
import type { EvidenceBundle } from "@harborline/agent-tools";
import {
  classifyResource,
  containingHazard,
  distanceToSegmentMeters,
  nearestPointOnGeometry,
  type LonLat,
  type NearbyResource,
  type OperationalStatus,
} from "@harborline/event-schema";
import {
  DEMO_RESOURCE_IDS,
  NOW,
  USER_LAT,
  USER_LON,
  asNearby,
  evacuationOrderEvent,
  findResource,
  seedScenario,
} from "./fixtures.js";

const { fixtures } = seedScenario();
const church = findResource(fixtures, DEMO_RESOURCE_IDS.neighborhood);

function squareAround([lon, lat]: LonLat, half = 0.002) {
  return {
    type: "Polygon" as const,
    coordinates: [
      [
        [lon - half, lat - half],
        [lon + half, lat - half],
        [lon + half, lat + half],
        [lon - half, lat + half],
        [lon - half, lat - half],
      ] as LonLat[],
    ],
  };
}

describe("shared resource policy", () => {
  it("rejects an open shelter that reports no places left, in the tool layer too", () => {
    const packed = { ...church, capacity_available: 0 };
    expect(classifyResource(church, NOW)).toBeNull();
    expect(classifyResource(packed, NOW)).toBe("full");
    const { store, ctx } = seedScenario();
    store.upsertResource(packed);
    const found = tools.get_nearby_resources(ctx, { lat: USER_LAT, lon: USER_LON, resource_type: "shelter" });
    expect(found.recommendable.map((r) => r.resource_id)).not.toContain(church.resource_id);
  });

  it("excludes a shelter inside an evacuation order of any severity, but not inside a weather warning", () => {
    const geometry = squareAround(church.location.coordinates as LonLat);
    const order = { ...evacuationOrderEvent(), severity: "moderate" as const, geometry };
    expect(containingHazard(church, [order])?.event_id).toBe(order.event_id);
    expect(containingHazard(church, [{ ...order, event_type: "weather_warning", severity: "severe" }])).toBeNull();
  });
});

describe("nearest point on a geometry", () => {
  it("is the person's own position inside a polygon, and the edge outside it", () => {
    const at: LonLat = [-121.84, 39.73];
    expect(nearestPointOnGeometry(at, squareAround(at))).toEqual({ point: at, distance_m: 0 });
    const east = nearestPointOnGeometry(at, squareAround([-121.83, 39.73]));
    expect(east.point[0]).toBeCloseTo(-121.832, 5);
    expect(east.point[1]).toBeCloseTo(39.73, 5);
    expect(east.distance_m).toBeGreaterThan(650);
    expect(east.distance_m).toBeLessThan(720);
  });

  it("handles a segment of zero length", () => {
    expect(distanceToSegmentMeters([0, 0], [0, 0.001], [0, 0.001])).toBeCloseTo(110.574, 2);
  });
});

describe("validator: a named place's status must match its record", () => {
  const named = (id: string, name: string, operational_status: OperationalStatus): NearbyResource => ({
    ...asNearby(church),
    resource_id: id,
    name,
    operational_status,
  });

  function check(answer: string, resources: NearbyResource[], composed_by: "llm" | "deterministic" = "llm") {
    const { ctx } = seedScenario();
    const question = "Where is the nearest open shelter?";
    const evidence: EvidenceBundle = {
      ...gatherEvidence(ctx, question, [USER_LON, USER_LAT]),
      resources,
      rejected_resources: [],
    };
    const base = composeResponse(question, evidence, NOW);
    return validateResponse({ ...base, answer_markdown: answer, recommended_action: "Check with officials.", composed_by }, evidence, NOW)
      .violations.filter((v) => v.startsWith("status_mismatch"));
  }

  const oak = named("a", "Oak Hall", "open");
  const elm = named("b", "St. Mary's Food and Shelter", "closed");
  const ash = named("c", "Ash Gym", "full");
  const unknown = named("d", "Fir Lodge", "unknown");

  it.each([
    ["St. Mary's Food and Shelter is open."],
    ["Go to St. Mary's Food and Shelter, which is currently open."],
    ["The nearest open shelter is St. Mary's Food and Shelter."],
    ["St. Mary's Food and Shelter is 2 km away. It is operating now."],
    ["Oak Hall and St. Mary's Food and Shelter are open."],
    ["Oak Hall is closed."],
    ["Oak Hall is not open."],
    ["Ash Gym is open."],
    ["Ash Gym is open, but Oak Hall is open too."],
    ["Fir Lodge is open."],
  ])("rejects: %s", (answer) => {
    expect(check(answer, [oak, elm, ash, unknown])).not.toEqual([]);
  });

  it.each([
    ["Oak Hall is open. St. Mary's Food and Shelter is closed."],
    ["St. Mary's Food and Shelter is not open."],
    ["Ash Gym is full, so the nearest open shelter is Oak Hall."],
    ["Ash Gym is open but full."],
    ["Oak Hall is open; the route avoids the closed part of Oleander Ave."],
    ["The record does not confirm whether Fir Lodge is open."],
    ["St. Mary's Food and Shelter is closed. Oleander Ave remains open."],
  ])("accepts: %s", (answer) => {
    expect(check(answer, [oak, elm, ash, unknown])).toEqual([]);
  });

  it("does not apply to the deterministic composer", () => {
    expect(check("Ash Gym is open.", [ash], "deterministic")).toEqual([]);
  });
});
