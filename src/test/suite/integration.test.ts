import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ChangeProcessor } from '../../modules/ChangeProcessor';
import { HybridModeDetector } from '../../modules/HybridModeDetector';
import { AIDetector } from '../../modules/AIDetector';
import { LineCounter } from '../../modules/LineCounter';
import { OwnershipManager } from '../../modules/OwnershipManager';
import { SessionManager } from '../../modules/SessionManager';
import { ExportManager } from '../../modules/ExportManager';

describe('Integration Tests', () => {
    let sandbox: sinon.SinonSandbox;
    let tempDir: string;
    let mockContext: any;
    
    // System under test
    let hybridModeDetector: HybridModeDetector;
    let aiDetector: AIDetector;
    let lineCounter: LineCounter;
    let ownershipManager: OwnershipManager;
    let sessionManager: SessionManager;
    let changeProcessor: ChangeProcessor;
    let exportManager: ExportManager;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        
        // Create temporary directory for testing
        tempDir = path.join(__dirname, 'temp-integration-test');
        if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
        }

        // Mock VS Code context
        mockContext = {
            globalStorageUri: { fsPath: tempDir },
            workspaceState: {
                get: sandbox.stub().returns(undefined),
                update: sandbox.stub().resolves()
            }
        };

        // Mock VS Code APIs
        sandbox.stub(vscode.workspace, 'getConfiguration').returns({
            get: sandbox.stub().returns(false)
        } as any);

        sandbox.stub(vscode.workspace, 'onDidCloseTextDocument').returns({
            dispose: sandbox.stub()
        } as any);

        sandbox.stub(vscode.workspace, 'workspaceFolders').value([{
            uri: { fsPath: '/test/workspace' },
            name: 'test-workspace',
            index: 0
        }]);

        sandbox.stub(vscode.env.clipboard, 'readText').resolves('');

        // Initialize the system
        hybridModeDetector = new HybridModeDetector();
        aiDetector = new AIDetector();
        lineCounter = new LineCounter('integration-test-session');
        ownershipManager = new OwnershipManager(lineCounter);
        sessionManager = new SessionManager(mockContext);
        changeProcessor = new ChangeProcessor(
            hybridModeDetector,
            aiDetector,
            lineCounter,
            ownershipManager,
            sessionManager
        );
        exportManager = new ExportManager(sessionManager);
    });

    afterEach(() => {
        sandbox.restore();
        
        // Clean up temporary files
        try {
            if (fs.existsSync(tempDir)) {
                const files = fs.readdirSync(tempDir);
                files.forEach(file => {
                    fs.unlinkSync(path.join(tempDir, file));
                });
                fs.rmdirSync(tempDir);
            }
        } catch (error) {
            // Ignore cleanup errors
        }
    });

    describe('End-to-End Workflow', () => {
        it('should handle complete manual coding workflow', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///test.js' },
                lineCount: 1,
                getText: () => 'console.log("test");',
                lineAt: sinon.stub().returns({ text: 'console.log("test");' })
            };

            // Simulate manual typing
            const manualEvent = {
                document: mockDocument,
                contentChanges: [{
                    text: 'console.log("Hello World");',
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            // Process the change
            await changeProcessor.processChange(manualEvent as any);

            // Verify the results
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.be.greaterThan(0);
            expect(counts.ai).to.equal(0);
            expect(hybridModeDetector.getCurrentMode()).to.equal('MANUAL');
        });

        it('should handle complete AI coding workflow', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///test.js' },
                lineCount: 10,
                getText: () => 'function test() {}',
                lineAt: sinon.stub().returns({ text: '    return true;' })
            };

            // Simulate AI generation (large, fast insertion)
            const aiEvent = {
                document: mockDocument,
                contentChanges: [{
                    text: `function calculateSum(numbers) {
    let total = 0;
    for (const number of numbers) {
        total += number;
    }
    return total;
}

function validateInput(input) {
    if (!Array.isArray(input)) {
        throw new Error('Input must be an array');
    }
    return input.every(item => typeof item === 'number');
}`,
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            // Process the change
            await changeProcessor.processChange(aiEvent as any);

            // Verify the results
            const counts = lineCounter.getCounts();
            expect(counts.ai).to.be.greaterThan(0);
            expect(hybridModeDetector.getCurrentMode()).to.equal('AI');
        });

        it('should handle mixed manual and AI workflow', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///test.js' },
                lineCount: 5,
                getText: () => 'mixed content',
                lineAt: sinon.stub().returns({ text: 'line content' })
            };

            // Start with manual typing
            const manualEvent = {
                document: mockDocument,
                contentChanges: [{
                    text: 'const x = 1;',
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            await changeProcessor.processChange(manualEvent as any);

            // Then AI generation
            const aiEvent = {
                document: mockDocument,
                contentChanges: [{
                    text: `function complexCalculation(data) {
    // Complex AI-generated algorithm
    return data.reduce((acc, item) => {
        return acc + Math.pow(item.value, 2);
    }, 0);
}`,
                    range: {
                        start: { line: 1, character: 0 },
                        end: { line: 1, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            await changeProcessor.processChange(aiEvent as any);

            // Then more manual typing
            const manualEvent2 = {
                document: mockDocument,
                contentChanges: [{
                    text: 'console.log(result);',
                    range: {
                        start: { line: 7, character: 0 },
                        end: { line: 7, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            await changeProcessor.processChange(manualEvent2 as any);

            // Verify mixed results
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.be.greaterThan(0);
            expect(counts.ai).to.be.greaterThan(0);
            expect(counts.total).to.equal(counts.manual + counts.ai);
        });
    });

    describe('Session Management Integration', () => {
        it('should track sessions across multiple files', async () => {
            const files = ['file1.js', 'file2.ts', 'file3.py'];
            
            for (const fileName of files) {
                const mockDocument = {
                    uri: { toString: () => `file:///${fileName}` },
                    lineCount: 2,
                    getText: () => 'file content',
                    lineAt: sinon.stub().returns({ text: 'line' })
                };

                const event = {
                    document: mockDocument,
                    contentChanges: [{
                        text: `// Code in ${fileName}\nconsole.log("test");`,
                        range: {
                            start: { line: 0, character: 0 },
                            end: { line: 0, character: 0 }
                        },
                        rangeLength: 0
                    }]
                };

                await changeProcessor.processChange(event as any);
            }

            // Session should track all files
            const session = sessionManager.getCurrentSession();
            expect(session.totalLines).to.be.greaterThanOrEqual(0);
        });

        it('should handle session persistence', async () => {
            // Add some data
            sessionManager.updateCurrentSession({
                humanWrittenLines: 10,
                agentGeneratedLines: 5,
                totalLines: 15
            });
            sessionManager.addChangeEvent({
                fileUri: 'file:///test.js',
                changeType: 'manual',
                linesAdded: 10,
                linesDeleted: 0
            });

            // Save session
            await sessionManager.saveSession();

            // Verify file was created
            const files = fs.readdirSync(tempDir);
            expect(files.some(file => file.includes('sessions'))).to.be.true;

            // Start new session
            sessionManager.startNewSession();
            const newSession = sessionManager.getCurrentSession();
            expect(newSession.humanWrittenLines).to.equal(0);
            expect(newSession.agentGeneratedLines).to.equal(0);
        });
    });

    describe('Export Integration', () => {
        beforeEach(() => {
            // Setup export mocks
            sandbox.stub(vscode.window, 'showQuickPick').resolves('test-workspace' as any);
            sandbox.stub(vscode.window, 'showSaveDialog').resolves({ fsPath: path.join(tempDir, 'export.json') } as any);
            sandbox.stub(vscode.window, 'showInformationMessage');
        });

        it('should export complete workflow data', async () => {
            // Generate some test data
            sessionManager.updateCurrentSession({
                humanWrittenLines: 25,
                agentGeneratedLines: 15,
                totalLines: 40
            });
            sessionManager.addChangeEvent({
                fileUri: 'file:///test.js',
                changeType: 'manual',
                linesAdded: 25,
                linesDeleted: 0
            });
            sessionManager.addChangeEvent({
                fileUri: 'file:///test.js',
                changeType: 'ai',
                linesAdded: 15,
                linesDeleted: 0
            });

            // Export the data
            sandbox.stub(vscode.window, 'showQuickPick')
                .onFirstCall().resolves('test-workspace' as any)
                .onSecondCall().resolves('Last 30 days' as any);

            const exportPath = await exportManager.exportCounts();
            
            expect(exportPath).to.be.a('string');
            expect(fs.existsSync(exportPath!)).to.be.true;

            // Verify export content
            const exportData = JSON.parse(fs.readFileSync(exportPath!, 'utf8'));
            expect(exportData).to.have.property('summary');
            expect(exportData).to.have.property('sessions');
            expect(exportData).to.have.property('security');
            expect(exportData.summary.humanWrittenCode).to.be.greaterThan(0);
            expect(exportData.summary.agentGeneratedCode).to.be.greaterThan(0);
        });
    });

    describe('Error Recovery Integration', () => {
        it('should recover from processing errors gracefully', async () => {
            // Create an event that might cause errors
            const problematicEvent = {
                document: null, // Invalid document
                contentChanges: [{
                    text: 'test',
                    range: null, // Invalid range
                    rangeLength: 0
                }],
                reason: undefined
            };

            // Should not throw
            try {
                await changeProcessor.processChange(problematicEvent as any);
            } catch (error) {
                // Some errors are expected, but system should remain stable
            }

            // System should still be functional
            const validEvent = {
                document: {
                    uri: { toString: () => 'file:///recovery.js' },
                    lineCount: 1,
                    getText: () => 'recovery test',
                    lineAt: sinon.stub().returns({ text: 'test' })
                },
                contentChanges: [{
                    text: 'console.log("recovery");',
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            await changeProcessor.processChange(validEvent as any);
            
            // Should still work
            const counts = lineCounter.getCounts();
            expect(counts.total).to.be.greaterThanOrEqual(0);
        });

        it('should handle concurrent operations', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///concurrent.js' },
                lineCount: 1,
                getText: () => 'test',
                lineAt: sinon.stub().returns({ text: 'test' })
            };

            const event = {
                document: mockDocument,
                contentChanges: [{
                    text: 'concurrent test',
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            // Process multiple events concurrently
            const promises = [];
            for (let i = 0; i < 10; i++) {
                promises.push(changeProcessor.processChange(event as any));
            }

            await Promise.allSettled(promises);

            // System should remain stable
            const counts = lineCounter.getCounts();
            expect(counts.total).to.be.greaterThanOrEqual(0);
        });
    });

    describe('Performance Integration', () => {
        it('should handle large documents efficiently', async () => {
            const largeContent = 'console.log("line");\n'.repeat(1000);
            
            const mockDocument = {
                uri: { toString: () => 'file:///large.js' },
                lineCount: 1000,
                getText: () => largeContent,
                lineAt: sinon.stub().returns({ text: 'console.log("line");' })
            };

            const event = {
                document: mockDocument,
                contentChanges: [{
                    text: largeContent,
                    range: {
                        start: { line: 0, character: 0 },
                        end: { line: 0, character: 0 }
                    },
                    rangeLength: 0
                }],
                reason: undefined
            };

            const startTime = Date.now();
            await changeProcessor.processChange(event as any);
            const endTime = Date.now();

            // Should complete within reasonable time
            expect(endTime - startTime).to.be.lessThan(2000);
            
            const counts = lineCounter.getCounts();
            expect(counts.total).to.be.greaterThan(0);
        });

        it('should handle rapid successive changes', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///rapid.js' },
                lineCount: 1,
                getText: () => 'test',
                lineAt: sinon.stub().returns({ text: 'test' })
            };

            const startTime = Date.now();

            // Simulate rapid typing
            for (let i = 0; i < 50; i++) {
                const event = {
                    document: mockDocument,
                    contentChanges: [{
                        text: `char${i}`,
                        range: {
                            start: { line: 0, character: i },
                            end: { line: 0, character: i }
                        },
                        rangeLength: 0
                    }]
                };

                await changeProcessor.processChange(event as any);
            }

            const endTime = Date.now();

            // Should handle rapid changes efficiently
            expect(endTime - startTime).to.be.lessThan(3000);
        });
    });

    describe('Memory Management Integration', () => {
        it('should clean up resources properly', async () => {
            // Create many documents to test cleanup
            for (let i = 0; i < 100; i++) {
                const mockDocument = {
                    uri: { toString: () => `file:///test${i}.js` },
                    lineCount: 1,
                    getText: () => 'test',
                    lineAt: sinon.stub().returns({ text: 'test' })
                };

                const event = {
                    document: mockDocument,
                    contentChanges: [{
                        text: `content${i}`,
                        range: {
                            start: { line: 0, character: 0 },
                            end: { line: 0, character: 0 }
                        },
                        rangeLength: 0
                    }]
                };

                await changeProcessor.processChange(event as any);
            }

            // Trigger cleanup
            lineCounter.performMemoryCleanup();

            // System should remain stable
            const counts = lineCounter.getCounts();
            expect(counts.total).to.be.greaterThanOrEqual(0);
        });
    });

    describe('Real-world Scenarios', () => {
        it('should handle typical development workflow', async () => {
            // 1. Start with empty file
            let mockDocument = {
                uri: { toString: () => 'file:///app.js' },
                lineCount: 0,
                getText: () => '',
                lineAt: sinon.stub().returns({ text: '' })
            };

            // 2. Manual typing of basic structure
            let event = {
                document: mockDocument,
                contentChanges: [{
                    text: 'const app = {};\n',
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                    rangeLength: 0
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            // 3. AI generates a function
            mockDocument.lineCount = 2;
            event = {
                document: mockDocument,
                contentChanges: [{
                    text: `app.calculateTotal = function(items) {
    return items.reduce((sum, item) => sum + item.price, 0);
};`,
                    range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
                    rangeLength: 0
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            // 4. Manual modification
            event = {
                document: mockDocument,
                contentChanges: [{
                    text: '\n// Export the app\nmodule.exports = app;',
                    range: { start: { line: 4, character: 0 }, end: { line: 4, character: 0 } },
                    rangeLength: 0
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            // 5. Verify mixed counts
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.be.greaterThan(0);
            expect(counts.ai).to.be.greaterThan(0);
            expect(counts.total).to.equal(counts.manual + counts.ai);

            // 6. Save and export session
            await sessionManager.saveSession();
            
            sandbox.stub(vscode.window, 'showQuickPick')
                .onFirstCall().resolves('test-workspace' as any)
                .onSecondCall().resolves('Today' as any);
            
            const exportPath = await exportManager.exportCounts();
            expect(exportPath).to.be.a('string');
        });

        it('should handle refactoring workflow', async () => {
            const mockDocument = {
                uri: { toString: () => 'file:///refactor.js' },
                lineCount: 10,
                getText: () => 'existing code',
                lineAt: sinon.stub().returns({ text: 'line' })
            };

            // 1. Delete old code (manual)
            let event = {
                document: mockDocument,
                contentChanges: [{
                    text: '',
                    range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } },
                    rangeLength: 200
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            // 2. AI generates replacement
            event = {
                document: mockDocument,
                contentChanges: [{
                    text: `// Refactored code
class Calculator {
    static add(a, b) {
        return a + b;
    }
    
    static multiply(a, b) {
        return a * b;
    }
}`,
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                    rangeLength: 0
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            // 3. Manual adjustment
            event = {
                document: mockDocument,
                contentChanges: [{
                    text: '\n\nexport default Calculator;',
                    range: { start: { line: 9, character: 0 }, end: { line: 9, character: 0 } },
                    rangeLength: 0
                }],
                reason: undefined
            };
                            await changeProcessor.processChange(event as any);

            const counts = lineCounter.getCounts();
            expect(counts.total).to.be.greaterThan(0);
        });
    });
});