import {
  DEFAULT_SETTINGS,
  isValidExtensionMessage,
  type ExtensionMessageResponse,
} from '@subtitleme/shared-types';
import { SETTINGS_STORAGE_KEY } from '@subtitleme/subtitle-storage';

interface OttPlatformScriptSpec {
  readonly originPattern: string;
  readonly mainScriptId: string;
  readonly mainScriptFile: string;
  readonly isolatedScriptId: string;
}

const OTT_PLATFORM_SPECS: readonly OttPlatformScriptSpec[] = [
  {
    originPattern: '*://*.netflix.com/*',
    mainScriptId: 'subtitleme-netflix-main',
    mainScriptFile: 'content/netflix-main.js',
    isolatedScriptId: 'subtitleme-netflix-isolated',
  },
  {
    originPattern: '*://*.primevideo.com/*',
    mainScriptId: 'subtitleme-prime-main',
    mainScriptFile: 'content/prime-video-main.js',
    isolatedScriptId: 'subtitleme-prime-isolated',
  },
  {
    originPattern: '*://*.max.com/*',
    mainScriptId: 'subtitleme-max-main',
    mainScriptFile: 'content/max-main.js',
    isolatedScriptId: 'subtitleme-max-isolated',
  },
  {
    originPattern: '*://*.hbomax.com/*',
    mainScriptId: 'subtitleme-hbomax-main',
    mainScriptFile: 'content/max-main.js',
    isolatedScriptId: 'subtitleme-hbomax-isolated',
  },
];

async function syncPlatformDynamicScripts(spec: OttPlatformScriptSpec): Promise<void> {
  if (!chrome.permissions?.contains || !chrome.scripting?.registerContentScripts) {
    return;
  }

  let hasPermission: boolean;
  try {
    hasPermission = await chrome.permissions.contains({
      origins: [spec.originPattern],
    });
  } catch {
    hasPermission = false;
  }

  try {
    const ids = [spec.mainScriptId, spec.isolatedScriptId];
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids });
    const registeredIds = new Set(registered.map((s) => s.id));

    if (!hasPermission) {
      const toRemove = ids.filter((id) => registeredIds.has(id));
      if (toRemove.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: toRemove });
      }
      return;
    }

    const scriptsToAdd: chrome.scripting.RegisteredContentScript[] = [];
    if (!registeredIds.has(spec.mainScriptId)) {
      scriptsToAdd.push({
        id: spec.mainScriptId,
        matches: [spec.originPattern],
        js: [spec.mainScriptFile],
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: true,
      });
    }
    if (!registeredIds.has(spec.isolatedScriptId)) {
      scriptsToAdd.push({
        id: spec.isolatedScriptId,
        matches: [spec.originPattern],
        js: ['content/index.js'],
        runAt: 'document_idle',
        world: 'ISOLATED',
        persistAcrossSessions: true,
      });
    }

    if (scriptsToAdd.length > 0) {
      await chrome.scripting.registerContentScripts(scriptsToAdd);
    }
  } catch {
    // Keep background resilient if scripting registration fails
  }
}

async function syncAllOttDynamicScripts(): Promise<void> {
  await Promise.all(OTT_PLATFORM_SPECS.map((spec) => syncPlatformDynamicScripts(spec)));
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  if (!existing[SETTINGS_STORAGE_KEY]) {
    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: DEFAULT_SETTINGS });
  }
  await syncAllOttDynamicScripts();
});

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void syncAllOttDynamicScripts();
  });
}

if (chrome.permissions?.onAdded) {
  chrome.permissions.onAdded.addListener(() => {
    void syncAllOttDynamicScripts();
  });
}

if (chrome.permissions?.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => {
    void syncAllOttDynamicScripts();
  });
}

chrome.runtime.onMessage.addListener(
  (
    rawMessage: unknown,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExtensionMessageResponse) => void,
  ) => {
    if (!isValidExtensionMessage(rawMessage)) {
      sendResponse({
        ok: false,
        error: 'Invalid message payload.',
        errorCode: 'INVALID_MESSAGE',
      });
      return false;
    }

    if (rawMessage.type === 'PING') {
      sendResponse({
        ok: true,
        ...(rawMessage.requestId !== undefined ? { requestId: rawMessage.requestId } : {}),
        type: 'PONG',
      });
      return false;
    }

    sendResponse({
      ok: false,
      ...(rawMessage.requestId !== undefined ? { requestId: rawMessage.requestId } : {}),
      error: `Unhandled background message type: ${rawMessage.type}`,
      errorCode: 'INVALID_MESSAGE',
    });
    return false;
  },
);
