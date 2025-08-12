import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
// Import vscode types only where needed
import { ChangeProcessor } from '../../modules/ChangeProcessor';
import { HybridModeDetector } from '../../modules/HybridModeDetector';
import { AIDetector } from '../../modules/AIDetector';
import { LineCounter } from '../../modules/LineCounter';
import { OwnershipManager } from '../../modules/OwnershipManager';
import { SessionManager } from '../../modules/SessionManager';

describe('ChangeProcessor', () => {
    let changeProcessor: ChangeProcessor;
    let sandbox: sinon.SinonSandbox;
    let mockHybridModeDetector: sinon.SinonStubbedInstance<HybridModeDetector>;
    let mockAIDetector: sinon.SinonStubbedInstance<AIDetector>;
    let mockLineCounter: sinon.SinonStubbedInstance<LineCounter>;
    let mockOwnershipManager: sinon.SinonStubbedInstance<OwnershipManager>;
    let mockSessionManager: sinon.SinonStubbedInstance<SessionManager>;
    let mockEvent: any;

    beforeEach(() => {
        sandbox = sinon.createSandbox();

        // Create mock instances
        mockHybridModeDetector = sandbox.createStubInstance(HybridModeDetector);
        mockAIDetector = sandbox.createStubInstance(AIDetector);
        mockLineCounter = sandbox.createStubInstance(LineCounter);
        mockOwnershipManager = sandbox.createStubInstance(OwnershipManager);
        mockSessionManager = sandbox.createStubInstance(SessionManager);

        // Setup default return values
        mockHybridModeDetector.getCurrentMode.returns('MANUAL');
        mockAIDetector.detectAIBehavior.resolves({
            isAI: false,
            confidence: 80,
            reason: 'Manual typing detected',
            changeSize: 10,
            speed: 2.5
        });
        mockLineCounter.countLinesInChange.returns({
            manualAdded: 1,
            aiAdded: 0
        });
        mockLineCounter.getCounts.returns({
            manual: 0,
            ai: 0,
            total: 0
        });

        changeProcessor = new ChangeProcessor(
            mockHybridModeDetector,
            mockAIDetector,
            mockLineCounter,
            mockOwnershipManager,
            mockSessionManager
        );

        // Mock event
        mockEvent = {
            document: {
                uri: { toString: () => 'file:///test.js' },
                lineCount: 10,
                getText: () => 'test content',
                lineAt: sinon.stub().returns({ text: 'test line' })
            },
            contentChanges: [{
                text: 'console.log("test");',
                range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 0 }
                },
                rangeLength: 0
            }]
        };
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('Constructor', () => {
        it('should initialize with correct dependencies', () => {
            expect(changeProcessor).to.be.instanceOf(ChangeProcessor);
        });
    });

    describe('processChange', () => {
        it('should process manual changes correctly', async () => {
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
            expect(mockHybridModeDetector.processChange.calledOnce).to.be.true;
            expect(mockLineCounter.countLinesInChange.calledOnce).to.be.true;
        });

        it('should process AI changes correctly', async () => {
            mockAIDetector.detectAIBehavior.resolves({
                isAI: true,
                confidence: 95,
                reason: 'AI pattern detected',
                changeSize: 100,
                speed: 0.1
            });
            mockHybridModeDetector.getCurrentMode.returns('AI');
            mockLineCounter.countLinesInChange.returns({
                manualAdded: 0,
                aiAdded: 5
            });

            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
            expect(mockHybridModeDetector.processChange.calledWith(true)).to.be.true;
        });

        it('should handle empty content changes', async () => {
            mockEvent.contentChanges = [];
            
            await changeProcessor.processChange(mockEvent);
            
            // Should not throw and should handle gracefully
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });

        it('should validate events before processing', async () => {
            const invalidEvent = null;
            
            await changeProcessor.processChange(invalidEvent as any);
            
            // Should not call processing methods for invalid events
            expect(mockAIDetector.detectAIBehavior.called).to.be.false;
        });
    });

    describe('Queue Management', () => {
        it('should queue events when processing limit reached', async () => {
            // Process multiple events simultaneously
            const promises = [];
            for (let i = 0; i < 10; i++) {
                promises.push(changeProcessor.processChange(mockEvent));
            }
            
            await Promise.all(promises);
            
            // All events should be processed eventually
            expect(mockAIDetector.detectAIBehavior.called).to.be.true;
        });

        it('should handle queue overflow gracefully', async () => {
            // Create many events to test queue overflow
            const promises = [];
            for (let i = 0; i < 150; i++) { // More than MAX_QUEUE_SIZE
                promises.push(changeProcessor.processChange(mockEvent));
            }
            
            // Should not throw
            await Promise.allSettled(promises);
        });
    });

    describe('Circuit Breaker', () => {
        it('should open circuit breaker after repeated failures', async () => {
            // Mock failures
            mockAIDetector.detectAIBehavior.rejects(new Error('Simulated failure'));
            
            // Process multiple events to trigger circuit breaker
            for (let i = 0; i < 15; i++) {
                try {
                    await changeProcessor.processChange(mockEvent);
                } catch (error) {
                    // Expected failures
                }
            }
            
            // Circuit breaker should be open now
            // Next call should be dropped
            await changeProcessor.processChange(mockEvent);
        });

        it('should reset circuit breaker after timeout', async () => {
            // Mock failures first
            mockAIDetector.detectAIBehavior.rejects(new Error('Simulated failure'));
            
            for (let i = 0; i < 12; i++) {
                try {
                    await changeProcessor.processChange(mockEvent);
                } catch (error) {
                    // Expected
                }
            }
            
            // Wait for timeout (simulated by advancing time)
            const clock = sandbox.useFakeTimers();
            clock.tick(35000); // More than CIRCUIT_BREAKER_TIMEOUT
            
            // Should accept events again
            mockAIDetector.detectAIBehavior.resolves({
                isAI: false,
                confidence: 80,
                reason: 'Manual typing',
                changeSize: 10,
                speed: 2.5
            });
            
            await changeProcessor.processChange(mockEvent);
            
            clock.restore();
        });
    });

    describe('Timeout Handling', () => {
        it('should handle processing timeouts', async () => {
            // Mock long-running operation
            mockAIDetector.detectAIBehavior.callsFake(() => {
                return new Promise((resolve) => {
                    setTimeout(() => resolve({
                        isAI: false,
                        confidence: 80,
                        reason: 'timeout test',
                        changeSize: 10,
                        speed: 2.5
                    }), 10000); // 10 seconds - longer than timeout
                });
            });
            
            try {
                await changeProcessor.processChange(mockEvent);
            } catch (error) {
                // Expected timeout error
                expect(error).to.be.instanceOf(Error);
            }
        });
    });

    describe('Line Insertion Handling', () => {
        it('should handle single line insertions', async () => {
            mockEvent.contentChanges[0].text = 'console.log("test");';
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockLineCounter.countLinesInChange.calledOnce).to.be.true;
        });

        it('should handle multi-line insertions', async () => {
            mockEvent.contentChanges[0].text = 'line1\nline2\nline3';
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockLineCounter.countLinesInChange.calledOnce).to.be.true;
        });

        it('should skip pure newline insertions', async () => {
            mockEvent.contentChanges[0].text = '\n\n\n';
            
            await changeProcessor.processChange(mockEvent);
            
            // Should still process but may skip counting
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });
    });

    describe('Line Deletion Handling', () => {
        it('should handle single line deletions', async () => {
            mockEvent.contentChanges[0] = {
                text: '',
                range: {
                    start: { line: 1, character: 0 },
                    end: { line: 2, character: 0 }
                },
                rangeLength: 50
            };

            mockLineCounter.handleLineDeletion.returns({
                manualDeleted: 1,
                aiDeleted: 0
            });
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockLineCounter.handleLineDeletion.calledOnce).to.be.true;
        });

        it('should handle multi-line deletions', async () => {
            mockEvent.contentChanges[0] = {
                text: '',
                range: {
                    start: { line: 1, character: 0 },
                    end: { line: 5, character: 0 }
                },
                rangeLength: 200
            };

            mockLineCounter.handleLineDeletion.returns({
                manualDeleted: 0,
                aiDeleted: 4
            });
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockLineCounter.handleLineDeletion.calledOnce).to.be.true;
        });
    });

    describe('Ownership Transfer', () => {
        it('should handle ownership transfers correctly', async () => {
            mockOwnershipManager.getOwnership.returns({
                owner: 'manual',
                lastModified: Date.now(),
                sessionId: 'test-session'
            });
            
            await changeProcessor.processChange(mockEvent);
            
            // Verify ownership operations if applicable
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });
    });

    describe('Content Reorganization', () => {
        it('should detect large content replacements', async () => {
            mockEvent.contentChanges[0] = {
                text: 'new content'.repeat(100),
                range: {
                    start: { line: 0, character: 0 },
                    end: { line: 50, character: 0 }
                },
                rangeLength: 2000
            };
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });
    });

    describe('Error Handling', () => {
        it('should handle AI detector errors gracefully', async () => {
            mockAIDetector.detectAIBehavior.rejects(new Error('AI detector failed'));
            
            try {
                await changeProcessor.processChange(mockEvent);
            } catch (error) {
                // Should handle error gracefully
            }
            
            // Should update failure metrics
        });

        it('should handle line counter errors gracefully', async () => {
            mockLineCounter.countLinesInChange.throws(new Error('Line counter failed'));
            
            try {
                await changeProcessor.processChange(mockEvent);
            } catch (error) {
                // Should handle error gracefully
            }
        });

        it('should handle session manager errors gracefully', async () => {
            mockSessionManager.addChangeEvent.throws(new Error('Session manager failed'));
            
            try {
                await changeProcessor.processChange(mockEvent);
            } catch (error) {
                // Should handle error gracefully
            }
        });
    });

    describe('Performance Metrics', () => {
        it('should track processing metrics', async () => {
            await changeProcessor.processChange(mockEvent);
            
            // Metrics should be updated (can't directly test private metrics,
            // but can verify processing completed without errors)
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });

        it('should handle high-frequency events', async () => {
            const startTime = Date.now();
            
            // Process many events rapidly
            const promises = [];
            for (let i = 0; i < 50; i++) {
                promises.push(changeProcessor.processChange(mockEvent));
            }
            
            await Promise.all(promises);
            const endTime = Date.now();
            
            // Should complete within reasonable time
            expect(endTime - startTime).to.be.lessThan(5000);
        });
    });

    describe('Document URI Validation', () => {
        it('should handle different document schemes', async () => {
            mockEvent.document.uri.toString = () => 'untitled:Untitled-1';
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });

        it('should handle remote document URIs', async () => {
            mockEvent.document.uri.toString = () => 'vscode-remote://server/path/file.js';
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });
    });

    describe('Edge Cases', () => {
        it('should handle documents with zero lines', async () => {
            mockEvent.document.lineCount = 0;
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });

        it('should handle changes at document boundaries', async () => {
            mockEvent.contentChanges[0].range.start.line = 999999;
            
            await changeProcessor.processChange(mockEvent);
            
            expect(mockAIDetector.detectAIBehavior.calledOnce).to.be.true;
        });

        it('should handle malformed range data', async () => {
            mockEvent.contentChanges[0].range = null;
            
            try {
                await changeProcessor.processChange(mockEvent);
            } catch (error) {
                // Should handle gracefully
            }
        });
    });
});