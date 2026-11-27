import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '../shared/desktop-api'

const api: DesktopApi = {
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (input) => ipcRenderer.invoke('projects:create', input),
    update: (id, input) => ipcRenderer.invoke('projects:update', id, input),
    remove: (id) => ipcRenderer.invoke('projects:delete', id),
    checkDirectory: (directory, excludeId) => ipcRenderer.invoke('projects:check-directory', directory, excludeId),
  },
  tasks: {
    addAttachment: (payload) => ipcRenderer.invoke('tasks:add-attachment', payload),
  },
  requirements: {
    list: (projectId) => ipcRenderer.invoke('requirements:list', projectId),
    create: (projectId, input) => ipcRenderer.invoke('requirements:create', projectId, input),
    update: (id, input) => ipcRenderer.invoke('requirements:update', id, input),
    remove: (id) => ipcRenderer.invoke('requirements:remove', id),
  },
  bugs: {
    list: (projectId) => ipcRenderer.invoke('bugs:list', projectId),
    create: (projectId, input) => ipcRenderer.invoke('bugs:create', projectId, input),
    update: (id, input) => ipcRenderer.invoke('bugs:update', id, input),
    remove: (id) => ipcRenderer.invoke('bugs:remove', id),
  },
  versions: { list: (projectId) => ipcRenderer.invoke('versions:list', projectId) },
  vault: {
    bind: (projectId, rootPath) => ipcRenderer.invoke('vault:bind', projectId, rootPath),
    unbind: (projectId) => ipcRenderer.invoke('vault:unbind', projectId),
    listKnown: (projectId) => ipcRenderer.invoke('vault:list-known', projectId),
    obsidianStatus: () => ipcRenderer.invoke('vault:obsidian-status'),
    inspect: (rootPath) => ipcRenderer.invoke('vault:inspect', rootPath),
    initConfig: (rootPath) => ipcRenderer.invoke('vault:init-config', rootPath),
    createInProject: (projectId) => ipcRenderer.invoke('vault:create-in-project', projectId),
    listDocs: (projectId) => ipcRenderer.invoke('vault:list-docs', projectId),
    listFolders: (projectId) => ipcRenderer.invoke('vault:list-folders', projectId),
    read: (projectId, relativePath) => ipcRenderer.invoke('vault:read', projectId, relativePath),
    createDoc: (projectId, relativePath, content) => ipcRenderer.invoke('vault:create-doc', projectId, relativePath, content),
    createFolder: (projectId, relativePath) => ipcRenderer.invoke('vault:create-folder', projectId, relativePath),
    trash: (projectId, relativePath) => ipcRenderer.invoke('vault:trash', projectId, relativePath),
    writeDoc: (projectId, relativePath, content) => ipcRenderer.invoke('vault:write-doc', projectId, relativePath, content),
    importAsset: (projectId, input) => ipcRenderer.invoke('vault:import-asset', projectId, input),
    reveal: (projectId, relativePath) => ipcRenderer.invoke('vault:reveal', projectId, relativePath),
    openInObsidian: (projectId, relativePath) => ipcRenderer.invoke('vault:open-obsidian', projectId, relativePath),
  },
  mcp: {
    preview: (change) => ipcRenderer.invoke('mcp:preview', change),
    approve: (changeId) => ipcRenderer.invoke('mcp:approve', changeId),
    status: () => ipcRenderer.invoke('mcp:status'),
    setConfig: (patch) => ipcRenderer.invoke('mcp:set-config', patch),
    copyClientConfig: () => ipcRenderer.invoke('mcp:copy-client-config'),
  },
  storageMode: () => ipcRenderer.invoke('app:storage'),
  localUser: () => ipcRenderer.invoke('app:local-user'),
  fs: {
    defaultDir: () => ipcRenderer.invoke('fs:default-dir'),
    ensureProjectFolder: (baseDir, projectName) => ipcRenderer.invoke('fs:ensure-folder', baseDir, projectName),
    saveProjectIcon: (directory, dataUrl) => ipcRenderer.invoke('fs:save-project-icon', directory, dataUrl),
    removeProjectIcon: (directory) => ipcRenderer.invoke('fs:remove-project-icon', directory),
    pathExists: (target) => ipcRenderer.invoke('fs:path-exists', target),
    openPath: (target) => ipcRenderer.invoke('fs:open-path', target),
    writeProjectManifest: (directory, manifest) => ipcRenderer.invoke('fs:write-project-manifest', directory, manifest),
    inspectProjectFolder: (directory) => ipcRenderer.invoke('fs:inspect-project-folder', directory),
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke('dialog:pick-directory'),
    pickImage: () => ipcRenderer.invoke('dialog:pick-image'),
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
    revealDataFile: () => ipcRenderer.invoke('app:reveal-data-file'),
    openUrl: (url) => ipcRenderer.invoke('app:open-url', url),
    resetData: () => ipcRenderer.invoke('app:reset-data'),
    setAppearance: (mode) => ipcRenderer.invoke('app:set-appearance', mode),
  },
}

contextBridge.exposeInMainWorld('desktopApi', api)
