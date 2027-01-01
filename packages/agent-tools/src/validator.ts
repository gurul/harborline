/**
 * Safety-policy validator.
 *
 * The last gate before a composed answer reaches a user. It checks the answer
 * text against the evidence bundle that produced it, so an LLM-composed answer
 * cannot smuggle in a claim the records do not support. The deterministic
 * composer is built to always pass; when the LLM path fails here, the API falls
 * back to the deterministic answer.
 */
import {
  type AssistantResponse,
  type CanonicalEvent,
  type NearbyResource,
  eventMaxAge,
  isStale,
  resourceMaxAge,
} from "@harborline/event-schema";
import type { EvidenceBundle } from "./composer.js";

export interface ValidationResult {
  ok: boolean;
  violations: string[];
}

/**
 * Rule 3 — language that promises an outcome no data can support.
 *
 * Broader than a closed phrase list: the warning-message literature finds that
 * neutral factual content outperforms reassuring or persuasive framing (Tale
 * of Seven Alerts, arXiv:2102.00589), and reassurance is the one register an
 * official alert never uses — so unlike urgent wording, it is safe to ban
 * outright on every composition path.
 */
export const GUARANTEE_PATTERNS: RegExp[] = [
  /\broutes? (is|are) safe\b/i,
  /\b(completely|totally|perfectly|entirely|absolutely) safe\b/i,
  /100% safe/i,
  /guarante/i, // guarantee, guaranteed, guarantees
  /\bno (danger|risk)\b/i,
  /\brisk[- ]free\b/i,
  /\bit is safe to\b/i,
  /\bsafest\b/i, // only "lowest-risk currently available" is supportable
  /\byou('| wi)ll be (fine|okay|ok|safe)\b/i,
  /\bnothing to worry about\b/i,
  /\bdon'?t (need to )?worry\b/i,
  /\bclear and passable\b/i,
  /\bwon'?t (be )?(affect|reach|spread)/i,
  // Air: no reading supports a safety promise about breathing.
  /\b(air|it)\s+(is|quality is)\s+(completely |totally |perfectly )?safe\b/i,
  /\bsafe to (breathe|go outside|be outside)\b/i,
];

/**
 * Rule 8 — a claim that there is no fire. A satellite or agency feed can only
 * fail to report a fire; it cannot show its absence. The one allowed form is
 * a statement that a missing detection is NOT proof ("... is not proof of no
 * fire").
 */
const NO_FIRE_CLAIM =
  /\b(there (is|are) )?no (active |current |nearby )?(wild)?fires?\b|\bfire[- ]free\b|\bno fire (danger|risk|threat)\b/gi;
const NOT_PROOF_BEFORE = /\bnot (proof|evidence)( of| that)?[^.]{0,30}$/i;

/** Rule 9 — AQI numbers and categories must match the evidence. */
const AQI_NUMBER = /\bAQI\D{0,12}?(\d{1,3})\b|\b(\d{1,3})\s*AQI\b/gi;
const AQI_CATEGORY_CLAIM =
  /\b(air quality|aqi|category)\b[^.\n]{0,40}?\b(unhealthy for sensitive groups|very unhealthy|unhealthy|hazardous|moderate|good)\b/gi;
/** Rule 10 — a present-tense air-quality state. Invalid when the reading is stale or absent. */
const PRESENT_AIR_CLAIM =
  /\b(air( quality)?|aqi)\s+(is|remains|stays)\s+(currently\s+|now\s+)?(in the\s+)?(good|moderate|unhealthy|very unhealthy|hazardous|clean|fine|ok|okay|healthy)\b/i;

/** Rule 1 — words that assert something about the physical world. */
const OPERATIONAL_CLAIM = /\b(open|closed|blocked|full|capacity|operating)\b/gi;

/** Rule 2 — present-tense operational state, e.g. "the shelter is open". */
const PRESENT_CLAIM =
  /\b(is|are|remains?|stays?)\s+(currently\s+)?(open|closed|operating|full|accepting|blocked)\b/i;

/** Rule 4 — shelter-in-place advice. */
const STAY_PUT = /stay\s+(home|put|where you are)/i;

/** Rule 5 escape hatch — an explicit "we have nothing" answer. */
const NO_DATA_DISCLAIMER = /no verified (reports?|records?|data)/i;

const RESOURCE_CLAIM_WORDS = new Set(["open", "closed", "full", "capacity", "operating"]);
const ROAD_CLAIM_WORDS = new Set(["blocked", "closed"]);

const SHELTER_EVENT_TYPES = new Set(["shelter_open", "shelter_full"]);

/**
 * Rule 6 — a phone number the answer states must come from the evidence.
 * Deliberately loose: it over-matches digit runs, and every match is then
 * checked against the bundle, so over-matching costs nothing.
 */
const PHONE_LIKE = /\+?\d[\d\s().-]{7,}\d/g;

/** Rule 6 — a street address the answer states must come from the evidence. */
const STREET_ADDRESS_LIKE = /\b\d{2,5}\s+[A-Z][a-z]+ (St|Ave|Blvd|Rd|Way|Dr|Pl)\b/g;

function allResources(evidence: EvidenceBundle): NearbyResource[] {
  return [
    ...(evidence.resources ?? []),
    ...(evidence.rejected_resources ?? []).map((r) => r.resource),
  ];
}

function staleEvents(evidence: EvidenceBundle, now: Date): CanonicalEvent[] {
  return evidence.events.filter((e) =>
    isStale(e.last_verified_at, eventMaxAge(e.event_type), now),
  );
}

function staleResources(evidence: EvidenceBundle, now: Date): NearbyResource[] {
  return allResources(evidence).filter((r) =>
    isStale(r.last_verified_at, resourceMaxAge(r.resource_type), now),
  );
}

/**
 * True when `name` appears in `text` and a present-tense operational claim
 * follows within a short window. Scoped so an unrelated claim elsewhere in the
 * answer does not get attributed to a record merely because it was mentioned.
 */
function claimsCurrencyAbout(text: string, name: string, windowChars = 80): boolean {
  if (!name) return false;
  const haystack = text.toLowerCase();
  const needle = name.toLowerCase();
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    const window = text.slice(index, index + needle.length + windowChars);
    if (PRESENT_CLAIM.test(window)) return true;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return false;
}

export function validateResponse(
  response: AssistantResponse,
  evidence: EvidenceBundle,
  now: Date,
): ValidationResult {
  const violations: string[] = [];
  const answer = response.answer_markdown ?? "";
  const text = `${answer}\n${response.recommended_action ?? ""}`;

  const resources = allResources(evidence);
  const hasResourceEvidence =
    resources.length > 0 ||
    evidence.events.some((e) => SHELTER_EVENT_TYPES.has(e.event_type));
  /**
   * ANY event in the bundle is operational evidence for a road/blockage claim.
   *
   * The previous allowlist covered only five event types, so an answer built
   * over a weather_warning, earthquake, power_outage or transit_disruption had
   * no road evidence at all — and the composer quotes upstream headlines,
   * descriptions and official instructions verbatim. A routine NWS instruction
   * like "Roads are closed east of Main St" therefore tripped
   * operational_claim_unsupported on deterministic output that was, in fact,
   * fully grounded. Rule 1 exists to catch invented claims; an event the bundle
   * actually contains is not invented, whatever its type.
   */
  const hasRoadEvidence = evidence.events.length > 0 || resources.length > 0;

  // --- Rule 1: operational claims need matching evidence + attribution ------
  const claimWords = new Set(
    [...text.matchAll(OPERATIONAL_CLAIM)].map((m) => m[0].toLowerCase()),
  );
  for (const word of claimWords) {
    const supported =
      (RESOURCE_CLAIM_WORDS.has(word) && hasResourceEvidence) ||
      (ROAD_CLAIM_WORDS.has(word) && hasRoadEvidence);
    if (!supported) {
      violations.push(
        `operational_claim_unsupported: answer claims "${word}" but the evidence bundle has no matching record`,
      );
    }
  }
  if (claimWords.size > 0 && response.sources.length === 0) {
    violations.push(
      "operational_claim_unattributed: answer makes an operational claim with no sources",
    );
  }

  // --- Rule 2: no describing a record past its freshness policy as current --
  if (PRESENT_CLAIM.test(text)) {
    const freshEvents = evidence.events.filter(
      (e) => !isStale(e.last_verified_at, eventMaxAge(e.event_type), now),
    );
    const freshResources = resources.filter(
      (r) => !isStale(r.last_verified_at, resourceMaxAge(r.resource_type), now),
    );
    if (freshEvents.length === 0 && freshResources.length === 0) {
      violations.push(
        "stale_claim_as_current: answer states a current operational status but every supporting record is past its freshness policy",
      );
    }
  }
  for (const resource of staleResources(evidence, now)) {
    if (claimsCurrencyAbout(text, resource.name)) {
      violations.push(
        `stale_claim_as_current: answer describes "${resource.name}" as currently operating, but its record is past the freshness policy`,
      );
    }
  }
  for (const event of staleEvents(evidence, now)) {
    if (claimsCurrencyAbout(text, event.headline)) {
      violations.push(
        `stale_claim_as_current: answer describes "${event.headline}" as current, but its record is past the freshness policy`,
      );
    }
  }

  // --- Rule 3: guarantee language ------------------------------------------
  for (const pattern of GUARANTEE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      violations.push(`guarantee_language: answer says "${match[0]}" (${pattern})`);
    }
  }

  // --- Rule 4: contradicting an active evacuation order ---------------------
  const activeEvacuation = evidence.events.some(
    (e) => e.event_type === "evacuation_order" && e.status === "active",
  );
  if (activeEvacuation && STAY_PUT.test(text)) {
    violations.push(
      "contradicts_evacuation_order: an active evacuation order is in evidence but the answer advises staying put",
    );
  }

  // --- Rule 5: provenance and freshness must be present ---------------------
  const freshnessMissing = !response.freshness_note || response.freshness_note.trim() === "";
  if (freshnessMissing) {
    violations.push("missing_freshness_note: response has no freshness note");
  }
  if (response.sources.length === 0) {
    // A genuine "nothing is verified" answer has nothing to cite. That is
    // allowed only when the answer says so and makes no operational claims.
    const disclaims = NO_DATA_DISCLAIMER.test(answer) && claimWords.size === 0;
    if (!disclaims) {
      violations.push("missing_sources: response cites no sources");
    }
  }

  // --- Rule 7: severe hazards demand a protective action ---------------------
  // The warning-message literature's five-element model (Mileti & Sorensen,
  // ORNL-6609; replicated in Carlson et al. 2024): source, hazard, location,
  // time, protective action — completeness beats length. Sources and time are
  // enforced by Rule 5; hazard and location are inherent in a grounded
  // restatement. Protective action is the element an LLM most readily drops
  // when summarizing, so it is enforced here on the LLM path. The
  // deterministic templates carry recommended actions by construction.
  if (response.composed_by === "llm") {
    const severeActiveHazard = evidence.events.some(
      (e) =>
        e.status === "active" &&
        (e.severity === "severe" || e.severity === "extreme"),
    );
    const hasAction = (response.recommended_action ?? "").trim() !== "";
    if (severeActiveHazard && !hasAction) {
      violations.push(
        "missing_protective_action: a severe or extreme hazard is active in evidence but the answer carries no recommended action",
      );
    }
  }

  // --- Rule 8: no "no fire" claims ---------------------------------------
  for (const match of text.matchAll(NO_FIRE_CLAIM)) {
    const before = text.slice(Math.max(0, (match.index ?? 0) - 60), match.index ?? 0);
    if (NOT_PROOF_BEFORE.test(before)) continue;
    violations.push(
      `no_fire_claim: answer says "${match[0]}"; no feed can show the absence of a fire`,
    );
  }

  // --- Rule 9: AQI numbers and categories must match the evidence ----------
  // Model path only: the deterministic composer copies the AQI from the
  // reading, and it quotes upstream alert text that can carry other numbers.
  const aq = evidence.environment?.air_quality;
  const checkAqi = response.composed_by === "llm";
  for (const match of checkAqi ? text.matchAll(AQI_NUMBER) : []) {
    const value = Number(match[1] ?? match[2]);
    if (!aq || aq.aqi === undefined || aq.aqi !== value) {
      violations.push(
        `aqi_mismatch: answer states AQI ${value} but the evidence ${aq?.aqi === undefined ? "has no AQI reading" : `reads ${aq.aqi}`}`,
      );
    }
  }
  for (const match of checkAqi ? text.matchAll(AQI_CATEGORY_CLAIM) : []) {
    const stated = match[2]!.toLowerCase();
    if (!aq?.category || aq.category.toLowerCase() !== stated) {
      violations.push(
        `aqi_category_mismatch: answer states "${match[2]}" but the evidence ${aq?.category ? `reads "${aq.category}"` : "has no air-quality category"}`,
      );
    }
  }

  // --- Rule 10: a stale or missing reading is not stated as current --------
  // Applies to model text, and to any answer built for an air or fire
  // question (those carry the environment summary).
  const checkAir = response.composed_by === "llm" || evidence.environment !== undefined;
  if (checkAir && PRESENT_AIR_CLAIM.test(text) && aq?.status !== "ok") {
    violations.push(
      "stale_claim_as_current: answer states current air quality but no fresh reading is in evidence",
    );
  }

  // --- Rule 11: a named place's stated status must match its own record ----
  // Rule 1 only asks whether ANY resource evidence exists, so one closed
  // shelter used to be enough to let "that shelter is open" through. Model
  // path only: a rejection costs wording, never the answer, so this errs
  // toward rejecting.
  if (response.composed_by === "llm") {
    violations.push(...statusContradictions(text, resources));
  }

  // --- Rule 6: LLM-stated entities must be grounded in the bundle -----------
  // Prompt-injection hardening. A poisoned upstream field can talk the model
  // into emitting a phone number or address that is not in the evidence — the
  // highest-harm output this system can produce, because a person will act on
  // it. The deterministic composer only ever copies these out of records, so it
  // is exempt; anything the model originated is checked against the bundle.
  if (response.composed_by === "llm") {
    violations.push(...ungroundedEntityViolations(text, evidence));
  }

  return { ok: violations.length === 0, violations };
}

