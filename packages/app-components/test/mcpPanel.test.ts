// @vitest-environment jsdom
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import { IconResolverKey } from '@moonshot-ai/app-ui';
import { getIcon, type IconName } from '@moonshot-ai/app-ui/icons';
import type {
  AppMcpGlobalServerConfig,
  AppMcpManagedServer,
  AppMcpServerConfig,
} from '@moonshot-ai/app-core/api';
import { getClientApi, initClientApi, resetClientApi } from '@moonshot-ai/app-client/client';
import {
  useMcpAuthorization,
  type McpAuthorizationTarget,
  type McpAuthorizationViewState,
} from '@moonshot-ai/app-client/composables';

type McpApi = Pick<ReturnType<typeof getClientApi>,
  | 'listMcpServers'
  | 'addMcpServer'
  | 'updateMcpServer'
  | 'removeMcpServer'
  | 'testMcpServer'
>;

const fakes = vi.hoisted(() => ({
  authorization: null as unknown as ReturnType<typeof useMcpAuthorization>,
}));

vi.mock('@moonshot-ai/app-client/composables', async (importOriginal) => ({
  ...await importOriginal<typeof import('@moonshot-ai/app-client/composables')>(),
  useMcpAuthorization: () => fakes.authorization,
}));

vi.mock('@moonshot-ai/app-client/stores', () => ({
  hostsStore: () => ({ hosts: [] }),
}));

import McpPanel from '../src/settings/McpPanel.vue';

let app: App | null = null;
let host: HTMLDivElement;
let api: McpApi;
let authorization: ReturnType<typeof useMcpAuthorization>;
let serverList: AppMcpManagedServer[];

function server(
  name: string,
  source: AppMcpManagedServer['source'],
  config: AppMcpServerConfig,
  overrides: Partial<AppMcpManagedServer> = {},
): AppMcpManagedServer {
  return {
    name,
    source,
    config,
    origin: source === 'global' ? '/home/user/.kimi-code/config.toml' : source,
    mutable: source === 'global',
    ...overrides,
  };
}

function stdioConfig(
  overrides: Partial<Extract<AppMcpServerConfig, { transport: 'stdio' }>> = {},
): AppMcpServerConfig {
  return {
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@example/mcp-server'],
    ...overrides,
  };
}

function remoteConfig(
  overrides: Partial<Extract<AppMcpServerConfig, { transport: 'http' }>> = {},
): AppMcpServerConfig {
  return {
    transport: 'http',
    url: 'https://mcp.example.test/mcp',
    ...overrides,
  };
}

function makeAuthorization(): ReturnType<typeof useMcpAuthorization> {
  const states = reactive<Record<string, McpAuthorizationViewState>>({});
  return {
    states,
    refresh: vi.fn(async () => {
      for (const item of serverList) {
        if (item.config.transport !== 'stdio' && item.config.auth === 'oauth' && states[item.name] === undefined) {
          states[item.name] = { phase: 'idle', status: 'oauth-required' };
        }
      }
    }),
    authorize: vi.fn(async (target: McpAuthorizationTarget) => {
      states[target.runtimeName] = { phase: 'waiting', status: 'oauth-required' };
    }),
    authorizePlugin: vi.fn(async () => {}),
    cancel: vi.fn(async (name: string) => {
      states[name] = { phase: 'idle', status: 'oauth-required' };
    }),
    reset: vi.fn(async (target: McpAuthorizationTarget) => {
      states[target.runtimeName] = { phase: 'idle', status: 'oauth-required' };
    }),
  };
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  host = document.createElement('div');
  document.body.append(host);
  serverList = [];
  authorization = makeAuthorization();
  fakes.authorization = authorization;
  api = {
    listMcpServers: vi.fn(async () => serverList),
    addMcpServer: vi.fn(async () => serverList),
    updateMcpServer: vi.fn(async () => serverList),
    removeMcpServer: vi.fn(async () => serverList),
    testMcpServer: vi.fn(async () => ({ success: true, output: 'Connected' })),
  };
  initClientApi(api as never);
});

afterEach(() => {
  app?.unmount();
  app = null;
  resetClientApi();
  host.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let index = 0; index < 6; index += 1) await nextTick();
}

async function mountPanel(): Promise<void> {
  app = createApp({ render: () => h(McpPanel) });
  app.use(createKimiI18n({ locale: 'en' }));
  app.provide(IconResolverKey, (name) => getIcon(name as IconName)?.component);
  app.mount(host);
  await settle();
}

