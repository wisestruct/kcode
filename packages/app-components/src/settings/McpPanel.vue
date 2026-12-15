<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Icon,
  Input,
  Link,
  Select,
  Spinner,
  Switch,
  Textarea,
  Tooltip,
} from '@moonshot-ai/app-ui';
import {
  useMcpAuthorization,
  useMcpServers,
  type McpAuthorizationTarget,
  type McpAuthorizationViewState,
  type McpServerTestOutcome,
} from '@moonshot-ai/app-client/composables';
import { hostsStore } from '@moonshot-ai/app-client/stores';
import type {
  AppMcpManagedServer,
  AppMcpGlobalServerConfig,
} from '@moonshot-ai/app-core/api';
import ConfirmDialog from '../dialogs/ConfirmDialog.vue';

type McpSource = AppMcpManagedServer['source'];
type McpFormTransport = 'stdio' | 'http' | 'sse';
type McpExecutor = '' | 'local' | 'kaos';

interface McpForm {
  name: string;
  transport: McpFormTransport;
  command: string;
  url: string;
  args: string;
  cwd: string;
  env: string;
  headers: string;
  executor: McpExecutor;
  environmentId: string;
  oauth: boolean;
  bearerTokenEnvVar: string;
  enabled: boolean;
  deferred: boolean;
  startupTimeoutMs: string;
  toolTimeoutMs: string;
  enabledTools: string;
  disabledTools: string;
}

const { t } = useI18n();
const authorization = useMcpAuthorization();
const {
  servers,
  loading,
  loaded,
  loadError,
  operations,
  operationErrors,
  testResults,
  deleting,
  loadServers,
  isEditable,
  isOperating,
  runOperation,
  toggleServer,
  testServer,
  saveServer,
  testDraftServer,
  removeServer,
} = useMcpServers();
const authorizationError = ref<string>();
const formOpen = ref(false);
const editingName = ref<string>();
const formAction = ref<'saving' | 'testing'>();
const formSubmitError = ref<string>();
const formErrors = reactive<Record<string, string>>({});
const formTestResult = ref<McpServerTestOutcome>();
const deleteTarget = ref<AppMcpManagedServer>();
const resetTarget = ref<AppMcpManagedServer>();
const resetBusyName = ref<string>();

const form = reactive<McpForm>({
  name: '',
  transport: 'stdio',
  command: '',
  url: '',
  args: '',
  cwd: '',
  env: '',
  headers: '',
  executor: '',
  environmentId: '',
  oauth: false,
  bearerTokenEnvVar: '',
  enabled: true,
  deferred: false,
  startupTimeoutMs: '',
  toolTimeoutMs: '',
  enabledTools: '',
  disabledTools: '',
});