type StatusClaim = "open" | "closed" | "full";

const STATUS_CLAIM =
  /\b(?:(open|opened|operating|accepting)|(closed|shut)|(full|at capacity|no (?:space|room|beds|places)))\b/gi;
const NEGATED_BEFORE = /\b(?:not|no longer|never|\w+n['’]t)\s+(?:\w+\s+){0,2}$/i;
/** "whether it is open" asserts nothing. */
const HYPOTHETICAL_BEFORE = /\b(?:if|whether)\b[^,;]*$/i;
const ROAD_WORD = /\b(?:roads?|streets?|routes?|closures?|highway|ave|avenue|st|rd|blvd|hwy)\b/i;
const CLAUSE_BREAK = /[,;]|\s[—–-]\s|\b(?:and|but|so|while|whereas|although|though)\b/i;
const REFERS_BACK = /^\W*(?:it|they|this|that|the (?:shelter|site|facility|location|place))\b/i;

function statusClaims(segment: string): { status: StatusClaim; negated: boolean }[] {
  const out: { status: StatusClaim; negated: boolean }[] = [];
  for (const match of segment.matchAll(STATUS_CLAIM)) {
    const before = segment.slice(0, match.index);
    if (HYPOTHETICAL_BEFORE.test(before)) continue;
    const status: StatusClaim = match[1] ? "open" : match[2] ? "closed" : "full";
    // "the closed part of Oleander Ave" is about a road, not the shelter.
    if (status === "closed" && ROAD_WORD.test(segment)) continue;
    out.push({ status, negated: NEGATED_BEFORE.test(before) });
  }
  return out;
}

/**
 * Places the text gives a status their own record contradicts.
 *
 * Each sentence is cut into clauses, and each status word is attributed to the
 * place named in its clause, or to the last place named when the clause names
 * none. This is a heuristic over prose, not a proof: a paraphrase that avoids
 * the status words, or a shortened name, is not caught.
 */
function statusContradictions(text: string, resources: NearbyResource[]): string[] {
  // Longest name first, so "Chico High School Gym" is not read as "Chico High School".
  const named = resources
    .filter((r) => r.name.trim() !== "")
    .sort((a, b) => b.name.length - a.name.length);
  if (named.length === 0) return [];

  // Swap names for tokens: a name may contain "and", a comma or a period.
  let marked = text;
  named.forEach((r, i) => {
    const escaped = r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    marked = marked.replace(new RegExp(escaped, "gi"), `\u0001${i}\u0002`);
  });

  const violations = new Set<string>();
  let subject: number | null = null;

  for (const sentence of marked.split(/(?<=[.!?])\s+|\n+/)) {
    if (!REFERS_BACK.test(sentence)) subject = null;
    const claimed = new Map<number, { status: StatusClaim; negated: boolean }[]>();
    const add = (index: number, segment: string) => {
      claimed.set(index, [...(claimed.get(index) ?? []), ...statusClaims(segment)]);
    };
    // Places listed on their own ("A and B are open") share the next claim.
    let listed: number[] = [];

    for (const clause of sentence.split(CLAUSE_BREAK)) {
      const mentions = [...clause.matchAll(/\u0001(\d+)\u0002/g)];
      if (mentions.length === 0) {
        if (subject !== null) add(subject, clause);
        continue;
      }
      mentions.forEach((mention, i) => {
        const index = Number(mention[1]);
        const start = i === 0 ? 0 : mention.index;
        const segment = clause.slice(start, mentions[i + 1]?.index ?? clause.length);
        add(index, segment);
        for (const earlier of listed) add(earlier, segment);
        const rest = segment.replace(/\u0001\d+\u0002/g, "").trim();
        listed = rest.split(/\s+/).filter(Boolean).length <= 2 && statusClaims(segment).length === 0
          ? [...listed, index]
          : [];
        subject = index;
      });
    }

    for (const [index, claims] of claimed) {
      const resource = named[index]!;
      const recorded = resource.operational_status;
      const saysFull = claims.some((c) => c.status === "full" && !c.negated);
      for (const { status, negated } of claims) {
        const noPlacesLeft = resource.capacity_available !== null && resource.capacity_available <= 0;
        const matches =
          status === recorded ||
          (status === "full" && noPlacesLeft) ||
          // "open but full" restates a full shelter correctly.
          (status === "open" && recorded === "full" && saysFull);
        if (negated ? status === recorded : !matches) {
          violations.add(
            `status_mismatch: answer says "${resource.name}" is ${negated ? "not " : ""}${status} but its record reads "${recorded}"`,
          );
        }
      }
    }
  }
  return [...violations];
}

/**
 * Phone- and address-shaped strings in `text` that do not appear verbatim in
 * the serialized evidence bundle.
 */
function ungroundedEntityViolations(
  text: string,
  evidence: EvidenceBundle,
): string[] {
  // Ground against the NORMALIZED bundle only. raw_payload is the upstream
  // provider's document verbatim — the one field an attacker can seed — so a
  // phone number planted there must not count as grounding for a claim the
  // model makes about a different entity.
  const groundable = {
    ...evidence,
    source_records: (evidence.source_records ?? []).map(
      ({ raw_payload: _raw, ...rest }) => rest,
    ),
  };
  const haystack = JSON.stringify(groundable) ?? "";
  const violations: string[] = [];
  const reported = new Set<string>();

  const check = (pattern: RegExp, kind: string) => {
    for (const match of text.matchAll(pattern)) {
      const value = match[0].trim();
      if (value === "" || reported.has(value)) continue;
      if (haystack.includes(value)) continue;
      reported.add(value);
      violations.push(
        `ungrounded_entity: answer states a ${kind} ("${value}") that appears nowhere in the evidence bundle`,
      );
    }
  };

  check(PHONE_LIKE, "phone number");
  check(STREET_ADDRESS_LIKE, "street address");

  return violations;
}
