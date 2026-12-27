/// <reference types="vite/client" />
import { browserEngine, triggerScanDownload } from './browserEngine';
import {
  BotAuditResult,
  BrandCreate,
  BrandProfile,
  EngineId,
  HealthResponse,
  PromptItem,
  ReviewReputation,
  ScanListItem,
  ScanMode,
  ScanRecord,
} from './types';

let appPassword = '';

export function setAppPassword(pw: string) {
  appPassword = pw;
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

// Automatically use the standalone browser engine on GitHub Pages when no backend URL is configured,
// or if the backend /api/health probe fails.
let standaloneMode =
  typeof window !== 'undefined' &&
  window.location.hostname.endsWith('github.io') &&
  !API_BASE_URL;

export function isStandaloneMode(): boolean {
  return standaloneMode;
}

function buildUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (appPassword) {
    headers['X-App-Password'] = appPassword;
  }

  const res = await fetch(buildUrl(path), { ...options, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) {
        detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // ignore non-json errors
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  async health(): Promise<HealthResponse> {
    if (standaloneMode) return browserEngine.health();
    try {
      return await request<HealthResponse>('/api/health');
    } catch {
      standaloneMode = true;
      return browserEngine.health();
    }
  },

  async listBrands(): Promise<BrandProfile[]> {
    if (standaloneMode) return browserEngine.listBrands();
    return request<BrandProfile[]>('/api/brands');
  },

  async createBrand(payload: BrandCreate): Promise<BrandProfile> {
    if (standaloneMode) return browserEngine.createBrand(payload);
    return request<BrandProfile>('/api/brands', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateBrand(brandId: string, payload: BrandCreate): Promise<BrandProfile> {
    if (standaloneMode) return browserEngine.updateBrand(brandId, payload);
    return request<BrandProfile>(`/api/brands/${brandId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteBrand(brandId: string): Promise<{ deleted: boolean }> {
    if (standaloneMode) return browserEngine.deleteBrand(brandId);
    return request<{ deleted: boolean }>(`/api/brands/${brandId}`, {
      method: 'DELETE',
    });
  },

  async importBrand(rawJson: Record<string, unknown>): Promise<BrandProfile> {
    if (standaloneMode) return browserEngine.importBrand(rawJson);
    return request<BrandProfile>('/api/brands/import', {
      method: 'POST',
      body: JSON.stringify(rawJson),
    });
  },

  async regeneratePrompts(brandId: string): Promise<PromptItem[]> {
    if (standaloneMode) return browserEngine.regeneratePrompts(brandId);
    return request<PromptItem[]>(`/api/brands/${brandId}/generate-prompts?persist=true`, {
      method: 'POST',
    });
  },

  async listScans(brandId?: string): Promise<ScanListItem[]> {
    if (standaloneMode) return browserEngine.listScans(brandId);
    return request<ScanListItem[]>(
      brandId ? `/api/scans?brand_id=${encodeURIComponent(brandId)}` : '/api/scans'
    );
  },

  async getScan(scanId: string): Promise<ScanRecord> {
    if (standaloneMode) return browserEngine.getScan(scanId);
    return request<ScanRecord>(`/api/scans/${scanId}`);
  },

  async runScan(payload: {
    brand_id: string;
    mode: ScanMode;
    engines: EngineId[];
    samples_per_prompt: number;
    product_ids?: string[];
    use_llm_judge?: boolean;
    api_keys?: Record<string, string>;
  }): Promise<ScanRecord> {
    if (standaloneMode) return browserEngine.runScan(payload);
    return request<ScanRecord>('/api/scans', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async runBotAudit(domain: string, brandId?: string): Promise<BotAuditResult> {
    if (standaloneMode) return browserEngine.runBotAudit(domain);
    return request<BotAuditResult>('/api/bot-audit', {
      method: 'POST',
      body: JSON.stringify({ domain, brand_id: brandId }),
    });
  },

  async syncReviews(
    brandId: string,
    mode: ScanMode,
    apiKeys?: Record<string, string>
  ): Promise<ReviewReputation> {
    if (standaloneMode) return browserEngine.syncReviews(brandId, mode, apiKeys);
    return request<ReviewReputation>(`/api/brands/${encodeURIComponent(brandId)}/reviews/sync`, {
      method: 'POST',
      body: JSON.stringify({ mode, api_keys: apiKeys }),
    });
  },

  async downloadExport(scanId: string, format: 'csv' | 'json'): Promise<void> {
    if (standaloneMode) {
      const scan = browserEngine.getScan(scanId);
      triggerScanDownload(scan, format);
      return;
    }
    window.open(buildUrl(`/api/scans/${encodeURIComponent(scanId)}/export?format=${format}`), '_blank');
  },
};
