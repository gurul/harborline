"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import {
  CanonicalEventSchema,
  SEVERITY_RANK,
  eventDistanceMeters,
  type CanonicalEvent,
  type LonLat,
} from "@harborline/event-schema";
import {
  DEFAULT_RADIUS_M,
  MAIN_LIST_EXCLUDED_TYPES,
  STREAM_URL,
  fetchEvents,
  isMainListEvent,
  type EventsResponse,
} from "./api";

export interface LiveFeedOptions {
  lat: number;
  lon: number;
  radiusM?: number;
  /**
   * Merge the SSE stream into the cache entry. One mounted component does this
   * (the connection status in the top bar); the rest read the same entry. Every
   * extra subscriber would repeat each merge and each resync refetch.
   */
  subscribe?: boolean;
}

export function eventsQueryKey(lat: number, lon: number, radiusM: number): QueryKey {
  // Round the anchor so tiny GPS jitter does not churn the cache key.
  return ["events", lat.toFixed(3), lon.toFixed(3), radiusM] as const;
}

/** Severity desc, then freshness desc — matches the API's documented ordering. */
export function sortEvents(events: CanonicalEvent[]): CanonicalEvent[] {
  return [...events].sort((a, b) => {
    const bySeverity = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (bySeverity !== 0) return bySeverity;
    return (
      new Date(b.last_verified_at).getTime() - new Date(a.last_verified_at).getTime()
    );
  });
}

/**
 * The stream is not radius-scoped, but every cache entry is. Without this an
 * event 60 km away lands in a 5 km-filtered list. Measured to the geometry's
 * edge, as the server does: a wide fire can reach a person whose distance from
 * its centre is outside the radius. Geometry we cannot place is
 * treated as out of range — the next refetch is authoritative either way.
 */
function withinRadius(
  event: CanonicalEvent,
  anchor: LonLat,
  radiusM: number,
): boolean {
  if (!event.geometry) return false;
  try {
    return eventDistanceMeters(anchor, event) <= radiusM;
  } catch {
    return false;
  }
}

/**
 * Cap on events held in one cache entry. Stream frames arrive for the whole
 * feed's lifetime; without a cap the array grows until the tab dies. The cap
 * trims the sorted tail — lowest severity, oldest — and the next refetch is
 * authoritative anyway.
 */
export const MAX_CACHED_EVENTS = 500;

export function mergeEvent(
  previous: EventsResponse | undefined,
  incoming: CanonicalEvent,
): EventsResponse | undefined {
  // No list yet: one frame is not the list, and must not be shown as if it were.
  if (!previous) return undefined;
  const existing = previous.events;
  const index = existing.findIndex((e) => e.event_id === incoming.event_id);
  // The list holds active events; an ended one matters only if it was shown.
  if (index < 0 && incoming.status !== "active") return previous;
  const next = index >= 0 ? existing.with(index, incoming) : [...existing, incoming];
  return { events: sortEvents(next).slice(0, MAX_CACHED_EVENTS) };
}

// --- Ref-counted SSE connection --------------------------------------------

type EventListener = (event: CanonicalEvent) => void;
type StatusListener = (connected: boolean) => void;
type ResyncListener = () => void;

interface Connection {
  source: EventSource | null;
  refs: number;
  attempt: number;
  timer: number | null;
  connected: boolean;
  eventListeners: Set<EventListener>;
  statusListeners: Set<StatusListener>;
  resyncListeners: Set<ResyncListener>;
}

const connections = new Map<string, Connection>();

function backoffMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
}

function announce(connection: Connection, connected: boolean): void {
  connection.connected = connected;
  for (const listener of connection.statusListeners) listener(connected);
}

function open(url: string, connection: Connection): void {
  if (typeof window === "undefined" || connection.refs === 0) return;

  const source = new EventSource(url);
  connection.source = source;

  source.addEventListener("open", () => {
    // Frames sent while disconnected are gone: refetch instead of waiting for
    // the next poll.
    const reconnected = connection.attempt > 0;
    connection.attempt = 0;
    announce(connection, true);
    if (reconnected) for (const listener of connection.resyncListeners) listener();
  });

  source.addEventListener("feed_update", (raw: MessageEvent<string>) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.data);
    } catch {
      return;
    }
    // Validate the frame at the trust boundary, exactly as docs/API.md tells
    // third-party consumers to. The stream normally carries store-validated
    // records, but "normally" is not a contract a client should build on.
    const candidate = CanonicalEventSchema.safeParse(parsed);
    if (!candidate.success) return;
    for (const listener of connection.eventListeners) {
      listener(candidate.data);
    }
  });

  // The server drops a slow client's backlog and sends one `resync` frame:
  // every cached read is then refetched rather than patched.
  source.addEventListener("resync", () => {
    for (const listener of connection.resyncListeners) listener();
  });

  source.addEventListener("error", () => {
    announce(connection, false);
    source.close();
    connection.source = null;
    if (connection.refs === 0) return;
    const delay = backoffMs(connection.attempt++);
    connection.timer = window.setTimeout(() => {
      connection.timer = null;
      open(url, connection);
    }, delay);
  });
}

