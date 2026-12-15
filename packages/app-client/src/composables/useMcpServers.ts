import { computed, reactive, ref } from 'vue';
import type {
  AppMcpGlobalServerConfig,
  AppMcpManagedServer,
} from '@moonshot-ai/app-core/api';
import { getClientApi } from '../client/api';

export type McpServerOperation = 'toggle' | 'test' | 'authorize' | 'cancel' | 'remove';

export interface McpServerTestOutcome {
  success: boolean;
  output: string;
  requestFailed: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useMcpServers() {
  const servers = ref<AppMcpManagedServer[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  const loadError = ref<string>();
  const operations = reactive<Record<string, McpServerOperation | undefined>>({});
  const operationErrors = reactive<Record<string, string | undefined>>({});
  const testResults = reactive<Record<string, McpServerTestOutcome | undefined>>({});
  let loadGeneration = 0;

  function applyServers(result: AppMcpManagedServer[]): void {
    servers.value = result;
    loaded.value = true;
    loadError.value = undefined;
  }

  async function loadServers(): Promise<void> {
    const generation = ++loadGeneration;
    loading.value = true;
    loadError.value = undefined;
    try {
      const result = await getClientApi().listMcpServers();
      if (generation !== loadGeneration) return;
      applyServers(result);
    } catch (error) {
      if (generation === loadGeneration) loadError.value = errorMessage(error);
    } finally {
      if (generation === loadGeneration) loading.value = false;
    }
  }

  function isEditable(server: AppMcpManagedServer): boolean {
    return server.source === 'global' && server.mutable;
  }

  function isOperating(name: string): boolean {
    return operations[name] !== undefined;
  }

  async function runOperation(
    name: string,
    operation: McpServerOperation,
    action: () => Promise<void>,
  ): Promise<boolean> {
    if (operations[name] !== undefined) return false;
    operations[name] = operation;
    operationErrors[name] = undefined;
    try {
      await action();
      return true;
    } catch (error) {
      operationErrors[name] = errorMessage(error);
      return false;
    } finally {
      delete operations[name];
    }
  }

  async function toggleServer(server: AppMcpManagedServer, enabled: boolean): Promise<void> {
    if (!isEditable(server)) return;
    await runOperation(server.name, 'toggle', async () => {
      await getClientApi().updateMcpServer(server.name, { ...server.config, enabled });
      applyServers(await getClientApi().listMcpServers());
    });
  }

  async function testServer(server: AppMcpManagedServer): Promise<void> {
    if (operations[server.name] !== undefined) return;
    delete testResults[server.name];
    await runOperation(server.name, 'test', async () => {
      try {
        const result = await getClientApi().testMcpServer({ name: server.name });
        testResults[server.name] = { ...result, requestFailed: false };
      } catch (error) {
        testResults[server.name] = {
          success: false,
          output: errorMessage(error),
          requestFailed: true,
        };
      }
    });
  }

  async function saveServer(server: AppMcpGlobalServerConfig, editingName?: string): Promise<void> {
    const result = editingName === undefined
      ? await getClientApi().addMcpServer(server)
      : await getClientApi().updateMcpServer(editingName, server);
    applyServers(result);
  }

  async function testDraftServer(server: AppMcpGlobalServerConfig): Promise<McpServerTestOutcome> {
    try {
      const result = await getClientApi().testMcpServer({
        server,
        cwd: server.transport === 'stdio' ? server.cwd : undefined,
      });
      return { ...result, requestFailed: false };
    } catch (error) {
      return { success: false, output: errorMessage(error), requestFailed: true };
    }
  }

  async function removeServer(server: AppMcpManagedServer): Promise<boolean> {
    if (!isEditable(server)) return false;
    return runOperation(server.name, 'remove', async () => {
      applyServers(await getClientApi().removeMcpServer(server.name));
      delete testResults[server.name];
      delete operationErrors[server.name];
    });
  }

  return {
    servers,
    loading,
    loaded,
    loadError,
    operations,
    operationErrors,
    testResults,
    deleting: computed(() => Object.values(operations).some((operation) => operation === 'remove')),
    loadServers,
    isEditable,
    isOperating,
    runOperation,
    toggleServer,
    testServer,
    saveServer,
    testDraftServer,
    removeServer,
  };
}
