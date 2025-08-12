/**
 * Test setup file to configure the testing environment
 */

import * as Module from 'module';
import vscode from './vscode-mock';

// Mock the vscode module before any tests run
const originalRequire = Module.prototype.require;

(Module.prototype as any).require = function (id: string) {
    if (id === 'vscode') {
        return vscode;
    }
    return originalRequire.apply(this, arguments as any);
};

// Setup global test environment
before(() => {
    console.log('[Vibecoder.Test] 🧪 Setting up test environment...');
});

after(() => {
    console.log('[Vibecoder.Test] ✅ Test environment cleaned up');
});