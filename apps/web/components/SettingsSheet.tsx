"use client";

import { useEffect, useRef } from "react";
import { FALLBACK_LABEL, formatCoordinates } from "../lib/geo";
import { ACCESS_NEEDS, type AccessNeed } from "../lib/preferences";
import { formatAge, useNow } from "../lib/format";
import { isSourceFailing, useSourceHealth } from "../lib/queries";
import { useAppState } from "./AppState";
import { usePreferences } from "./Preferences";
import { Button } from "./ui";

/**
 * Location and access needs. A modal dialog: the native element traps focus
 * and closes on Escape. Every change saves at once.
 */
export function SettingsSheet() {
  const { settings, closeSettings, device, startPicking } = useAppState();
  const { preferences, update } = usePreferences();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const locationRef = useRef<HTMLHeadingElement | null>(null);
  const needsRef = useRef<HTMLHeadingElement | null>(null);
  const sourcesRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (settings.open && !dialog.open) {
      dialog.showModal();
      const target = {
        location: locationRef.current,
        needs: needsRef.current,
        sources: sourcesRef.current,
      }[settings.section];
      target?.scrollIntoView({ block: "start" });
      target?.focus();
    } else if (!settings.open && dialog.open) {
      dialog.close();
    }
  }, [settings.open, settings.section]);

  const toggleNeed = (id: AccessNeed, on: boolean) => {
    const next = on ? [...preferences.needs, id] : preferences.needs.filter((n) => n !== id);
    update({ needs: [...new Set(next)] });
  };

  const deviceStatus =
    preferences.locationMode !== "device"
      ? null
      : device.status === "pending"
        ? "Asking the device…"
        : device.status === "ok"
          ? `Using the device location${device.accuracyM ? ` (within about ${Math.round(device.accuracyM)} m)` : ""}.`
          : device.status === "error"
            ? `${device.message} Showing ${FALLBACK_LABEL} until a location is set.`
            : null;

  const radioClass = "mt-0.5 h-5 w-5 shrink-0 accent-hl-teal";
  const optionClass = "flex min-h-11 cursor-pointer items-start gap-3 py-2 text-body text-white";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-title"
      onClose={closeSettings}
      onCancel={closeSettings}
      onClick={(e) => {
        if (e.target === dialogRef.current) closeSettings();
      }}
      className="fixed m-0 mt-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-hl-surface p-0 text-white backdrop:bg-black/70 lg:m-auto lg:max-w-lg lg:rounded-2xl"
    >
      <div className="flex flex-col gap-5 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:p-6">
        <div className="sticky top-0 z-10 -mx-4 -mt-4 flex items-center justify-between gap-3 bg-hl-surface px-4 py-3 lg:-mx-6 lg:-mt-6 lg:px-6">
          <h2 id="settings-title" className="text-value font-semibold">
            Settings
          </h2>
          <Button variant="primary" onClick={closeSettings}>
            Done
          </Button>
        </div>
        <p className="text-meta text-hl-muted">
          Saved on this device only. Your location and access needs are sent with requests so
          Harborline can find what is near you and rank shelters for you. No name, age or other
          personal details are collected.
        </p>

        <fieldset className="flex flex-col gap-1 rounded-2xl bg-hl-panel p-4">
          <legend className="sr-only">Location</legend>
          <h3 ref={locationRef} tabIndex={-1} className="text-body font-medium">
            Location
          </h3>
          <label className={optionClass}>
            <input
              type="radio"
              name="location-mode"
              className={radioClass}
              checked={preferences.locationMode === "device"}
              onChange={() => {
                update({ locationMode: "device" });
                device.retry();
              }}
            />
            <span>Use my device location</span>
          </label>
          {deviceStatus ? (
            <div className="flex flex-wrap items-center gap-2 pl-8">
              <p className={["text-meta", device.status === "error" ? "text-hl-moderate" : "text-hl-muted"].join(" ")}>
                {deviceStatus}
              </p>
              {device.status === "error" ? (
                <Button onClick={device.retry}>Try again</Button>
              ) : null}
            </div>
          ) : null}

          <label className={optionClass}>
            <input
              type="radio"
              name="location-mode"
              className={radioClass}
              checked={preferences.locationMode === "manual"}
              disabled={!preferences.manual}
              onChange={() => update({ locationMode: "manual" })}
            />
            <span>
              A point I picked on the map
              <span className="block text-meta text-hl-muted">
                {preferences.manual
                  ? formatCoordinates(preferences.manual.lon, preferences.manual.lat)
                  : "None picked yet."}
              </span>
            </span>
          </label>
          <div className="pl-8">
            <Button onClick={startPicking}>Pick on the map</Button>
          </div>

          <label className={optionClass}>
            <input
              type="radio"
              name="location-mode"
              className={radioClass}
              checked={preferences.locationMode === "demo"}
              onChange={() => update({ locationMode: "demo" })}
            />
            <span>
              Demo default: {FALLBACK_LABEL}
              <span className="block text-meta text-hl-muted">An approximate point, marked as such.</span>
            </span>
          </label>
        </fieldset>

        <fieldset className="flex flex-col gap-1 rounded-2xl bg-hl-panel p-4">
          <legend className="sr-only">Access needs</legend>
          <h3 ref={needsRef} tabIndex={-1} className="text-body font-medium">
            Access needs
          </h3>
          <p className="text-meta text-hl-muted">All off by default. Each one changes a result.</p>
          {ACCESS_NEEDS.map((need) => (
            <label key={need.id} className={optionClass}>
              <input
                type="checkbox"
                className={radioClass}
                checked={preferences.needs.includes(need.id)}
                onChange={(e) => toggleNeed(need.id, e.target.checked)}
              />
              <span>
                {need.label}
                <span className="block text-meta text-hl-muted">{need.effect}</span>
              </span>
            </label>
          ))}
          <label className={optionClass}>
            <input
              type="checkbox"
              className={radioClass}
              checked={preferences.largeText}
              onChange={(e) => update({ largeText: e.target.checked })}
            />
            <span>
              Larger text
              <span className="block text-meta text-hl-muted">Stays on this device.</span>
            </span>
          </label>
        </fieldset>

        <section aria-labelledby="sources-title" className="flex flex-col gap-2 rounded-2xl bg-hl-panel p-4">
          <h3 id="sources-title" ref={sourcesRef} tabIndex={-1} className="text-body font-medium">
            Data sources
          </h3>
          <SourceList />
        </section>
      </div>
    </dialog>
  );
}

