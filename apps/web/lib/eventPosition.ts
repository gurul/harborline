import { nearestPointOnGeometry, type CanonicalEvent, type LonLat } from "@harborline/event-schema";
import { compassDirection, formatDistance } from "./format";

/**
 * Distance from a person to the nearest edge of an event, 0 when they are
 * inside it. Never measured to the centre: a fire 6 km wide with its centre
 * 3 km away is already here. Infinity when the geometry cannot be read.
 */
export function eventDistance(event: CanonicalEvent, user: LonLat): number {
  try {
    return nearestPointOnGeometry(user, event.geometry).distance_m;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** "900 m north-east", "At your location", or null when unknown. */
export function eventWhere(event: CanonicalEvent, user: LonLat): string | null {
  try {
    const { point, distance_m } = nearestPointOnGeometry(user, event.geometry);
    if (!Number.isFinite(distance_m)) return null;
    if (distance_m < 5) return "At your location";
    return `${formatDistance(distance_m)} ${compassDirection(user, point)}`;
  } catch {
    return null;
  }
}
