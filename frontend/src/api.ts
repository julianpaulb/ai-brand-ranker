import {
  BotAuditResult,
  BrandCreate,
  BrandProfile,
  EngineId,
  HealthResponse,
  PromptItem,
  ScanListItem,
  ScanMode,
  ScanRecord,
} from './types';

let appPassword = '';

export function setAppPassword(pw: string) {
  appPassword = pw;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (appPassword) {
    headers['X-App-Password'] = appPassword;
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch {
      // ignore non-json errors
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  health: () => request<HealthResponse>('/api/health'),
  listBrands: () => request<BrandProfile[]>('/api/brands'),
  createBrand: (payload: BrandCreate) =>
    request<BrandProfile>('/api/brands', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBrand: (brandId: string, payload: BrandCreate) =>
    request<BrandProfile>(`/api/brands/${brandId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteBrand: (brandId: string) =>
    request<{ deleted: boolean }>(`/api/brands/${brandId}`, {
      method: 'DELETE',
    }),
  importBrand: (rawJson: Record<string, unknown>) =>
    request<BrandProfile>('/api/brands/import', {
      method: 'POST',
      body: JSON.stringify(rawJson),
    }),
  regeneratePrompts: (brandId: string) =>
    request<PromptItem[]>(`/api/brands/${brandId}/generate-prompts?persist=true`, {
      method: 'POST',
    }),
  listScans: (brandId?: string) =>
    request<ScanListItem[]>(brandId ? `/api/scans?brand_id=${encodeURIComponent(brandId)}` : '/api/scans'),
  getScan: (scanId: string) => request<ScanRecord>(`/api/scans/${scanId}`),
  runScan: (payload: {
    brand_id: string;
    mode: ScanMode;
    engines: EngineId[];
    samples_per_prompt: number;
    product_ids?: string[];
    use_llm_judge?: boolean;
    api_keys?: Record<string, string>;
  }) =>
    request<ScanRecord>('/api/scans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runBotAudit: (domain: string, brandId?: string) =>
    request<BotAuditResult>('/api/bot-audit', {
      method: 'POST',
      body: JSON.stringify({ domain, brand_id: brandId }),
    }),
  exportUrl: (scanId: string, format: 'csv' | 'json') =>
    `/api/scans/${encodeURIComponent(scanId)}/export?format=${format}`,
};
