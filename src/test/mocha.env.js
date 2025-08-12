/**
 * Set up test environment before running tests
 */

const Module = require('module');

// Mock vscode module
const vscode = {
    workspace: {
        workspaceFolders: undefined,
        getConfiguration: () => ({
            get: () => false
        }),
        onDidCloseTextDocument: () => ({
            dispose: () => {}
        }),
        textDocuments: []
    },
    window: {
        showQuickPick: async () => undefined,
        showSaveDialog: async () => undefined,
        showOpenDialog: async () => undefined,
        showInformationMessage: async () => undefined,
        showWarningMessage: async () => undefined,
        showErrorMessage: async () => undefined
    },
    env: {
        clipboard: {
            readText: async () => ''
        }
    },
    Uri: {
        file: (path) => ({ fsPath: path }),
        parse: (uri) => ({ fsPath: uri.replace('file:///', '') })
    },
    Position: class {
        constructor(line, character) {
            this.line = line;
            this.character = character;
        }
    },
    Range: class {
        constructor(start, end) {
            this.start = start;
            this.end = end;
        }
    }
};

// Mock require for vscode module
const originalRequire = Module.prototype.require;
Module.prototype.require = function(id) {
    if (id === 'vscode') {
        return vscode;
    }
    return originalRequire.apply(this, arguments);
};

console.log('[Vibecoder.Test] 🧪 VS Code mock initialized');