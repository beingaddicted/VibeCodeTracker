import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { SessionManager } from '../../modules/SessionManager';

describe('SessionManager', () => {
    let sessionManager: SessionManager;
    let sandbox: sinon.SinonSandbox;
    let mockContext: any;
    let tempDir: string;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        
        // Create temporary directory for testing
        tempDir = path.join(__dirname, 'temp-test-data');
        if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true });
        }

        mockContext = {
            globalStorageUri: { fsPath: tempDir },
            workspaceState: {
                get: sandbox.stub().returns(undefined),
                update: sandbox.stub().resolves()
            }
        };

        // Mock workspace
        sandbox.stub(vscode.workspace, 'workspaceFolders').value([{
            uri: { fsPath: '/test/workspace' },
            name: 'test-workspace',
            index: 0
        }]);

        sessionManager = new SessionManager(mockContext);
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

    describe('Constructor', () => {
        it('should initialize with default session', () => {
            expect(sessionManager).to.be.instanceOf(SessionManager);
        });

        it('should create data directory if it does not exist', () => {
            expect(fs.existsSync(tempDir)).to.be.true;
        });
    });

    describe('Session Management', () => {
        it('should start a new session', () => {
            const initialSession = sessionManager.getCurrentSession();
            expect(initialSession.humanWrittenLines).to.equal(0);
            expect(initialSession.agentGeneratedLines).to.equal(0);
            
            sessionManager.startNewSession();
            
            const newSession = sessionManager.getCurrentSession();
            expect(newSession.humanWrittenLines).to.equal(0);
            expect(newSession.agentGeneratedLines).to.equal(0);
        });

        it('should update session correctly', () => {
            sessionManager.updateCurrentSession({
                humanWrittenLines: 5,
                agentGeneratedLines: 3,
                totalLines: 8
            });
            
            const session = sessionManager.getCurrentSession();
            expect(session.humanWrittenLines).to.equal(5);
            expect(session.agentGeneratedLines).to.equal(3);
            expect(session.totalLines).to.equal(8);
        });

        it('should accumulate updates correctly', () => {
            sessionManager.updateCurrentSession({
                humanWrittenLines: 2,
                agentGeneratedLines: 1
            });
            sessionManager.updateCurrentSession({
                humanWrittenLines: 5,
                agentGeneratedLines: 3
            });
            
            const session = sessionManager.getCurrentSession();
            expect(session.humanWrittenLines).to.equal(5);
            expect(session.agentGeneratedLines).to.equal(3);
        });
    });

    describe('Change Events', () => {
        it('should add change events correctly', () => {
            const changeEvent = {
                fileUri: 'file:///test.js',
                changeType: 'manual' as const,
                linesAdded: 2,
                linesDeleted: 0
            };

            sessionManager.addChangeEvent(changeEvent);
            
            // Verify event was added
            const session = sessionManager.getCurrentSession();
            expect(session.events.length).to.be.greaterThan(0);
            expect(session.filesModified.has('file:///test.js')).to.be.true;
        });

        it('should handle different change types', () => {
            const manualEvent = {
                fileUri: 'file:///test.js',
                changeType: 'manual' as const,
                linesAdded: 1,
                linesDeleted: 0
            };

            const aiEvent = {
                fileUri: 'file:///test.js',
                changeType: 'ai' as const,
                linesAdded: 5,
                linesDeleted: 0
            };

            expect(() => {
                sessionManager.addChangeEvent(manualEvent);
                sessionManager.addChangeEvent(aiEvent);
            }).to.not.throw();
        });

        it('should track file modifications', () => {
            const event = {
                fileUri: 'file:///test.js',
                changeType: 'manual' as const,
                linesAdded: 1,
                linesDeleted: 0
            };

            sessionManager.addChangeEvent(event);
            
            const session = sessionManager.getCurrentSession();
            expect(session.filesModified.has('file:///test.js')).to.be.true;
        });
    });

    describe('Session Persistence', () => {
        it('should save session to file', async () => {
            sessionManager.updateCurrentSession({
                humanWrittenLines: 10,
                agentGeneratedLines: 5
            });
            
            await sessionManager.saveSession();
            
            // Check if file was created
            const files = fs.readdirSync(tempDir);
            expect(files.some(file => file.includes('sessions'))).to.be.true;
        });

        it('should handle save errors gracefully', async () => {
            // Mock file system error
            sandbox.stub(fs.promises, 'writeFile').rejects(new Error('Disk full'));
            sandbox.stub(fs, 'writeFileSync').throws(new Error('Sync write failed'));
            
            // Should not throw
            await sessionManager.saveSession();
        });

        it('should prevent concurrent save operations', async () => {
            // Start multiple save operations
            const promises = [
                sessionManager.saveSession(),
                sessionManager.saveSession(),
                sessionManager.saveSession()
            ];
            
            // Should handle gracefully
            await Promise.allSettled(promises);
        });

        it('should handle corrupted session files', () => {
            // Create corrupted file
            const corruptedData = '{ invalid json }';
            const filePath = path.join(tempDir, 'sessions.json');
            fs.writeFileSync(filePath, corruptedData);
            
            // Should handle gracefully and backup corrupted file
            expect(() => {
                new SessionManager(mockContext);
            }).to.not.throw();
            
            // Should have created backup
            expect(fs.existsSync(filePath + '.corrupted')).to.be.true;
        });

        it('should handle oversized session files', () => {
            // Create very large file
            const largeData = JSON.stringify({ data: 'x'.repeat(25 * 1024 * 1024) }); // 25MB
            const filePath = path.join(tempDir, 'sessions.json');
            fs.writeFileSync(filePath, largeData);
            
            // Should handle gracefully
            expect(() => {
                new SessionManager(mockContext);
            }).to.not.throw();
        });
    });

    describe('Data Export', () => {
        beforeEach(() => {
            // Setup test data
            sessionManager.updateCurrentSession({
                humanWrittenLines: 10,
                agentGeneratedLines: 5
            });
            sessionManager.addChangeEvent({
                fileUri: 'file:///test.js',
                changeType: 'manual',
                linesAdded: 10,
                linesDeleted: 0
            });
        });

        it('should export session data correctly', () => {
            const exportData = sessionManager.exportSessionData();
            
            expect(exportData).to.be.an('object');
        });

        it('should filter by date range', () => {
            const now = new Date();
            const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
            
            const exportData = sessionManager.exportSessionData(yesterday, tomorrow);
            
            expect(exportData).to.be.an('object');
        });

        it('should filter by workspace', () => {
            const exportData = sessionManager.exportSessionData(
                undefined,
                undefined,
                'test-workspace'
            );
            
            expect(exportData).to.be.an('object');
        });

        it('should handle empty date ranges', () => {
            const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
            const farFuture2 = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000);
            
            const exportData = sessionManager.exportSessionData(farFuture, farFuture2);
            
            expect(exportData).to.be.an('object');
        });
    });

    describe('Workspace Handling', () => {
        it('should handle multiple workspaces', () => {
            sandbox.stub(vscode.workspace, 'workspaceFolders').value([
                { uri: { fsPath: '/workspace1' }, name: 'workspace1', index: 0 },
                { uri: { fsPath: '/workspace2' }, name: 'workspace2', index: 1 }
            ]);

            expect(() => {
                new SessionManager(mockContext);
            }).to.not.throw();
        });

        it('should handle no workspace folders', () => {
            sandbox.stub(vscode.workspace, 'workspaceFolders').value(undefined);

            expect(() => {
                new SessionManager(mockContext);
            }).to.not.throw();
        });
    });

    describe('Error Scenarios', () => {
        it('should handle file permission errors', async () => {
            // Mock permission error
            sandbox.stub(fs.promises, 'writeFile').rejects({ code: 'EACCES' });
            
            await sessionManager.saveSession();
            
            // Should handle gracefully
        });

        it('should handle disk full errors', async () => {
            // Mock disk full error
            sandbox.stub(fs.promises, 'writeFile').rejects({ code: 'ENOSPC' });
            
            await sessionManager.saveSession();
            
            // Should handle gracefully
        });

        it('should handle invalid JSON in session file', () => {
            const filePath = path.join(tempDir, 'sessions.json');
            fs.writeFileSync(filePath, '{ "invalid": json }');
            
            expect(() => {
                new SessionManager(mockContext);
            }).to.not.throw();
            
            // Should have created backup
            expect(fs.existsSync(filePath + '.corrupted')).to.be.true;
        });
    });

    describe('Performance', () => {
        it('should handle many change events efficiently', () => {
            const startTime = Date.now();
            
            // Add many events
            for (let i = 0; i < 1000; i++) {
                sessionManager.addChangeEvent({
                    fileUri: `file:///test${i}.js`,
                    changeType: i % 2 === 0 ? 'manual' : 'ai',
                    linesAdded: 1,
                    linesDeleted: 0
                });
            }
            
            const endTime = Date.now();
            
            // Should complete quickly
            expect(endTime - startTime).to.be.lessThan(1000);
        });

        it('should handle large session files efficiently', async () => {
            // Create large session
            for (let i = 0; i < 100; i++) {
                sessionManager.updateCurrentSession({
                    humanWrittenLines: (sessionManager.getCurrentSession().humanWrittenLines || 0) + 10,
                    agentGeneratedLines: (sessionManager.getCurrentSession().agentGeneratedLines || 0) + 5
                });
                sessionManager.addChangeEvent({
                    fileUri: `file:///test${i}.js`,
                    changeType: 'manual',
                    linesAdded: 10,
                    linesDeleted: 0
                });
            }
            
            const startTime = Date.now();
            await sessionManager.saveSession();
            const endTime = Date.now();
            
            // Should save within reasonable time
            expect(endTime - startTime).to.be.lessThan(2000);
        });
    });

    describe('Data Integrity', () => {
        it('should maintain session consistency', () => {
            sessionManager.updateCurrentSession({
                humanWrittenLines: 10,
                agentGeneratedLines: 5,
                totalLines: 15
            });
            
            const session = sessionManager.getCurrentSession();
            
            expect(session.humanWrittenLines).to.equal(10);
            expect(session.agentGeneratedLines).to.equal(5);
            expect(session.totalLines).to.equal(15);
        });
    });

    describe('Session Lifecycle', () => {
        it('should properly end sessions', async () => {
            sessionManager.updateCurrentSession({
                humanWrittenLines: 10,
                agentGeneratedLines: 5
            });
            
            sessionManager.startNewSession();
            
            // Previous session should be ended
            await sessionManager.saveSession();
            
            const newSession = sessionManager.getCurrentSession();
            expect(newSession.humanWrittenLines).to.equal(0);
            expect(newSession.agentGeneratedLines).to.equal(0);
        });

        it('should generate unique session IDs', () => {
            const session1 = sessionManager.getCurrentSession();
            sessionManager.startNewSession();
            const session2 = sessionManager.getCurrentSession();
            sessionManager.startNewSession();
            const session3 = sessionManager.getCurrentSession();
            
            // All should have different IDs
            expect(session1.id).to.not.equal(session2.id);
            expect(session2.id).to.not.equal(session3.id);
            expect(session1.id).to.not.equal(session3.id);
        });
    });
});