function row(name: string): HTMLElement {
  const item = [...host.querySelectorAll<HTMLElement>('.mcp-server')]
    .find((candidate) => candidate.getAttribute('aria-label') === name);
  expect(item, name).toBeDefined();
  return item!;
}

function button(label: string, root: ParentNode = document.body): HTMLButtonElement {
  const item = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label);
  expect(item, label).toBeDefined();
  return item!;
}

function dialog(label: string): HTMLElement {
  const item = document.body.querySelector<HTMLElement>(`[role="dialog"][aria-label="${label}"]`);
  expect(item, label).not.toBeNull();
  return item!;
}

async function openAdd(): Promise<void> {
  button('Add MCP server').click();
  await nextTick();
}

async function setField(id: string, value: string): Promise<void> {
  const input = document.getElementById(id);
  expect(input, id).toBeInstanceOf(HTMLElement);
  (input as HTMLInputElement | HTMLTextAreaElement).value = value;
  input!.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

async function select(id: string, label: string): Promise<void> {
  const trigger = document.getElementById(id);
  expect(trigger, id).toBeInstanceOf(HTMLButtonElement);
  (trigger as HTMLButtonElement).click();
  await nextTick();
  const option = [...document.querySelectorAll<HTMLButtonElement>('.ui-select__option')]
    .find((candidate) => candidate.textContent?.trim() === label);
  expect(option, label).toBeDefined();
  option!.click();
  await nextTick();
}

function submitForm(): void {
  const form = document.getElementById('mcp-server-form');
  expect(form).not.toBeNull();
  form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

describe('McpPanel', () => {
  it('groups sources and keeps non-global configuration read-only', async () => {
    serverList = [
      server('global-demo', 'global', stdioConfig()),
      server('plugin-demo', 'plugin', stdioConfig(), {
        mutable: true,
        plugin: { id: 'example-plugin', name: 'plugin-demo' },
      }),
      server('caller-demo', 'caller', remoteConfig(), { mutable: true }),
    ];
    await mountPanel();

    expect([...host.querySelectorAll('.mcp-group .sec-title')].map((item) => item.textContent)).toEqual([
      'User configuration',
      'Installed plugins',
      'App integrations',
    ]);
    expect(row('global-demo').textContent).toContain('npx -y @example/mcp-server');
    expect(row('global-demo').querySelector('[role="switch"]')).not.toBeNull();
    for (const name of ['plugin-demo', 'caller-demo']) {
      expect(row(name).querySelector('[role="switch"]')).toBeNull();
      expect(row(name).textContent).not.toContain('Edit');
      expect(row(name).textContent).not.toContain('Delete');
      expect(row(name).textContent).toContain('Test connection');
    }

    vi.mocked(api.listMcpServers).mockRejectedValueOnce(new Error('Connection unavailable'));
    serverList = [];
    app?.unmount();
    await settle();
    await mountPanel();
    expect(host.textContent).toContain("Couldn't load MCP servers: Connection unavailable");
    button('Retry').click();
    await settle();
    expect(host.textContent).toContain('No MCP servers yet');
    await openAdd();
    expect(dialog('Add MCP server')).toBeDefined();
  });

  it('saves a complete stdio configuration', async () => {
    await mountPanel();
    await openAdd();
    await setField('mcp-server-name', 'local-tools');
    await setField('mcp-server-command', 'node');
    await setField('mcp-server-args', 'server.js\n--verbose');
    await setField('mcp-server-cwd', '/workspace/project');
    await setField('mcp-server-env', ' TOKEN=abc=123 \nEMPTY=');
    await select('mcp-server-executor', 'kaos');
    await setField('mcp-server-environment', 'environment-1');
    await setField('mcp-server-startup-timeout', '15000');
    await setField('mcp-server-tool-timeout', '120000');
    await setField('mcp-server-enabled-tools', 'read_file\nlist_files');
    await setField('mcp-server-disabled-tools', 'write_file');
    button('Enabled', dialog('Add MCP server')).click();
    button('Deferred loading', dialog('Add MCP server')).click();
    submitForm();
    await settle();

    const expected: AppMcpGlobalServerConfig = {
      name: 'local-tools',
      transport: 'stdio',
      command: 'node',
      args: ['server.js', '--verbose'],
      env: { TOKEN: 'abc=123', EMPTY: '' },
      cwd: '/workspace/project',
      executor: 'kaos',
      environmentId: 'environment-1',
      enabled: false,
      deferred: true,
      startupTimeoutMs: 15000,
      toolTimeoutMs: 120000,
      enabledTools: ['read_file', 'list_files'],
      disabledTools: ['write_file'],
    };
    expect(api.addMcpServer).toHaveBeenCalledWith(expected);
    expect(document.getElementById('mcp-server-form')).toBeNull();
  });

  it('saves HTTP and SSE headers and authorization settings', async () => {
    await mountPanel();
    for (const transport of ['HTTP', 'SSE']) {
      await openAdd();
      await setField('mcp-server-name', transport.toLowerCase());
      await select('mcp-server-transport', transport);
      await setField('mcp-server-url', 'https://mcp.example.test/mcp');
      await setField('mcp-server-headers', 'X-Token=abc=123');
      button('Use OAuth authorization', dialog('Add MCP server')).click();
      await setField('mcp-server-bearer', 'YOUR_API_KEY');
      submitForm();
      await settle();
    }

    expect(api.addMcpServer).toHaveBeenNthCalledWith(1, expect.objectContaining({
      name: 'http',
      transport: 'http',
      url: 'https://mcp.example.test/mcp',
      headers: { 'X-Token': 'abc=123' },
      auth: 'oauth',
      bearerTokenEnvVar: 'YOUR_API_KEY',
    }));
    expect(api.addMcpServer).toHaveBeenNthCalledWith(2, expect.objectContaining({
      name: 'sse',
      transport: 'sse',
      auth: 'oauth',
      bearerTokenEnvVar: 'YOUR_API_KEY',
    }));
  });

  it('edits the full configuration without dropping secrets or advanced fields', async () => {
    const local = server('local-tools', 'global', stdioConfig({
      env: { TOKEN: 'secret' },
      cwd: '/workspace/project',
      executor: 'kaos',
      environmentId: 'environment-1',
      startupTimeoutMs: 15000,
      toolTimeoutMs: 120000,
      enabledTools: ['read_file'],
      disabledTools: ['write_file'],
    }));
    const remote = server('remote-tools', 'global', remoteConfig({
      headers: { 'X-Token': 'secret' },
      auth: 'oauth',
      bearerTokenEnvVar: 'YOUR_API_KEY',
      enabledTools: ['search'],
    }));
    serverList = [local, remote];
    await mountPanel();

    button('Edit', row('local-tools')).click();
    await nextTick();
    expect((document.getElementById('mcp-server-name') as HTMLInputElement).readOnly).toBe(true);
    expect((document.getElementById('mcp-server-env') as HTMLTextAreaElement).value).toBe('TOKEN=secret');
    expect((document.getElementById('mcp-server-environment') as HTMLInputElement).value).toBe('environment-1');
    expect((document.getElementById('mcp-server-startup-timeout') as HTMLInputElement).value).toBe('15000');
    submitForm();
    await settle();
    expect(api.updateMcpServer).toHaveBeenCalledWith('local-tools', {
      ...local.config,
      name: 'local-tools',
      enabled: true,
      deferred: false,
    });

    button('Edit', row('remote-tools')).click();
    await nextTick();
    expect((document.getElementById('mcp-server-headers') as HTMLTextAreaElement).value).toBe('X-Token=secret');
    expect((document.getElementById('mcp-server-bearer') as HTMLInputElement).value).toBe('YOUR_API_KEY');
    await setField('mcp-server-url', 'https://other.example.test/mcp');
    submitForm();
    await settle();
    expect(api.updateMcpServer).toHaveBeenCalledWith('remote-tools', {
      ...remote.config,
      name: 'remote-tools',
      url: 'https://other.example.test/mcp',
      enabled: true,
      deferred: false,
      startupTimeoutMs: undefined,
      toolTimeoutMs: undefined,
      disabledTools: undefined,
    });
  });

  it('validates input and clears fields that do not apply to a new transport', async () => {
    serverList = [server('existing', 'global', stdioConfig())];
    await mountPanel();
    await openAdd();
    await setField('mcp-server-name', 'existing');
    await setField('mcp-server-command', 'node');
    await setField('mcp-server-env', 'INVALID');
    await setField('mcp-server-startup-timeout', '2147483648');
    await setField('mcp-server-tool-timeout', '1.5');
    submitForm();
    await nextTick();
    expect(dialog('Add MCP server').textContent).toContain('An MCP server with this name already exists');
    expect(dialog('Add MCP server').textContent).toContain('Enter KEY=value with a non-empty key on every line');
    expect(dialog('Add MCP server').textContent).toContain('Enter a whole number from 1 to 2147483647');
    expect(api.addMcpServer).not.toHaveBeenCalled();

    await setField('mcp-server-name', 'remote');
    await setField('mcp-server-env', 'TOKEN=secret');
    await setField('mcp-server-startup-timeout', '');
    await setField('mcp-server-tool-timeout', '');
    await setField('mcp-server-args', '--secret');
    await select('mcp-server-executor', 'kaos');
    await select('mcp-server-transport', 'HTTP');
    await setField('mcp-server-url', 'ftp://example.test/mcp');
    await setField('mcp-server-headers', 'INVALID');
    submitForm();
    await nextTick();
    expect(dialog('Add MCP server').textContent).toContain('Enter a valid HTTP or HTTPS URL');
    expect(api.addMcpServer).not.toHaveBeenCalled();

    await setField('mcp-server-url', 'https://mcp.example.test/mcp');
    await setField('mcp-server-headers', 'X-Token=abc');
    button('Use OAuth authorization', dialog('Add MCP server')).click();
    await setField('mcp-server-bearer', 'YOUR_API_KEY');
    await select('mcp-server-transport', 'stdio');
    await select('mcp-server-transport', 'HTTP');
    expect((document.getElementById('mcp-server-url') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('mcp-server-headers') as HTMLTextAreaElement).value).toBe('');
    expect((document.getElementById('mcp-server-bearer') as HTMLInputElement).value).toBe('');
    expect(button('Use OAuth authorization', dialog('Add MCP server')).getAttribute('aria-checked')).toBe('false');
    await setField('mcp-server-url', 'https://mcp.example.test/mcp');
    submitForm();
    await settle();
    expect(api.addMcpServer).toHaveBeenCalledWith({
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example.test/mcp',
      enabled: true,
      deferred: false,
      headers: undefined,
      auth: undefined,
      bearerTokenEnvVar: undefined,
      startupTimeoutMs: undefined,
      toolTimeoutMs: undefined,
      enabledTools: undefined,
      disabledTools: undefined,
    });
  });

  it('toggles global servers and reports failures', async () => {
    serverList = [server('global-demo', 'global', stdioConfig())];
    vi.mocked(api.updateMcpServer).mockRejectedValueOnce(new Error('Update failed'));
    await mountPanel();

    const toggle = row('global-demo').querySelector<HTMLButtonElement>('[role="switch"]')!;
    toggle.click();
    await settle();
    expect(api.updateMcpServer).toHaveBeenCalledWith('global-demo', { ...stdioConfig(), enabled: false });
    expect(row('global-demo').textContent).toContain('Update failed');

    toggle.click();
    await settle();
    expect(api.updateMcpServer).toHaveBeenLastCalledWith('global-demo', { ...stdioConfig(), enabled: false });
    expect(api.listMcpServers).toHaveBeenCalledTimes(2);
    expect(row('global-demo').textContent).not.toContain('Update failed');
  });

  it('keeps deletion errors in the visible confirmation dialog', async () => {
    serverList = [server('global-demo', 'global', stdioConfig())];
    vi.mocked(api.removeMcpServer).mockRejectedValueOnce(new Error('Delete failed'));
    await mountPanel();

    button('Delete', row('global-demo')).click();
    await nextTick();
    button('Delete', dialog('Delete MCP server')).click();
    await settle();
    const confirmation = dialog('Delete MCP server');
    expect(confirmation.querySelector('.confirm-dialog__message')?.textContent).toContain('Delete failed');
    expect(confirmation.getAttribute('inert')).toBe('false');
    expect(row('global-demo').querySelector('[role="alert"]')).toBeNull();

    button('Delete', confirmation).click();
    await settle();
    expect(document.querySelector('[aria-label="Delete MCP server"]')).toBeNull();
  });

  it('tests saved and draft configurations and shows failure output', async () => {
    serverList = [server('global-demo', 'global', stdioConfig())];
    await mountPanel();
    button('Test connection', row('global-demo')).click();
    await settle();
    expect(api.testMcpServer).toHaveBeenCalledWith({ name: 'global-demo' });
    expect(row('global-demo').textContent).toContain('Connection successful');
    expect(row('global-demo').textContent).toContain('Connected');

    vi.mocked(api.testMcpServer).mockRejectedValueOnce(new Error('Request failed'));
    button('Test connection', row('global-demo')).click();
    await settle();
    expect(row('global-demo').textContent).toContain("Couldn't test the connection");
    expect(row('global-demo').textContent).toContain('Request failed');

    await openAdd();
    await setField('mcp-server-name', 'draft');
    await setField('mcp-server-command', 'node');
    await setField('mcp-server-cwd', '/workspace/project');
    await setField('mcp-server-args', 'server.js');
    vi.mocked(api.testMcpServer).mockResolvedValueOnce({ success: false, output: 'Process exited' });
    button('Test connection', dialog('Add MCP server')).click();
    await settle();
    const expected: AppMcpGlobalServerConfig = {
      name: 'draft',
      transport: 'stdio',
      command: 'node',
      args: ['server.js'],
      cwd: '/workspace/project',
      enabled: true,
      deferred: false,
      env: undefined,
      executor: undefined,
      environmentId: undefined,
      startupTimeoutMs: undefined,
      toolTimeoutMs: undefined,
      enabledTools: undefined,
      disabledTools: undefined,
    };
    expect(api.testMcpServer).toHaveBeenLastCalledWith({ server: expected, cwd: '/workspace/project' });
    expect(dialog('Add MCP server').textContent).toContain('Connection test failed');
    expect(dialog('Add MCP server').textContent).toContain('Process exited');

    await select('mcp-server-transport', 'HTTP');
    await setField('mcp-server-url', 'https://mcp.example.test/mcp');
    button('Test connection', dialog('Add MCP server')).click();
    await settle();
    expect(api.testMcpServer).toHaveBeenLastCalledWith({
      server: expect.objectContaining({ transport: 'http', url: 'https://mcp.example.test/mcp' }),
      cwd: undefined,
    });
  });

  it('starts and cancels global OAuth and resets authorization through a confirmation', async () => {
    serverList = [
      server('global-demo', 'global', remoteConfig({ auth: 'oauth' })),
      server('global-broken', 'global', remoteConfig({ auth: 'oauth' })),
    ];
    authorization.states['global-broken'] = { phase: 'idle', status: 'oauth-authorized' };
    await mountPanel();
    const target: McpAuthorizationTarget = {
      pluginId: undefined,
      serverName: 'global-demo',
      runtimeName: 'global-demo',
    };
    button('Connect', row('global-demo')).click();
    await settle();
    expect(authorization.authorize).toHaveBeenCalledWith(target);
    expect(authorization.authorizePlugin).not.toHaveBeenCalled();

    button('Cancel', row('global-demo')).click();
    await settle();
    expect(authorization.cancel).toHaveBeenCalledWith('global-demo');

    authorization.states['global-demo'] = { phase: 'idle', status: 'oauth-authorized' };
    await nextTick();
    button('Disconnect', row('global-demo')).click();
    await nextTick();
    button('Disconnect', dialog('Disconnect')).click();
    await settle();
    expect(authorization.reset).toHaveBeenCalledWith(target);
    expect(document.querySelector('[aria-label="Disconnect"]')).toBeNull();
    expect(button('Connect', row('global-demo'))).toBeDefined();

    button('Disconnect', row('global-broken')).click();
    await nextTick();
    vi.mocked(authorization.reset).mockImplementationOnce(async (resetTarget) => {
      authorization.states[resetTarget.runtimeName] = {
        phase: 'idle',
        status: 'oauth-authorized',
        error: 'Reset failed',
      };
    });
    button('Disconnect', dialog('Disconnect')).click();
    await settle();
    expect(authorization.reset).toHaveBeenLastCalledWith({
      pluginId: undefined,
      serverName: 'global-broken',
      runtimeName: 'global-broken',
    });
    expect(dialog('Disconnect').querySelector('.confirm-dialog__message')?.textContent).toContain('Reset failed');
    expect(row('global-broken').textContent).toContain('Authorization failed. Please try again later');
    button('Disconnect', dialog('Disconnect')).click();
    await settle();
    expect(document.querySelector('[aria-label="Disconnect"]')).toBeNull();
    expect(button('Connect', row('global-broken'))).toBeDefined();
    expect(api.listMcpServers).toHaveBeenCalledTimes(1);
  });

  it('does not close the form while saving', async () => {
    let finishSave: (() => void) | undefined;
    vi.mocked(api.addMcpServer).mockImplementationOnce(() => new Promise((resolve) => {
      finishSave = () => resolve(serverList);
    }));
    await mountPanel();
    await openAdd();
    await setField('mcp-server-name', 'draft');
    await setField('mcp-server-command', 'node');
    submitForm();
    await nextTick();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await nextTick();
    expect(document.getElementById('mcp-server-form')).not.toBeNull();
    expect(dialog('Add MCP server').querySelector('.ui-dialog__close')).toBeNull();
    expect(button('Cancel', dialog('Add MCP server')).disabled).toBe(true);
    button('Save', dialog('Add MCP server')).click();
    expect(api.addMcpServer).toHaveBeenCalledTimes(1);

    finishSave!();
    await settle();
    expect(document.getElementById('mcp-server-form')).toBeNull();
  });
});
