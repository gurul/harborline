/**
 * Which places may be recommended.
 *
 * One policy, shared by the server's tool layer and the web dashboard, so the
 * shelter the dashboard puts first is never one the assistant or the router
 * would refuse. Pure functions over canonical records: no store, no clock.
 */
import type { CanonicalEvent, EventType, Severity } from "./events.js";
import { resourceMaxAge, isStale } from "./freshness.js";
import { pointInGeometry, type LonLat } from "./geo.js";
import type { Resource } from "./resources.js";

/**
 * Event types that can physically block or endanger travel.
 *
 * One list, shared by the evidence planner, the deterministic composer, the
 * API service and the dashboard, so "what counts as a hazard" cannot drift
 * between the layer that retrieves records and the layer that describes them.
 */
export const HAZARD_EVENT_TYPES: EventType[] = [
  "road_closure",
  "flood",
  "evacuation_order",
  "landslide",
  "fire",
  "fire_perimeter",
  "fire_detection",
];

/** Point-in-geometry buffer, in meters. */
export const HAZARD_BUFFER_M = 30;

/**
 * Standoff radius for POINT-geometry hazards, by severity. A point geometry
 * says where a hazard is, not how big it is — an extreme event reported as a
 * single coordinate (an earthquake epicenter, a point-stamped alert) does not
 * have a 30 m footprint. The wildfire trigger-buffer literature's direction
 * applies: when extent is unknown, err conservative and widen the standoff
 * with severity rather than under-blocking.
 */
export const POINT_HAZARD_RADIUS_M: Record<Severity, number> = {
  minor: 30,
  moderate: 100,
  severe: 250,
  extreme: 500,
};

export type ResourceRejection = "stale_status" | "full" | "closed";

/**
 * Classify a resource for recommendation from its own record.
 *
 * Freshness is checked before status: a shelter reported open a day ago is not
 * evidence that it is open now. `unknown` is rejected as "closed" because the
 * record does not confirm it is open — the rejection vocabulary is fixed by the
 * REST contract, and "not confirmed open" is the honest reading of it. An
 * "open" record that reports no places left is full.
 */
export function classifyResource(resource: Resource, now: Date): ResourceRejection | null {
  if (isStale(resource.last_verified_at, resourceMaxAge(resource.resource_type), now)) {
    return "stale_status";
  }
  switch (resource.operational_status) {
    case "open":
      return resource.capacity_available !== null && resource.capacity_available <= 0
        ? "full"
        : null;
    case "full":
      return "full";
    case "closed":
    case "unknown":
      return "closed";
  }
}

/**
 * Camp Fire lesson (Feather River Hospital, 2018-11-08): a facility inside an
 * active hazard footprint is not a destination, whatever its own status record
 * says — the hospital's roster still read "open" while its staff were carrying
 * patients out through the fire. A resource sitting inside the geometry of an
 * active evacuation order, or of an active severe-or-extreme blocking hazard,
 * is therefore rejected outright, with the same severity-scaled point
 * standoffs the router uses.
 *
 * Fail closed on age: a hazard record past its freshness budget has not been
 * re-confirmed, but it has not been withdrawn either. Ignoring it would use the
 * missing update as evidence that the area is now clear.
 *
 * Callers pass active events only.
 */
export function containingHazard(
  resource: Resource,
  hazards: readonly CanonicalEvent[],
): CanonicalEvent | null {
  const at = resource.location.coordinates as LonLat;
  for (const event of hazards) {
    if (!HAZARD_EVENT_TYPES.includes(event.event_type)) continue;
    if (
      event.event_type !== "evacuation_order" &&
      event.severity !== "severe" &&
      event.severity !== "extreme"
    ) {
      continue;
    }
    const buffer =
      event.geometry.type === "Point" ? POINT_HAZARD_RADIUS_M[event.severity] : HAZARD_BUFFER_M;
    if (pointInGeometry(at, event.geometry, buffer)) return event;
  }
  return null;
}
