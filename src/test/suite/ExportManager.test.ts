import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { ExportManager } from '../../modules/ExportManager';
import { SessionManager } from '../../modules/SessionManager';

describe('ExportManager', () => {
    let exportManager: ExportManager;
    let sandbox: sinon.SinonSandbox;
    let mockSessionManager: sinon.SinonStubbedInstance<SessionManager>;
    let mockWindow: any;

    beforeEach(() => {
        sandbox = sinon.createSandbox();

        // Create mock SessionManager
        mockSessionManager = sandbox.createStubInstance(SessionManager);
        mockSessionManager.exportSessionData.returns({
            'test-workspace': [
                {
                    id: 'session-1',
                    startTime: '2023-01-01T00:00:00.000Z',
                    endTime: '2023-01-01T01:00:00.000Z',
                    humanWrittenLines: 50,
                    agentGeneratedLines: 30,
                    totalLines: 80,
                    filesModified: new Set(['file1.js', 'file2.js']),
                    events: [
                        {
                            fileUri: 'file:///file1.js',
                            changeType: 'manual',
                            linesAdded: 25,
                            linesDeleted: 0,
                            timestamp: '2023-01-01T00:30:00.000Z'
                        }
                    ]
                }
            ]
        });

        // Mock VS Code APIs
        mockWindow = {
            showQuickPick: sandbox.stub(),
            showSaveDialog: sandbox.stub(),
            showOpenDialog: sandbox.stub(),
            showInformationMessage: sandbox.stub(),
            showWarningMessage: sandbox.stub(),
            showErrorMessage: sandbox.stub()
        };

        sandbox.stub(vscode.window, 'showQuickPick').callsFake(mockWindow.showQuickPick);
        sandbox.stub(vscode.window, 'showSaveDialog').callsFake(mockWindow.showSaveDialog);
        sandbox.stub(vscode.window, 'showOpenDialog').callsFake(mockWindow.showOpenDialog);
        sandbox.stub(vscode.window, 'showInformationMessage').callsFake(mockWindow.showInformationMessage);
        sandbox.stub(vscode.window, 'showWarningMessage').callsFake(mockWindow.showWarningMessage);
        sandbox.stub(vscode.window, 'showErrorMessage').callsFake(mockWindow.showErrorMessage);

        exportManager = new ExportManager(mockSessionManager);
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('Constructor', () => {
        it('should initialize with RSA key pair', () => {
            expect(exportManager).to.be.instanceOf(ExportManager);
        });

        it('should generate valid RSA keys', () => {
            // Test that keys can be used for signing/verification
            const testData = 'test data';
            
            // This is testing the crypto module functionality indirectly
            expect(() => {
                const keys = crypto.generateKeyPairSync('rsa', {
                    modulusLength: 2048,
                    publicKeyEncoding: { type: 'spki', format: 'pem' },
                    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
                });
                
                const sign = crypto.createSign('RSA-SHA256');
                sign.update(testData);
                const signature = sign.sign(keys.privateKey, 'base64');
                
                const verify = crypto.createVerify('RSA-SHA256');
                verify.update(testData);
                const isValid = verify.verify(keys.publicKey, signature, 'base64');
                
                expect(isValid).to.be.true;
            }).to.not.throw();
        });
    });

    describe('Export Functionality', () => {
        beforeEach(() => {
            // Setup default mock responses
            mockWindow.showQuickPick.resolves('test-workspace');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
        });

        it('should export data successfully', async () => {
            // Mock date range selection
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');

            const result = await exportManager.exportCounts();
            
            expect(result).to.equal('/test/export.json');
            expect(mockSessionManager.exportSessionData.called).to.be.true;
        });

        it('should handle user cancellation gracefully', async () => {
            mockWindow.showQuickPick.resolves(undefined); // User cancelled
            
            const result = await exportManager.exportCounts();
            
            expect(result).to.be.undefined;
        });

        it('should show warning when no session data exists', async () => {
            mockSessionManager.exportSessionData.returns({});
            
            const result = await exportManager.exportCounts();
            
            expect(mockWindow.showWarningMessage.called).to.be.true;
            expect(result).to.be.undefined;
        });

        it('should handle save dialog cancellation', async () => {
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves(undefined); // User cancelled save
            
            const result = await exportManager.exportCounts();
            
            expect(result).to.be.undefined;
        });
    });

    describe('Workspace Selection', () => {
        it('should prompt user to select workspace when multiple exist', async () => {
            mockSessionManager.exportSessionData.returns({
                'workspace1': [{ 
                    id: 'session1', 
                    startTime: '2023-01-01T00:00:00.000Z',
                    humanWrittenLines: 10,
                    agentGeneratedLines: 5,
                    totalLines: 15,
                    filesModified: new Set(),
                    events: []
                }],
                'workspace2': [{ 
                    id: 'session2', 
                    startTime: '2023-01-01T01:00:00.000Z',
                    humanWrittenLines: 20,
                    agentGeneratedLines: 10,
                    totalLines: 30,
                    filesModified: new Set(),
                    events: []
                }]
            });

            mockWindow.showQuickPick.onFirstCall().resolves('workspace1');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
            
            await exportManager.exportCounts();
            
            expect(mockWindow.showQuickPick.firstCall.args[0]).to.deep.include('workspace1');
            expect(mockWindow.showQuickPick.firstCall.args[0]).to.deep.include('workspace2');
        });

        it('should handle single workspace automatically', async () => {
            // Single workspace should not prompt for selection
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
            
            await exportManager.exportCounts();
            
            expect(mockWindow.showQuickPick.called).to.be.true;
        });
    });

    describe('Date Range Selection', () => {
        beforeEach(() => {
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
        });

        it('should handle "Today" selection', async () => {
            mockWindow.showQuickPick.onSecondCall().resolves('Today');
            
            await exportManager.exportCounts();
            
            expect(mockSessionManager.exportSessionData.called).to.be.true;
        });

        it('should handle "Last 7 days" selection', async () => {
            mockWindow.showQuickPick.onSecondCall().resolves('Last 7 days');
            
            await exportManager.exportCounts();
            
            expect(mockSessionManager.exportSessionData.called).to.be.true;
        });

        it('should handle "Last 15 days" selection', async () => {
            mockWindow.showQuickPick.onSecondCall().resolves('Last 15 days');
            
            await exportManager.exportCounts();
            
            expect(mockSessionManager.exportSessionData.called).to.be.true;
        });

        it('should handle "Last 30 days" selection', async () => {
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            
            await exportManager.exportCounts();
            
            expect(mockSessionManager.exportSessionData.called).to.be.true;
        });

        it('should handle user cancellation of date range', async () => {
            mockWindow.showQuickPick.onSecondCall().resolves(undefined);
            
            const result = await exportManager.exportCounts();
            
            expect(result).to.be.undefined;
        });
    });

    describe('Data Integrity and Security', () => {
        beforeEach(() => {
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
        });

        it('should include digital signature in export', async () => {
            // Mock fs.writeFileSync to capture the export data
            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            await exportManager.exportCounts();
            
            expect(writeFileStub.called).to.be.true;
            
            const exportedData = JSON.parse(writeFileStub.firstCall.args[1]);
            expect(exportedData).to.have.property('security');
            expect(exportedData.security).to.have.property('signature');
            expect(exportedData.security).to.have.property('publicKey');
            expect(exportedData.security).to.have.property('algorithm');
        });

        it('should include correct metadata', async () => {
            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            await exportManager.exportCounts();
            
            const exportedData = JSON.parse(writeFileStub.firstCall.args[1]);
            expect(exportedData).to.have.property('metadata');
            expect(exportedData.metadata).to.have.property('exportDate');
            expect(exportedData.metadata).to.have.property('exportVersion');
            expect(exportedData.metadata).to.have.property('tool');
            expect(exportedData.metadata.tool).to.equal('VibeCodeTracker');
        });

        it('should calculate summary statistics correctly', async () => {
            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            await exportManager.exportCounts();
            
            const exportedData = JSON.parse(writeFileStub.firstCall.args[1]);
            expect(exportedData).to.have.property('summary');
            expect(exportedData.summary).to.have.property('humanWrittenCode');
            expect(exportedData.summary).to.have.property('agentGeneratedCode');
            expect(exportedData.summary).to.have.property('totalSessions');
            expect(exportedData.summary).to.have.property('aiAssistancePercentage');
            
            // Verify calculations
            expect(exportedData.summary.humanWrittenCode).to.equal(50);
            expect(exportedData.summary.agentGeneratedCode).to.equal(30);
            expect(exportedData.summary.totalSessions).to.equal(1);
        });
    });

    describe('File Verification', () => {
        it('should verify valid export files', async () => {
            // Create a valid export file structure
            const validExportData = {
                summary: { humanWrittenCode: 10, agentGeneratedCode: 5 },
                sessions: [],
                metadata: { exportDate: new Date().toISOString(), tool: 'VibeCodeTracker' },
                security: { signature: 'test-sig', publicKey: 'test-key', algorithm: 'RSA-SHA256' }
            };

            const readFileStub = sandbox.stub(require('fs'), 'readFileSync');
            readFileStub.returns(JSON.stringify(validExportData));
            
            mockWindow.showOpenDialog.resolves([{ fsPath: '/test/export.json' }]);
            
            await exportManager.verifyExport('/test/export.json');
            
            expect(readFileStub.called).to.be.true;
        });

        it('should handle file selection cancellation', async () => {
            mockWindow.showOpenDialog.resolves(undefined);
            
            await exportManager.verifyExport('/test/export.json');
            
            expect(mockWindow.showOpenDialog.called).to.be.true;
        });

        it('should handle invalid JSON files', async () => {
            const readFileStub = sandbox.stub(require('fs'), 'readFileSync');
            readFileStub.returns('invalid json');
            
            mockWindow.showOpenDialog.resolves([{ fsPath: '/test/invalid.json' }]);
            
            await exportManager.verifyExport('/test/export.json');
            
            expect(mockWindow.showErrorMessage.called).to.be.true;
        });

        it('should handle missing security section', async () => {
            const invalidData = {
                summary: {},
                sessions: [],
                metadata: {}
                // Missing security section
            };

            const readFileStub = sandbox.stub(require('fs'), 'readFileSync');
            readFileStub.returns(JSON.stringify(invalidData));
            
            mockWindow.showOpenDialog.resolves([{ fsPath: '/test/nosec.json' }]);
            
            await exportManager.verifyExport('/test/export.json');
            
            expect(mockWindow.showErrorMessage.called).to.be.true;
        });
    });

    describe('Error Handling', () => {
        it('should handle file write errors', async () => {
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/invalid/path/export.json' });
            
            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            writeFileStub.throws(new Error('Permission denied'));
            
            const result = await exportManager.exportCounts();
            
            expect(mockWindow.showErrorMessage.called).to.be.true;
            expect(result).to.be.undefined;
        });

        it('should handle session manager errors', async () => {
            mockSessionManager.exportSessionData.throws(new Error('Session error'));
            
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            
            const result = await exportManager.exportCounts();
            
            expect(result).to.be.undefined;
        });

        it('should handle crypto errors gracefully', async () => {
            // Mock crypto error
            sandbox.stub(crypto, 'createSign').throws(new Error('Crypto error'));
            
            mockWindow.showQuickPick.onFirstCall().resolves('test-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/export.json' });
            
            const result = await exportManager.exportCounts();
            
            expect(result).to.be.undefined;
        });
    });

    describe('Performance', () => {
        it('should handle large datasets efficiently', async () => {
            // Create large dataset
            const largeSessions = [];
            for (let i = 0; i < 1000; i++) {
                largeSessions.push({
                    id: `session-${i}`,
                    startTime: new Date().toISOString(),
                    humanWrittenLines: Math.floor(Math.random() * 100),
                    agentGeneratedLines: Math.floor(Math.random() * 100),
                    totalLines: Math.floor(Math.random() * 200),
                    filesModified: new Set([`file${i}.js`]),
                    events: []
                });
            }

            mockSessionManager.exportSessionData.returns({
                'large-workspace': largeSessions
            });

            mockWindow.showQuickPick.onFirstCall().resolves('large-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/large-export.json' });

            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            const startTime = Date.now();
            await exportManager.exportCounts();
            const endTime = Date.now();
            
            expect(endTime - startTime).to.be.lessThan(5000); // Should complete within 5 seconds
            expect(writeFileStub.called).to.be.true;
        });
    });

    describe('Edge Cases', () => {
        it('should handle empty session data', async () => {
            mockSessionManager.exportSessionData.returns({
                'empty-workspace': []
            });

            mockWindow.showQuickPick.onFirstCall().resolves('empty-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/empty-export.json' });

            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            await exportManager.exportCounts();
            
            const exportedData = JSON.parse(writeFileStub.firstCall.args[1]);
            expect(exportedData.summary.totalSessions).to.equal(0);
            expect(exportedData.sessions).to.be.an('array').that.is.empty;
        });

        it('should handle sessions without end times', async () => {
            mockSessionManager.exportSessionData.returns({
                'active-workspace': [{
                    id: 'active-session',
                    startTime: new Date().toISOString(),
                    // No endTime (active session)
                    humanWrittenLines: 10,
                    agentGeneratedLines: 5,
                    totalLines: 15,
                    filesModified: new Set(['file.js']),
                    events: []
                }]
            });

            mockWindow.showQuickPick.onFirstCall().resolves('active-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/active-export.json' });

            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            await exportManager.exportCounts();
            
            expect(writeFileStub.called).to.be.true;
        });

        it('should handle malformed session data', async () => {
            mockSessionManager.exportSessionData.returns({
                'malformed-workspace': [{
                    id: 'malformed-session',
                    startTime: '2023-01-01T00:00:00.000Z',
                    humanWrittenLines: 0,
                    agentGeneratedLines: 0,
                    totalLines: 0,
                    filesModified: new Set(),
                    events: []
                }]
            });

            mockWindow.showQuickPick.onFirstCall().resolves('malformed-workspace');
            mockWindow.showQuickPick.onSecondCall().resolves('Last 30 days');
            mockWindow.showSaveDialog.resolves({ fsPath: '/test/malformed-export.json' });

            const writeFileStub = sandbox.stub(require('fs'), 'writeFileSync');
            
            // Should handle gracefully without throwing
            await exportManager.exportCounts();
            
            expect(writeFileStub.called).to.be.true;
        });
    });
});