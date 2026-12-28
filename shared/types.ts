export type Mode = "demo" | "live";
export type SummaryKind = "editorial" | "generated" | "original" | "pending";

export interface Repository {
  rank: number;
  name: string;
  url: string;
  description: string;
  summary: string | null;
  summaryKind: SummaryKind;
  summarySource?: "description" | "readme";
  summaryLimited?: boolean;
  language: string | null;
  stars: number | null;
  forks: number | null;
  addedStars: number | null;
  category?: string;
  topics?: string[];
  discovery?: {
    isNew: boolean;
    observedEditions: number;
    consecutiveDays: number;
  };
}

export interface Snapshot {
  date: string;
  sourceUpdatedAt: string;
  fetchedAt: string | null;
  publishedAt: string | null;
  source: "demo" | "community";
  status: "sample" | "preview" | "published";
  items: Repository[];
}

export interface RunStatus {
  status: "running" | "success" | "failed";
  started_at: string;
  error: string | null;
}

export interface TrendingResponse {
  snapshot: Snapshot;
  hasSentBriefing: boolean;
  lastRun: RunStatus | null;
  summaryConfigured: boolean;
  update: UpdateStatus;
}

export interface WeeklyProject {
  project: Repository;
  firstDate: string;
  lastDate: string;
  appearances: number;
  bestRank: number;
}

export interface WeeklyResponse {
  from: string;
  to: string;
  availableDays: number;
  items: WeeklyProject[];
}

export interface DigestEdition {
  version: 1;
  date: string;
  title: string;
  desp: string;
  sourceUpdatedAt: string;
  createdAt: string;
  projectCount: number;
  projects: Array<{ project: Repository; text: string; previouslyPushed: boolean }>; // Legacy highlight editions may mark repeats.
}

export interface AcceptedBriefing {
  edition: DigestEdition;
  acceptedAt: string;
}

export interface UpdateStatus {
  date: string;
  state: "ready" | "updating" | "delayed" | "scheduled";
  notification: "accepted" | "sending" | "failed" | "unknown" | "pending" | "disabled";
}
