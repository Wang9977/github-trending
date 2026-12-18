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
  lastRun: RunStatus | null;
  summaryConfigured: boolean;
  update: UpdateStatus;
}

export interface UpdateStatus {
  date: string;
  state: "ready" | "updating" | "delayed" | "scheduled";
  notification: "accepted" | "sending" | "failed" | "unknown" | "pending" | "disabled";
}
