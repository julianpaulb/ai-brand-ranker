import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  KeyRound,
  Layers,
  Play,
  Plus,
  Settings2,
} from 'lucide-react';
import { api } from './api';
import { AnswerDrawer } from './components/AnswerDrawer';
import { ApiKeysModal } from './components/ApiKeysModal';
import { BrandSetupView } from './components/BrandSetupView';
import { HistoryTrendsView } from './components/HistoryTrendsView';
import { ProductCoverageView } from './components/ProductCoverageView';
import { VisibilityMapView } from './components/VisibilityMapView';
import {
  ALL_ENGINES,
  BrandCreate,
  BrandProfile,
  CellResult,
  EngineInfo,
  ScanListItem,
  ScanMode,
  ScanRecord,
} from './types';

type TabId = 'map' | 'products' | 'setup' | 'trends';

export default function App() {
  const isEmbed = useMemo(
    () => new URLSearchParams(window.location.search).get('embed') === 'true',
    []
  );

  const [tab, setTab] = useState<TabId>('map');
  const [enginesInfo, setEnginesInfo] = useState<EngineInfo[]>([]);
  const [openrouterConfigured, setOpenrouterConfigured] = useState(false);
  const [brands, setBrands] = useState<BrandProfile[]>([]);
  const [activeBrandId, setActiveBrandId] = useState<string>('');
  const [scans, setScans] = useState<ScanListItem[]>([]);
  const [activeScan, setActiveScan] = useState<ScanRecord | null>(null);

  const [mode, setMode] = useState<ScanMode>('demo');
  const [samplesPerPrompt, setSamplesPerPrompt] = useState<number>(1);
  const [sessionKeys, setSessionKeys] = useState<Record<string, string>>({});
  const [keysModalOpen, setKeysModalOpen] = useState(false);

  const [selectedCell, setSelectedCell] = useState<CellResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [syncingReviews, setSyncingReviews] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string>('');

  const activeBrand = useMemo(
    () => brands.find((b) => b.id === activeBrandId) || brands[0] || null,
    [brands, activeBrandId]
  );

  const liveConfiguredCount = useMemo(() => {
    if (openrouterConfigured || Boolean(sessionKeys.openrouter)) {
      return enginesInfo.length || ALL_ENGINES.length;
    }
    return enginesInfo.filter((e) => e.configured || Boolean(sessionKeys[e.id])).length;
  }, [enginesInfo, openrouterConfigured, sessionKeys]);

  const loadBrandScans = useCallback(async (brandId: string) => {
    const list = await api.listScans(brandId);
    setScans(list);
    if (list.length > 0) {
      const full = await api.getScan(list[0].id);
      setActiveScan(full);
    } else {
      setActiveScan(null);
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setErrorBanner('');
    try {
      const [health, brandList] = await Promise.all([api.health(), api.listBrands()]);
      setEnginesInfo(health.engines);
      setOpenrouterConfigured(Boolean(health.openrouter_configured));
      setBrands(brandList);
      if (brandList.length > 0) {
        const firstId = brandList[0].id;
        setActiveBrandId(firstId);
        await loadBrandScans(firstId);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [loadBrandScans]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  const handleSelectBrand = async (brandId: string) => {
    setActiveBrandId(brandId);
    setSelectedCell(null);
    try {
      await loadBrandScans(brandId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load scans.');
    }
  };

  const handleCreateNewBrand = async () => {
    setErrorBanner('');
    try {
      const created = await api.createBrand({
        name: 'New Brand',
        aliases: [],
        domain: '',
        category: 'B2B SaaS',
        icp: 'B2B teams',
        positioning: '',
        region: 'Global',
        competitors: ['Competitor A', 'Competitor B'],
        seed_keywords: ['B2B SaaS platform'],
        products: [
          {
            id: 'prod_core',
            name: 'Core Platform',
            summary: 'Primary product offering',
            problems_solved: ['workflow efficiency'],
            key_features: ['analytics', 'automation'],
            use_cases: ['team operations'],
            target_buyers: ['Head of Operations'],
            pricing_model: 'Subscription',
            differentiators: [],
          },
        ],
        prompts: [],
      });
      setBrands((prev) => [created, ...prev]);
      setActiveBrandId(created.id);
      setScans([]);
      setActiveScan(null);
      setTab('setup');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create brand.');
    }
  };

  const handleRunScan = async () => {
    if (!activeBrand) return;
    if (mode === 'live' && liveConfiguredCount === 0) {
      setKeysModalOpen(true);
      setErrorBanner('Add at least one AI provider API key to run a Live scan, or switch to Demo mode.');
      return;
    }
    setScanning(true);
    setErrorBanner('');
    try {
      const scan = await api.runScan({
        brand_id: activeBrand.id,
        mode,
        engines: ALL_ENGINES,
        samples_per_prompt: samplesPerPrompt,
        api_keys: Object.keys(sessionKeys).length ? sessionKeys : undefined,
      });
      setActiveScan(scan);
      const list = await api.listScans(activeBrand.id);
      setScans(list);
      setTab('map');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Scan execution failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleSaveBrand = async (brandId: string, payload: BrandCreate) => {
    const updated = await api.updateBrand(brandId, payload);
    setBrands((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
  };

  const handleRegeneratePrompts = async (brandId: string) => {
    const prompts = await api.regeneratePrompts(brandId);
    setBrands((prev) => prev.map((b) => (b.id === brandId ? { ...b, prompts } : b)));
  };

  const handleImportJson = async (payload: Record<string, unknown>) => {
    const imported = await api.importBrand(payload);
    setBrands((prev) => {
      const exists = prev.some((b) => b.id === imported.id);
      return exists ? prev.map((b) => (b.id === imported.id ? imported : b)) : [imported, ...prev];
    });
    setActiveBrandId(imported.id);
    await loadBrandScans(imported.id);
  };

  const handleDeleteBrand = async (brandId: string) => {
    await api.deleteBrand(brandId);
    const remaining = brands.filter((b) => b.id !== brandId);
    setBrands(remaining);
    if (remaining.length > 0) {
      setActiveBrandId(remaining[0].id);
      await loadBrandScans(remaining[0].id);
    } else {
      setActiveBrandId('');
      setScans([]);
      setActiveScan(null);
    }
  };

  const handleSelectHistoricalScan = async (scanId: string) => {
    const full = await api.getScan(scanId);
    setActiveScan(full);
    setTab('map');
  };

  const handleSyncReviews = async () => {
    if (!activeBrand) return;
    setSyncingReviews(true);
    setErrorBanner('');
    try {
      const reviews = await api.syncReviews(
        activeBrand.id,
        mode,
        Object.keys(sessionKeys).length ? sessionKeys : undefined
      );
      setBrands((prev) =>
        prev.map((b) => (b.id === activeBrand.id ? { ...b, reviews } : b))
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to sync reviews.');
    } finally {
      setSyncingReviews(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      {/* Top Header */}
      {!isEmbed && (
        <header className="sticky top-0 z-30 border-b border-hairline bg-white/95 backdrop-blur-sm">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
              {/* Brand Mark & Switcher */}
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-white font-mono text-xs font-semibold">
                    SR
                  </div>
                  <div>
                    <h1 className="text-sm font-bold tracking-tight text-ink leading-none">
                      SignalRank
                    </h1>
                    <p className="mt-0.5 text-[11px] text-subtle leading-none">
                      AI Brand &amp; Product Visibility
                    </p>
                  </div>
                </div>

                <div className="h-5 w-px bg-hairline hidden sm:block" />

                {/* Brand Dropdown */}
                <div className="flex items-center gap-1.5">
                  <select
                    id="brand-switcher-select"
                    value={activeBrand?.id || ''}
                    onChange={(e) => handleSelectBrand(e.target.value)}
                    aria-label="Select tracked brand"
                    className="rounded-lg border border-hairline bg-[#FAFBFD] px-3 py-1.5 text-xs font-semibold text-ink focus:border-slate-400 focus:outline-none"
                  >
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.products.length} products)
                      </option>
                    ))}
                  </select>
                  <button
                    id="new-brand-btn"
                    type="button"
                    onClick={handleCreateNewBrand}
                    title="Add new brand"
                    className="inline-flex items-center justify-center rounded-lg border border-hairline bg-white p-1.5 text-muted hover:bg-slate-50 hover:text-ink"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Scan Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Demo vs Live Toggle */}
                <div
                  className="inline-flex rounded-lg border border-hairline bg-[#FAFBFD] p-0.5 text-xs"
                  role="group"
                  aria-label="Scan mode"
                >
                  <button
                    id="mode-demo-btn"
                    type="button"
                    onClick={() => setMode('demo')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      mode === 'demo' ? 'bg-white text-ink shadow-sm' : 'text-subtle hover:text-ink'
                    }`}
                  >
                    Demo
                  </button>
                  <button
                    id="mode-live-btn"
                    type="button"
                    onClick={() => setMode('live')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      mode === 'live' ? 'bg-white text-ink shadow-sm' : 'text-subtle hover:text-ink'
                    }`}
                  >
                    Live ({liveConfiguredCount}/5)
                  </button>
                </div>

                {/* Sampling Count */}
                <select
                  id="samples-select"
                  value={samplesPerPrompt}
                  onChange={(e) => setSamplesPerPrompt(Number(e.target.value))}
                  aria-label="Samples per prompt"
                  className="rounded-lg border border-hairline bg-white px-2.5 py-1.5 font-mono text-xs text-ink"
                >
                  <option value={1}>1× run</option>
                  <option value={3}>3× avg</option>
                </select>

                {/* API Keys Button */}
                <button
                  id="open-api-keys-btn"
                  type="button"
                  onClick={() => setKeysModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 py-1.5 text-xs font-medium text-muted hover:bg-slate-50 hover:text-ink"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  API Keys
                </button>

                {/* Run Scan CTA */}
                <button
                  id="run-scan-btn"
                  type="button"
                  onClick={handleRunScan}
                  disabled={scanning || !activeBrand}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {scanning ? 'Scanning 5 Agents...' : 'Run Scan'}
                </button>
              </div>
            </div>

            {/* Primary Navigation Tabs */}
            <nav aria-label="Primary views" className="flex gap-1 -mb-px overflow-x-auto">
              {[
                { id: 'map' as TabId, label: 'Visibility Map', icon: BarChart3 },
                { id: 'products' as TabId, label: 'Product & Feature Recall', icon: Layers },
                { id: 'setup' as TabId, label: 'Brand & Products Setup', icon: Settings2 },
                { id: 'trends' as TabId, label: 'History & Bot Audit', icon: Activity },
              ].map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    id={`nav-tab-${item.id}`}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'border-ink text-ink'
                        : 'border-transparent text-subtle hover:text-ink hover:border-slate-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-6">
        {errorBanner && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900"
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner('')}
              className="font-semibold underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-xl border border-hairline bg-white p-12 text-center text-sm text-subtle">
            Loading visibility workspace...
          </div>
        ) : !activeBrand ? (
          <div className="rounded-xl border border-hairline bg-white p-12 text-center shadow-card">
            <h2 className="text-base font-semibold text-ink">No brands configured</h2>
            <button
              type="button"
              onClick={handleCreateNewBrand}
              className="mt-4 rounded-lg bg-ink px-4 py-2 text-xs font-medium text-white"
            >
              Create First Brand
            </button>
          </div>
        ) : (
          <>
            {tab === 'map' && (
              <VisibilityMapView
                brand={activeBrand}
                scan={activeScan}
                onSelectCell={setSelectedCell}
                onRunScan={handleRunScan}
                scanning={scanning}
                syncingReviews={syncingReviews}
                onSyncReviews={handleSyncReviews}
                onEditReviews={() => {
                  setTab('setup');
                  window.scrollTo({ top: 0, behavior: 'auto' });
                }}
              />
            )}
            {tab === 'products' && <ProductCoverageView brand={activeBrand} scan={activeScan} />}
            {tab === 'setup' && (
              <BrandSetupView
                brand={activeBrand}
                onSave={handleSaveBrand}
                onRegeneratePrompts={handleRegeneratePrompts}
                onImportJson={handleImportJson}
                onDeleteBrand={handleDeleteBrand}
                canDelete={brands.length > 1}
              />
            )}
            {tab === 'trends' && (
              <HistoryTrendsView
                brand={activeBrand}
                scans={scans}
                activeScanId={activeScan?.id}
                onSelectScan={handleSelectHistoricalScan}
              />
            )}
          </>
        )}
      </main>

      {/* Slide-Over Answer Inspector */}
      <AnswerDrawer
        cell={selectedCell}
        brandName={activeBrand?.name || ''}
        onClose={() => setSelectedCell(null)}
      />

      {/* API Keys Modal */}
      <ApiKeysModal
        open={keysModalOpen}
        engines={enginesInfo}
        openrouterConfigured={openrouterConfigured}
        sessionKeys={sessionKeys}
        onSaveKeys={(keys) => {
          setSessionKeys(keys);
          if (keys.openrouter) {
            setMode('live');
            setErrorBanner('');
          }
        }}
        onClose={() => setKeysModalOpen(false)}
      />
    </div>
  );
}
