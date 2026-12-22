import type { Idevice } from "../elpx.ts";

export type Status = "PASS" | "FAIL" | "REVIEW" | "UNKNOWN" | "NOT_APPLICABLE";

/** The report's format (schemas/report.schema.json), so its keys are not the model's. */
export interface Location {
  page_id: string;
  page_name: string;
  block_id: string;
  idevice_id: string;
}
export type Evidence = Location & { type: string };

export interface Result {
  rule: string;
  status: Status;
  target: string | null;
  message: string;
  location: Location | null;
  evidence: Evidence[];
}

export function result(
  rule: string,
  status: Status,
  target: string | null,
  message: string,
  evidence: Evidence[] = [],
): Result {
  return { rule, status, target, message, location: null, evidence };
}

export function locationOf({ pageId, pageName, blockId, ideviceId }: Idevice): Location {
  return { page_id: pageId, page_name: pageName, block_id: blockId, idevice_id: ideviceId };
}

export function where(idevices: readonly Idevice[]): Evidence[] {
  return idevices.map((idevice) => ({ ...locationOf(idevice), type: idevice.type }));
}

/** Once each: two with the same content in the same place are one. */
export function unique(idevices: readonly Idevice[]): Idevice[] {
  // Each object is written once: there may be thousands of references to one with a long text.
  return [...new Map([...new Set(idevices)].map((idevice) => [JSON.stringify(idevice), idevice])).values()];
}
