// @vitest-environment jsdom
import { createApp, h, nextTick, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import { IconResolverKey } from '@moonshot-ai/app-ui';

const fakes = vi.hoisted(() => ({
  fetchProviderModels: vi.fn(),
  notify: vi.fn(),
  getProvider: vi.fn(),
  loadPresetCatalog: vi.fn(),
}));

vi.mock('@moonshot-ai/app-client/client', () => ({
  useKimiWebClient: () => ({
    presetCatalogProviders: ref([]),
    presetCatalogState: ref('idle'),
    providers: ref([]),
    config: ref(undefined),
    notify: fakes.notify,
    getProvider: fakes.getProvider,
    loadPresetCatalog: fakes.loadPresetCatalog,
    fetchProviderModels: fakes.fetchProviderModels,
  }),
}));

import ProviderForm from '../src/settings/ProviderForm.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  });
  vi.stubGlobal('fetch', vi.fn());
  fakes.fetchProviderModels.mockReset();
  fakes.fetchProviderModels.mockResolvedValue({ ok: true, models: [{ id: 'model-preview' }] });
  fakes.notify.mockReset();
  fakes.getProvider.mockReset();
  fakes.loadPresetCatalog.mockReset();
});

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index++) {
    await nextTick();
    await Promise.resolve();
  }
}

function setInput(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('custom provider model fetching', () => {
  it('sends the form to the client and adds fetched models without a direct fetch', async () => {
    host = document.createElement('div');
    document.body.append(host);
    app = createApp({ render: () => h(ProviderForm, { mode: 'add' }) });
    app.provide(IconResolverKey, (name) => ({ render: () => h('svg', { 'data-icon': name }) }));
    app.use(createKimiI18n({ locale: 'en' }));
    app.mount(host);
    await flush();

    setInput(host.querySelector<HTMLInputElement>('input[type="password"]')!, 'sk-preview');
    const baseUrl = Array.from(host.querySelectorAll<HTMLElement>('.pf-field'))
      .find((field) => field.querySelector('label')?.textContent?.startsWith('Base URL') === true)!
      .querySelector<HTMLInputElement>('input')!;
    setInput(baseUrl, 'https://proxy.example/v1');
    await flush();
    const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
      .find((item) => item.textContent === 'Fetch model list')!;
    expect(button.disabled).toBe(false);

    button.click();
    await flush();

    expect(fakes.fetchProviderModels).toHaveBeenCalledWith({
      type: 'openai',
      baseUrl: 'https://proxy.example/v1',
      apiKey: 'sk-preview',
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(fakes.notify).toHaveBeenCalledWith({ severity: 'success', title: 'Model list updated (1 new)' });
    const rows = Array.from(host.querySelectorAll<HTMLElement>('.pmt-grid:not(.pmt-head)'))
      .map((row) => Array.from(row.querySelectorAll<HTMLInputElement>('input')).map((input) => input.value));
    expect(rows).toContainEqual(['model-preview', '256000', '']);
    expect(fakes.getProvider).not.toHaveBeenCalled();
    expect(fakes.loadPresetCatalog).not.toHaveBeenCalled();
  });
});