function subscribeToStream(
  url: string,
  onEvent: EventListener,
  onStatus: StatusListener,
  onResync: ResyncListener,
): () => void {
  let connection = connections.get(url);
  if (!connection) {
    connection = {
      source: null,
      refs: 0,
      attempt: 0,
      timer: null,
      connected: false,
      eventListeners: new Set(),
      statusListeners: new Set(),
      resyncListeners: new Set(),
    };
    connections.set(url, connection);
  }

  const active = connection;
  active.refs += 1;
  active.eventListeners.add(onEvent);
  active.statusListeners.add(onStatus);
  active.resyncListeners.add(onResync);
  onStatus(active.connected);

  if (!active.source && active.timer === null) open(url, active);

  return () => {
    active.eventListeners.delete(onEvent);
    active.statusListeners.delete(onStatus);
    active.resyncListeners.delete(onResync);
    active.refs -= 1;
    if (active.refs > 0) return;
    if (active.timer !== null) {
      window.clearTimeout(active.timer);
      active.timer = null;
    }
    active.source?.close();
    active.source = null;
    active.connected = false;
    connections.delete(url);
  };
}

// --- Hook -------------------------------------------------------------------

export interface LiveFeed {
  events: CanonicalEvent[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  streamConnected: boolean;
  /** True once a response has arrived, even if a later refetch failed. */
  hasData: boolean;
  /** Time of the last successful fetch or stream merge, ms since epoch; 0 if none. */
  updatedAt: number;
  refetch: () => void;
}

/**
 * TanStack Query for the event list plus an SSE overlay: every `feed_update`
 * frame is merged into the same cache entry, so the map, the feed and the
 * header all read one consistent set of records.
 */
export function useLiveFeed(options: LiveFeedOptions): LiveFeed {
  const { lat, lon, radiusM = DEFAULT_RADIUS_M, subscribe = false } = options;
  const queryClient = useQueryClient();
  const queryKey = eventsQueryKey(lat, lon, radiusM);
  const [streamConnected, setStreamConnected] = useState(false);

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchEvents(
        { lat, lon, radius_m: radiusM, exclude_types: [...MAIN_LIST_EXCLUDED_TYPES] },
        signal,
      ),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const keySignature = JSON.stringify(queryKey);

  useEffect(() => {
    if (!subscribe || typeof window === "undefined") return;
    const key = JSON.parse(keySignature) as QueryKey;
    // Anchor from the key itself, so the distance test uses exactly the
    // rounded lat/lon/radius this cache entry was fetched for.
    const [, keyLat, keyLon, keyRadiusM] = key as [string, string, string, number];
    const anchor: LonLat = [Number(keyLon), Number(keyLat)];
    return subscribeToStream(
      STREAM_URL,
      (incoming) => {
        if (!isMainListEvent(incoming)) return;
        if (!withinRadius(incoming, anchor, keyRadiusM)) return;
        // Writing to a failed query marks it successful, which would hide the
        // "cannot reach Harborline" warning over a list that is still old.
        if (queryClient.getQueryState(key)?.status === "error") {
          void queryClient.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
          return;
        }
        queryClient.setQueryData<EventsResponse>(key, (previous) =>
          mergeEvent(previous, incoming),
        );
      },
      setStreamConnected,
      () => {
        void queryClient.invalidateQueries();
      },
    );
  }, [keySignature, queryClient, subscribe]);

  // Stable between renders, so consumers' memos and the map sources only
  // recompute when the records change.
  const events = useMemo(
    // A server that ignores `exclude_types` still cannot leak detections in.
    () => (query.data ? sortEvents(query.data.events.filter(isMainListEvent)) : []),
    [query.data],
  );

  return {
    events,
    isLoading: query.isPending,
    isError: query.isError,
    error: (query.error as Error | null) ?? null,
    streamConnected,
    hasData: query.data !== undefined,
    updatedAt: query.dataUpdatedAt,
    refetch: () => {
      void query.refetch();
    },
  };
}
