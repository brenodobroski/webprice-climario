export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  LEVEROS_B2B_USER?: string;
  LEVEROS_B2B_PASS?: string;
  CENTRALAR_B2B_USER?: string;
  CENTRALAR_B2B_PASS?: string;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  prefer?: string;
}

export async function sbFetch<T = any>(
  env: Env,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const baseUrl = env.SUPABASE_URL.replace(/\/$/, "");
  const url = `${baseUrl}/rest/v1/${path}`;

  const headers: Record<string, string> = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Accept-Profile": "webprice",
    "Content-Profile": "webprice",
    "Content-Type": "application/json",
  };

  if (options.prefer) {
    headers["Prefer"] = options.prefer;
  }

  const res = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase (${res.status}) em ${path}: ${errText}`);
  }

  if (res.status === 204) {
    return null as T;
  }

  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (null as T);
}