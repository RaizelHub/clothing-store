import { apiClient } from "./client";

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  database?: "ok" | "unavailable";
  payments_provider?: "mock" | "paymongo" | string;
  media_provider?: "local" | "cloudinary" | "mock" | string;
  demo_mode?: boolean;
}

export async function getHealth(): Promise<HealthResponse> {
  const { data } = await apiClient.get<HealthResponse>("/health/");
  return data;
}