/** Each feed, whether it answers, and when it last did. */
function SourceList() {
  const health = useSourceHealth();
  const now = useNow(30_000);
  if (!health.data) {
    return (
      <p className="text-meta text-hl-muted">
        {health.isPending ? "Loading sources…" : "Could not load the source list."}
      </p>
    );
  }
  return (
    <>
      <p className="text-meta text-hl-muted">
        When a source is not responding, its records may be missing or old. Do not read that as
        all-clear.
      </p>
      {health.isError ? (
        <p className="text-meta text-hl-moderate">Could not refresh this list. It may be out of date.</p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {health.data.sources.map((source) => {
          const failing = isSourceFailing(source);
          const counts = source.last_success_records;
          const records = counts ? counts.events + counts.resources + (counts.observations ?? 0) : 0;
          // Answering with nothing is normal for some feeds and a warning for others.
          const empty = !failing && counts !== null && records === 0 && !source.zero_rows_expected;
          const state = failing
            ? "Not responding"
            : !source.last_success_at
              ? "Waiting for the first check"
              : empty
                ? "Answering, but sent no records"
                : "Working";
          return (
            <li key={source.id} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className={[
                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                  failing || empty ? "bg-hl-amber" : source.last_success_at ? "bg-hl-green" : "bg-hl-control-edge",
                ].join(" ")}
              />
              <div className="min-w-0">
                <p className="text-meta text-white">{source.label}</p>
                <p className={["text-meta", failing || empty ? "text-hl-moderate" : "text-hl-muted"].join(" ")}>
                  {state}
                  {source.last_success_at
                    ? ` · last answer ${formatAge(source.last_success_at, now)}`
                    : failing
                      ? " · no answer since the server started"
                      : ""}
                  {!failing && records > 0 ? ` · ${records} ${records === 1 ? "record" : "records"}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