const transportOptions = [
  { value: 'stdio', label: 'stdio' },
  { value: 'http', label: 'HTTP' },
  { value: 'sse', label: 'SSE' },
];
const executorOptions = computed(() => [
  { value: '', label: t('settings.mcp.executorDefault') },
  { value: 'local', label: 'local' },
  { value: 'kaos', label: 'kaos' },
]);
const sourceGroups = computed(() => {
  const groups: Array<{ source: McpSource; servers: AppMcpManagedServer[] }> = [
    { source: 'global', servers: [] },
    { source: 'plugin', servers: [] },
    { source: 'caller', servers: [] },
  ];
  for (const server of servers.value) {
    groups.find((group) => group.source === server.source)?.servers.push(server);
  }
  return groups.filter((group) => group.servers.length > 0);
});
const formBusy = computed(() => formAction.value !== undefined);
const resetBusy = computed(() => {
  if (resetTarget.value === undefined) return false;
  return resetBusyName.value === resetTarget.value.name
    || authState(resetTarget.value).phase === 'resetting';
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function refreshAuthorization(): Promise<void> {
  authorizationError.value = undefined;
  try {
    await authorization.refresh();
  } catch (error) {
    authorizationError.value = errorMessage(error);
  }
}

onMounted(() => {
  void Promise.all([loadServers(), refreshAuthorization()]);
});

function authState(server: AppMcpManagedServer): McpAuthorizationViewState {
  return authorization.states[server.name] ?? { phase: 'idle' };
}

function isBusy(server: AppMcpManagedServer): boolean {
  return isOperating(server.name) || authState(server).phase !== 'idle';
}

function controlsDisabled(server: AppMcpManagedServer): boolean {
  return deleting.value || isBusy(server);
}

function targetOf(server: AppMcpManagedServer): McpAuthorizationTarget {
  return {
    pluginId: server.plugin?.id,
    serverName: server.plugin?.name ?? server.name,
    runtimeName: server.name,
  };
}

function hasOAuth(server: AppMcpManagedServer): boolean {
  if (server.source === 'caller' || server.config.transport === 'stdio') return false;
  return server.config.auth === 'oauth'
    || ['oauth-required', 'oauth-expired', 'oauth-authorized'].includes(authState(server).status ?? '');
}

function endpoint(server: AppMcpManagedServer): string {
  if (server.config.transport === 'stdio') {
    return [server.config.command, ...(server.config.args ?? [])].join(' ');
  }
  return server.config.url;
}

async function authorizeServer(server: AppMcpManagedServer): Promise<void> {
  if (!hasOAuth(server) || controlsDisabled(server)) return;
  await runOperation(server.name, 'authorize', async () => {
    await authorization.authorize(targetOf(server));
  });
}

async function cancelAuthorization(server: AppMcpManagedServer): Promise<void> {
  if (operations[server.name] !== undefined || deleting.value) return;
  await runOperation(server.name, 'cancel', async () => {
    await authorization.cancel(server.name);
  });
}

function requestReset(server: AppMcpManagedServer): void {
  if (!hasOAuth(server) || controlsDisabled(server) || authState(server).status !== 'oauth-authorized') return;
  resetTarget.value = server;
}

async function confirmReset(): Promise<void> {
  const target = resetTarget.value;
  if (target === undefined || resetBusy.value) return;
  resetBusyName.value = target.name;
  try {
    await authorization.reset(targetOf(target));
    if (!authState(target).error) resetTarget.value = undefined;
  } finally {
    resetBusyName.value = undefined;
  }
}

function formatValues(values: Record<string, string> | undefined): string {
  return Object.entries(values ?? {}).map(([key, value]) => `${key}=${value}`).join('\n');
}

function fillForm(next: McpForm): void {
  Object.assign(form, next);
  for (const key of Object.keys(formErrors)) delete formErrors[key];
  formSubmitError.value = undefined;
  formTestResult.value = undefined;
  formAction.value = undefined;
}

function baseForm(): McpForm {
  return {
    name: '',
    transport: 'stdio',
    command: '',
    url: '',
    args: '',
    cwd: '',
    env: '',
    headers: '',
    executor: '',
    environmentId: '',
    oauth: false,
    bearerTokenEnvVar: '',
    enabled: true,
    deferred: false,
    startupTimeoutMs: '',
    toolTimeoutMs: '',
    enabledTools: '',
    disabledTools: '',
  };
}

function openAdd(): void {
  if (formBusy.value || deleting.value) return;
  editingName.value = undefined;
  fillForm(baseForm());
  formOpen.value = true;
}

function openEdit(server: AppMcpManagedServer): void {
  if (!isEditable(server) || controlsDisabled(server) || formBusy.value) return;
  const { config } = server;
  const next = baseForm();
  next.name = server.name;
  next.transport = config.transport;
  next.enabled = config.enabled ?? true;
  next.deferred = config.deferred ?? false;
  next.startupTimeoutMs = config.startupTimeoutMs?.toString() ?? '';
  next.toolTimeoutMs = config.toolTimeoutMs?.toString() ?? '';
  next.enabledTools = config.enabledTools?.join('\n') ?? '';
  next.disabledTools = config.disabledTools?.join('\n') ?? '';
  if (config.transport === 'stdio') {
    next.command = config.command;
    next.args = config.args?.join('\n') ?? '';
    next.cwd = config.cwd ?? '';
    next.env = formatValues(config.env);
    next.executor = config.executor ?? '';
    next.environmentId = config.environmentId ?? '';
  } else {
    next.url = config.url;
    next.headers = formatValues(config.headers);
    next.oauth = config.auth === 'oauth';
    next.bearerTokenEnvVar = config.bearerTokenEnvVar ?? '';
  }
  editingName.value = server.name;
  fillForm(next);
  formOpen.value = true;
}

function closeForm(): void {
  if (formBusy.value) return;
  formOpen.value = false;
  editingName.value = undefined;
}

function changeTransport(transport: string): void {
  if (formBusy.value || (transport !== 'stdio' && transport !== 'http' && transport !== 'sse')) return;
  const wasStdio = form.transport === 'stdio';
  const isStdio = transport === 'stdio';
  if (wasStdio !== isStdio) {
    if (isStdio) {
      form.url = '';
      form.headers = '';
      form.oauth = false;
      form.bearerTokenEnvVar = '';
    } else {
      form.command = '';
      form.args = '';
      form.cwd = '';
      form.env = '';
      form.executor = '';
      form.environmentId = '';
    }
  }
  form.transport = transport;
  formTestResult.value = undefined;
  formSubmitError.value = undefined;
}

function changeExecutor(executor: string): void {
  if (formBusy.value || (executor !== '' && executor !== 'local' && executor !== 'kaos')) return;
  form.executor = executor;
}

function optional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function listValues(value: string): string[] | undefined {
  const values = value.split(/\r?\n/).filter((item) => item.trim() !== '');
  return values.length === 0 ? undefined : values;
}

function timeoutValue(value: string, field: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (!/^\d+$/.test(trimmed)) {
    formErrors[field] = t('settings.mcp.timeoutInvalid');
    return undefined;
  }
  const parsed = Number(trimmed);
  if (parsed < 1 || parsed > 2_147_483_647) {
    formErrors[field] = t('settings.mcp.timeoutInvalid');
    return undefined;
  }
  return parsed;
}

function keyValues(value: string, field: 'env' | 'headers'): Record<string, string> | undefined {
  const entries: Array<[string, string]> = [];
  for (const line of value.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const separator = line.indexOf('=');
    const key = separator < 0 ? '' : line.slice(0, separator).trim();
    if (key === '') {
      formErrors[field] = t('settings.mcp.keyValueInvalid');
      return undefined;
    }
    entries.push([key, line.slice(separator + 1).trim()]);
  }
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

function buildServer(): AppMcpGlobalServerConfig | undefined {
  for (const key of Object.keys(formErrors)) delete formErrors[key];
  const name = form.name.trim();
  if (name === '') formErrors.name = t('settings.mcp.nameRequired');
  if (editingName.value === undefined && servers.value.some((server) => server.name === name)) {
    formErrors.name = t('settings.mcp.nameDuplicate');
  }
  const startupTimeoutMs = timeoutValue(form.startupTimeoutMs, 'startupTimeoutMs');
  const toolTimeoutMs = timeoutValue(form.toolTimeoutMs, 'toolTimeoutMs');
  const common = {
    enabled: form.enabled,
    deferred: form.deferred,
    startupTimeoutMs,
    toolTimeoutMs,
    enabledTools: listValues(form.enabledTools),
    disabledTools: listValues(form.disabledTools),
  };
  let config: AppMcpGlobalServerConfig | undefined;
  if (form.transport === 'stdio') {
    const command = form.command.trim();
    if (command === '') formErrors.command = t('settings.mcp.commandRequired');
    config = {
      name,
      ...common,
      transport: 'stdio',
      command,
      args: listValues(form.args),
      env: keyValues(form.env, 'env'),
      cwd: optional(form.cwd),
      executor: form.executor === '' ? undefined : form.executor,
      environmentId: optional(form.environmentId),
    };
  } else {
    const url = form.url.trim();
    if (url === '') {
      formErrors.url = t('settings.mcp.urlRequired');
    } else {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          formErrors.url = t('settings.mcp.urlInvalid');
        }
      } catch {
        formErrors.url = t('settings.mcp.urlInvalid');
      }
    }
    config = {
      name,
      ...common,
      transport: form.transport,
      url,
      headers: keyValues(form.headers, 'headers'),
      auth: form.oauth ? 'oauth' : undefined,
      bearerTokenEnvVar: optional(form.bearerTokenEnvVar),
    };
  }
  return Object.keys(formErrors).length === 0 ? config : undefined;
}

async function saveForm(): Promise<void> {
  if (formBusy.value) return;
  const server = buildServer();
  if (server === undefined) return;
  formAction.value = 'saving';
  formSubmitError.value = undefined;
  formTestResult.value = undefined;
  try {
    await saveServer(server, editingName.value);
    formOpen.value = false;
    editingName.value = undefined;
  } catch (error) {
    formSubmitError.value = errorMessage(error);
  } finally {
    formAction.value = undefined;
  }
}

async function testForm(): Promise<void> {
  if (formBusy.value) return;
  const server = buildServer();
  if (server === undefined) return;
  formAction.value = 'testing';
  formSubmitError.value = undefined;
  formTestResult.value = undefined;
  try {
    formTestResult.value = await testDraftServer(server);
  } finally {
    formAction.value = undefined;
  }
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value;
  if (target === undefined || !isEditable(target) || isBusy(target)) return;
  if (await removeServer(target)) deleteTarget.value = undefined;
}
</script>

<template>
  <section class="sec mcp-panel">
    <div class="mcp-panel__top">
      <div class="mcp-panel__heading">
        <h3 class="mcp-panel__title">{{ t('settings.tabs.mcp') }}</h3>
        <p class="mcp-panel__description">{{ t('settings.mcp.description') }}</p>
        <p v-if="hostsStore().hosts.length > 0" class="mcp-panel__description">
          {{ t('settings.plugins.localOnlyHint') }}
        </p>
      </div>
      <Button size="sm" variant="secondary" :disabled="deleting" @click="openAdd">
        <Icon name="plus" size="md" />
        {{ t('settings.mcp.add') }}
      </Button>
    </div>

    <div v-if="authorizationError" class="mcp-panel__notice" role="alert">
      <span>{{ t('settings.mcp.authorizationStatusFailed') }}: {{ authorizationError }}</span>
      <Button size="xs" variant="ghost" @click="refreshAuthorization">
        {{ t('settings.plugins.retry') }}
      </Button>
    </div>

    <div v-if="loading && !loaded" class="settings-loading">
      <Spinner size="sm" />
      <span>{{ t('common.loading') }}</span>
    </div>
    <div v-else-if="loadError" class="mcp-panel__load-error" role="alert">
      <span>{{ t('settings.mcp.loadFailed') }}: {{ loadError }}</span>
      <Button size="sm" variant="secondary" @click="loadServers">
        {{ t('settings.plugins.retry') }}
      </Button>
    </div>
    <div v-else-if="loading" class="settings-loading">
      <Spinner size="sm" />
      <span>{{ t('common.loading') }}</span>
    </div>

    <template v-else>
      <section v-for="group in sourceGroups" :key="group.source" class="mcp-group">
        <h4 class="sec-title">{{ t(`settings.mcp.sources.${group.source}`) }}</h4>
        <div class="settings-group settings-group-divided">
          <article
            v-for="server in group.servers"
            :key="server.name"
            class="mcp-server"
            :aria-label="server.name"
          >
            <div class="mcp-server__content">
              <div class="mcp-server__main">
                <div class="mcp-server__title">
                  <span class="mcp-server__name">{{ server.name }}</span>
                  <Badge size="sm" :variant="(server.config.enabled ?? true) ? 'success' : 'neutral'">
                    {{ t((server.config.enabled ?? true) ? 'settings.mcp.enabled' : 'settings.mcp.disabled') }}
                  </Badge>
                  <span class="mcp-server__transport">{{ server.config.transport }}</span>
                </div>
                <span class="mcp-server__origin">{{ server.origin }}</span>
                <span class="mcp-server__endpoint">{{ endpoint(server) }}</span>
                <span v-if="!isEditable(server)" class="mcp-panel__hint">
                  {{ t(`settings.mcp.readonly.${group.source}`) }}
                </span>
              </div>
              <div class="mcp-server__actions">
                <Switch
                  v-if="isEditable(server)"
                  :model-value="server.config.enabled ?? true"
                  :label="t('settings.mcp.enableServer', { name: server.name })"
                  :disabled="controlsDisabled(server)"
                  @update:model-value="toggleServer(server, $event)"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  :disabled="controlsDisabled(server)"
                  :loading="operations[server.name] === 'test'"
                  @click="testServer(server)"
                >
                  {{ t('settings.mcp.test') }}
                </Button>
                <template v-if="isEditable(server)">
                  <Button size="xs" variant="ghost" :disabled="controlsDisabled(server)" @click="openEdit(server)">
                    {{ t('settings.mcp.edit') }}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    :disabled="controlsDisabled(server)"
                    @click="deleteTarget = server"
                  >
                    {{ t('settings.mcp.delete') }}
                  </Button>
                </template>
              </div>
            </div>

            <div v-if="hasOAuth(server)" class="mcp-server__authorization">
              <Badge v-if="authState(server).status === 'oauth-authorized'" size="sm" variant="success">
                {{ t('settings.plugins.authorized') }}
              </Badge>
              <span v-if="authState(server).phase === 'starting' || authState(server).phase === 'waiting'" class="mcp-panel__hint">
                <Spinner size="sm" />
                {{ t('settings.plugins.authorizing') }}
              </span>
              <span v-if="authState(server).phase === 'resetting'" class="mcp-panel__hint">
                <Spinner size="sm" />
                {{ t('settings.plugins.resettingAuthorization') }}
              </span>
              <Link
                v-if="authState(server).openBlocked && authState(server).authorizationUrl"
                :href="authState(server).authorizationUrl"
                external
                variant="muted"
              >
                {{ t('settings.plugins.openAuthorizationLink') }}
                <Icon name="external-link" size="sm" />
              </Link>
              <Button
                v-if="authState(server).status === 'oauth-authorized'"
                size="xs"
                variant="secondary"
                :disabled="controlsDisabled(server)"
                @click="requestReset(server)"
              >
                {{ t('settings.plugins.cancelAuthorization') }}
              </Button>
              <Button
                v-else-if="authState(server).phase === 'waiting'"
                size="xs"
                variant="secondary"
                :disabled="operations[server.name] !== undefined || deleting"
                @click="cancelAuthorization(server)"
              >
                {{ t('common.cancel') }}
              </Button>
              <Button
                v-else
                size="xs"
                variant="secondary"
                :disabled="controlsDisabled(server)"
                :loading="operations[server.name] === 'authorize'"
                @click="authorizeServer(server)"
              >
                {{ t(authState(server).error ? 'settings.plugins.retryAuthorization' : 'settings.plugins.authorize') }}
              </Button>
              <Tooltip v-if="authState(server).error" :text="authState(server).error">
                <span class="mcp-server__error" role="alert">
                  {{ t('settings.plugins.authorizationFailed') }}
                </span>
              </Tooltip>
            </div>

            <p
              v-if="operationErrors[server.name] && deleteTarget?.name !== server.name"
              class="mcp-server__error"
              role="alert"
            >
              {{ operationErrors[server.name] }}
            </p>
            <div v-if="testResults[server.name]" class="mcp-server__test">
              <span
                :class="testResults[server.name]!.success ? 'mcp-server__test-success' : 'mcp-server__error'"
                :role="testResults[server.name]!.success ? 'status' : 'alert'"
              >
                {{ t(testResults[server.name]!.success
                  ? 'settings.mcp.testSucceeded'
                  : testResults[server.name]!.requestFailed
                    ? 'settings.mcp.testRequestFailed'
                    : 'settings.mcp.testFailed') }}
              </span>
              <details v-if="testResults[server.name]!.output">
                <summary>{{ t('settings.mcp.testOutput') }}</summary>
                <pre class="mcp-server__output">{{ testResults[server.name]!.output }}</pre>
              </details>
            </div>
          </article>
        </div>
      </section>
      <EmptyState
        v-if="servers.length === 0"
        :title="t('settings.mcp.emptyTitle')"
        :hint="t('settings.mcp.emptyDescription')"
      >
        <Button size="sm" variant="secondary" :disabled="deleting" @click="openAdd">
          <Icon name="plus" size="md" />
          {{ t('settings.mcp.add') }}
        </Button>
      </EmptyState>
    </template>

    <Dialog
      v-if="formOpen"
      :open="true"
      :title="t(editingName === undefined ? 'settings.mcp.addTitle' : 'settings.mcp.editTitle')"
      size="lg"
      initial-focus="#mcp-server-name"
      :close-on-overlay="!formBusy"
      :close-on-esc="!formBusy"
      :hide-close="formBusy"
      @close="closeForm"
    >
      <form id="mcp-server-form" class="mcp-form" @submit.prevent="saveForm">
        <div class="mcp-form__field">
          <label for="mcp-server-name">{{ t('settings.mcp.name') }}</label>
          <Input
            id="mcp-server-name"
            v-model="form.name"
            :readonly="editingName !== undefined"
            :disabled="formBusy"
            :placeholder="t('settings.mcp.namePlaceholder')"
            :error="formErrors.name !== undefined"
            :aria-describedby="formErrors.name ? 'mcp-server-name-error' : undefined"
          />
          <p v-if="formErrors.name" id="mcp-server-name-error" class="mcp-server__error">{{ formErrors.name }}</p>
        </div>
        <div class="mcp-form__field">
          <label for="mcp-server-transport">{{ t('settings.mcp.transport') }}</label>
          <Select
            id="mcp-server-transport"
            :model-value="form.transport"
            :options="transportOptions"
            :disabled="formBusy"
            @update:model-value="changeTransport"
          />
        </div>

        <template v-if="form.transport === 'stdio'">
          <div class="mcp-form__field">
            <label for="mcp-server-command">{{ t('settings.mcp.command') }}</label>
            <Input
              id="mcp-server-command"
              v-model="form.command"
              :disabled="formBusy"
              :placeholder="t('settings.mcp.commandPlaceholder')"
              :error="formErrors.command !== undefined"
            />
            <p v-if="formErrors.command" class="mcp-server__error" role="alert">{{ formErrors.command }}</p>
          </div>
          <div class="mcp-form__field">
            <label for="mcp-server-args">{{ t('settings.mcp.args') }}</label>
            <Textarea
              id="mcp-server-args"
              v-model="form.args"
              :rows="3"
              :disabled="formBusy"
              :placeholder="t('settings.mcp.argsPlaceholder')"
            />
            <p class="mcp-panel__hint">{{ t('settings.mcp.argsHint') }}</p>
          </div>
          <div class="mcp-form__field">
            <label for="mcp-server-cwd">{{ t('settings.mcp.cwd') }}</label>
            <Input id="mcp-server-cwd" v-model="form.cwd" :disabled="formBusy" />
          </div>
          <div class="mcp-form__field">
            <label for="mcp-server-env">{{ t('settings.mcp.env') }}</label>
            <Textarea
              id="mcp-server-env"
              v-model="form.env"
              :rows="3"
              :disabled="formBusy"
              :placeholder="t('settings.mcp.envPlaceholder')"
              :error="formErrors.env !== undefined"
            />
            <p class="mcp-panel__hint">{{ t('settings.mcp.keyValueHint') }}</p>
            <p v-if="formErrors.env" class="mcp-server__error" role="alert">{{ formErrors.env }}</p>
          </div>
        </template>

        <template v-else>
          <div class="mcp-form__field">
            <label for="mcp-server-url">{{ t('settings.mcp.url') }}</label>
            <Input
              id="mcp-server-url"
              v-model="form.url"
              :disabled="formBusy"
              :placeholder="t('settings.mcp.urlPlaceholder')"
              :error="formErrors.url !== undefined"
            />
            <p v-if="formErrors.url" class="mcp-server__error" role="alert">{{ formErrors.url }}</p>
          </div>
          <div class="mcp-form__field">
            <label for="mcp-server-headers">{{ t('settings.mcp.headers') }}</label>
            <Textarea
              id="mcp-server-headers"
              v-model="form.headers"
              :rows="3"
              :disabled="formBusy"
              :placeholder="t('settings.mcp.headersPlaceholder')"
              :error="formErrors.headers !== undefined"
            />
            <p class="mcp-panel__hint">{{ t('settings.mcp.keyValueHint') }}</p>
            <p v-if="formErrors.headers" class="mcp-server__error" role="alert">{{ formErrors.headers }}</p>
          </div>
          <div class="mcp-form__switch">
            <label for="mcp-server-oauth">{{ t('settings.mcp.oauth') }}</label>
            <Switch
              id="mcp-server-oauth"
              v-model="form.oauth"
              :label="t('settings.mcp.oauth')"
              :disabled="formBusy"
            />
          </div>
          <div class="mcp-form__field">
            <label for="mcp-server-bearer">{{ t('settings.mcp.bearerTokenEnvVar') }}</label>
            <Input
              id="mcp-server-bearer"
              v-model="form.bearerTokenEnvVar"
              :disabled="formBusy"
              :placeholder="'YOUR_API_KEY'"
            />
            <p class="mcp-panel__hint">{{ t('settings.mcp.bearerTokenHint') }}</p>
          </div>
        </template>

        <p class="mcp-panel__hint">{{ t('settings.mcp.secretHint') }}</p>

        <details class="mcp-form__advanced">
          <summary>{{ t('settings.mcp.advanced') }}</summary>
          <div class="mcp-form__advanced-content">
            <template v-if="form.transport === 'stdio'">
              <div class="mcp-form__field">
                <label for="mcp-server-executor">{{ t('settings.mcp.executor') }}</label>
                <Select
                  id="mcp-server-executor"
                  :model-value="form.executor"
                  :options="executorOptions"
                  :disabled="formBusy"
                  @update:model-value="changeExecutor"
                />
              </div>
              <div class="mcp-form__field">
                <label for="mcp-server-environment">{{ t('settings.mcp.environmentId') }}</label>
                <Input id="mcp-server-environment" v-model="form.environmentId" :disabled="formBusy" />
              </div>
            </template>
            <div class="mcp-form__field">
              <label for="mcp-server-startup-timeout">{{ t('settings.mcp.startupTimeoutMs') }}</label>
              <Input
                id="mcp-server-startup-timeout"
                v-model="form.startupTimeoutMs"
                inputmode="numeric"
                :disabled="formBusy"
                :error="formErrors.startupTimeoutMs !== undefined"
              />
              <p class="mcp-panel__hint">{{ t('settings.mcp.timeoutHint') }}</p>
              <p v-if="formErrors.startupTimeoutMs" class="mcp-server__error" role="alert">
                {{ formErrors.startupTimeoutMs }}
              </p>
            </div>
            <div class="mcp-form__field">
              <label for="mcp-server-tool-timeout">{{ t('settings.mcp.toolTimeoutMs') }}</label>
              <Input
                id="mcp-server-tool-timeout"
                v-model="form.toolTimeoutMs"
                inputmode="numeric"
                :disabled="formBusy"
                :error="formErrors.toolTimeoutMs !== undefined"
              />
              <p class="mcp-panel__hint">{{ t('settings.mcp.timeoutHint') }}</p>
              <p v-if="formErrors.toolTimeoutMs" class="mcp-server__error" role="alert">
                {{ formErrors.toolTimeoutMs }}
              </p>
            </div>
            <div class="mcp-form__field">
              <label for="mcp-server-enabled-tools">{{ t('settings.mcp.enabledTools') }}</label>
              <Textarea
                id="mcp-server-enabled-tools"
                v-model="form.enabledTools"
                :rows="2"
                :disabled="formBusy"
              />
              <p class="mcp-panel__hint">{{ t('settings.mcp.toolsHint') }}</p>
            </div>
            <div class="mcp-form__field">
              <label for="mcp-server-disabled-tools">{{ t('settings.mcp.disabledTools') }}</label>
              <Textarea
                id="mcp-server-disabled-tools"
                v-model="form.disabledTools"
                :rows="2"
                :disabled="formBusy"
              />
              <p class="mcp-panel__hint">{{ t('settings.mcp.toolsHint') }}</p>
            </div>
          </div>
        </details>

        <div class="mcp-form__switch">
          <label for="mcp-server-enabled">{{ t('settings.mcp.enabled') }}</label>
          <Switch
            id="mcp-server-enabled"
            v-model="form.enabled"
            :label="t('settings.mcp.enabled')"
            :disabled="formBusy"
          />
        </div>
        <div class="mcp-form__switch">
          <label for="mcp-server-deferred">{{ t('settings.mcp.deferred') }}</label>
          <Switch
            id="mcp-server-deferred"
            v-model="form.deferred"
            :label="t('settings.mcp.deferred')"
            :disabled="formBusy"
          />
        </div>
        <p v-if="formSubmitError" class="mcp-server__error" role="alert">{{ formSubmitError }}</p>
        <div v-if="formTestResult" class="mcp-server__test">
          <span
            :class="formTestResult.success ? 'mcp-server__test-success' : 'mcp-server__error'"
            :role="formTestResult.success ? 'status' : 'alert'"
          >
            {{ t(formTestResult.success
              ? 'settings.mcp.testSucceeded'
              : formTestResult.requestFailed ? 'settings.mcp.testRequestFailed' : 'settings.mcp.testFailed') }}
          </span>
          <details v-if="formTestResult.output">
            <summary>{{ t('settings.mcp.testOutput') }}</summary>
            <pre class="mcp-server__output">{{ formTestResult.output }}</pre>
          </details>
        </div>
      </form>
      <template #foot>
        <Button variant="secondary" :disabled="formBusy" @click="closeForm">
          {{ t('common.cancel') }}
        </Button>
        <Button
          variant="secondary"
          :disabled="formBusy"
          :loading="formAction === 'testing'"
          @click="testForm"
        >
          {{ t('settings.mcp.test') }}
        </Button>
        <Button
          variant="primary"
          type="submit"
          form="mcp-server-form"
          :disabled="formBusy"
          :loading="formAction === 'saving'"
        >
          {{ t('settings.mcp.save') }}
        </Button>
      </template>
    </Dialog>

    <ConfirmDialog
      :open="deleteTarget !== undefined"
      :title="t('settings.mcp.deleteTitle')"
      :message="deleteTarget
        ? [
          t('settings.mcp.deleteMessage', { name: deleteTarget.name }),
          operationErrors[deleteTarget.name],
        ].filter(Boolean).join('\n\n')
        : ''"
      :confirm-label="t('settings.mcp.delete')"
      :loading="deleteTarget !== undefined && operations[deleteTarget.name] === 'remove'"
      variant="danger"
      initial-focus="cancel"
      @cancel="deleteTarget = undefined"
      @confirm="confirmDelete"
    />

    <ConfirmDialog
      :open="resetTarget !== undefined"
      :title="t('settings.plugins.cancelAuthorization')"
      :message="resetTarget
        ? [
          t('settings.plugins.resetAuthorizationConfirmMessage', { name: resetTarget.name }),
          authState(resetTarget).error,
        ].filter(Boolean).join('\n\n')
        : ''"
      :confirm-label="t('settings.plugins.cancelAuthorization')"
      :loading="resetBusy"
      variant="danger"
      initial-focus="cancel"
      @cancel="resetTarget = undefined"
      @confirm="confirmReset"
    />
  </section>
</template>

<style scoped src="./settings-common.css"></style>

<style scoped>
.mcp-panel,
.mcp-panel__heading,
.mcp-group,
.mcp-server__main,
.mcp-form,
.mcp-form__field,
.mcp-form__advanced-content {
  display: flex;
  flex-direction: column;
}

.mcp-panel,
.mcp-group,
.mcp-form {
  gap: var(--space-4);
}

.mcp-panel__top,
.mcp-server__content,
.mcp-panel__notice,
.mcp-panel__load-error,
.mcp-form__switch,
.mcp-server__authorization {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.mcp-panel__top,
.mcp-server__content {
  align-items: flex-start;
}

.mcp-panel__heading,
.mcp-server__main,
.mcp-form__field,
.mcp-form__advanced-content {
  gap: var(--space-1);
}

.mcp-panel__heading {
  min-width: 0;
  gap: var(--space-2);
}

.mcp-panel__title,
.mcp-panel__description,
.mcp-panel__hint,
.mcp-server__error,
.mcp-form__label {
  margin: 0;
}

.mcp-panel__title {
  font-size: var(--text-base);
  font-weight: var(--weight-medium);
}

.mcp-panel__description,
.mcp-panel__hint,
.mcp-form__hint {
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.mcp-panel__notice,
.mcp-panel__load-error {
  padding: var(--space-3);
  border: var(--p-hairline) solid var(--color-line);
  border-radius: var(--radius-xl);
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.mcp-panel__notice > span,
.mcp-panel__load-error > span {
  overflow-wrap: anywhere;
}

.mcp-panel__load-error {
  color: var(--color-danger);
}

.mcp-server {
  min-width: 0;
  padding: var(--space-4);
}

.mcp-server__content {
  flex-wrap: wrap;
}

.mcp-server__main {
  flex: 1;
  min-width: 180px;
}

.mcp-server__title,
.mcp-server__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.mcp-server__name {
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  overflow-wrap: anywhere;
}

.mcp-server__origin,
.mcp-server__transport,
.mcp-server__endpoint {
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}

.mcp-server__endpoint {
  font-family: var(--font-mono);
}

.mcp-server__actions {
  flex: none;
}

.mcp-server__authorization {
  justify-content: flex-start;
  flex-wrap: wrap;
  margin-top: var(--space-3);
}

.mcp-server__authorization .mcp-panel__hint {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.mcp-server__error {
  color: var(--color-danger);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
}

.mcp-server > .mcp-server__error,
.mcp-server__test {
  margin: var(--space-3) 0 0;
}

.mcp-server__test {
  font-size: var(--text-xs);
}

.mcp-server__test-success {
  color: var(--color-success);
}

.mcp-server__test details,
.mcp-form__advanced {
  margin-top: var(--space-2);
}

.mcp-server__test summary,
.mcp-form__advanced summary {
  cursor: pointer;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}

.mcp-server__output {
  margin: var(--space-2) 0 0;
  padding: var(--space-3);
  overflow: auto;
  max-height: 240px;
  border-radius: var(--radius-md);
  background: var(--color-surface-sunken);
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  word-break: break-word;
}

.mcp-form__field label,
.mcp-form__switch label {
  color: var(--color-text);
  font-size: var(--text-xs);
}

.mcp-form__switch {
  min-height: 24px;
}

.mcp-form__advanced-content {
  padding-top: var(--space-4);
}
</style>
