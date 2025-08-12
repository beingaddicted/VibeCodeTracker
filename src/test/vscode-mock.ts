/**
 * Mock for VS Code API to enable unit testing outside of VS Code environment
 */

// Mock vscode module
export const workspace = {
    workspaceFolders: undefined as any,
    getConfiguration: () => ({
        get: (_key: string) => false
    }),
    onDidCloseTextDocument: () => ({
        dispose: () => {}
    }),
    textDocuments: []
};

export const window = {
    showQuickPick: async () => undefined,
    showSaveDialog: async () => undefined,
    showOpenDialog: async () => undefined,
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    showErrorMessage: async () => undefined
};

export const env = {
    clipboard: {
        readText: async () => ''
    }
};

export const Uri = {
    file: (path: string) => ({ fsPath: path }),
    parse: (uri: string) => ({ fsPath: uri.replace('file:///', '') })
};

export const Position = class {
    constructor(public line: number, public character: number) {}
};

export const Range = class {
    constructor(public start: any, public end: any) {}
};

export const Selection = class extends Range {
    constructor(start: any, end: any) {
        super(start, end);
    }
};

export const TextDocumentChangeReason = {
    Undo: 1,
    Redo: 2
};

export const TextEdit = {
    replace: (range: any, text: string) => ({ range, text })
};

export const WorkspaceEdit = class {
    set(_uri: any, _edits: any[]) {}
};

export const commands = {
    registerCommand: () => ({ dispose: () => {} }),
    executeCommand: async () => undefined
};

export const StatusBarAlignment = {
    Left: 1,
    Right: 2
};

export const languages = {
    registerDocumentFormattingEditProvider: () => ({ dispose: () => {} })
};

// For compatibility with module imports
const vscode = {
    workspace,
    window,
    env,
    Uri,
    Position,
    Range,
    Selection,
    TextDocumentChangeReason,
    TextEdit,
    WorkspaceEdit,
    commands,
    StatusBarAlignment,
    languages
};

export default vscode;