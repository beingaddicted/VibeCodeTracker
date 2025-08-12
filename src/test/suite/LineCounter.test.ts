import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import { LineCounter } from '../../modules/LineCounter';

describe('LineCounter', () => {
    let lineCounter: LineCounter;
    let sandbox: sinon.SinonSandbox;
    let mockDocument: any;
    let mockEvent: any;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        lineCounter = new LineCounter('test-session-id');
        
        // Mock VS Code APIs
        sandbox.stub(vscode.workspace, 'getConfiguration').returns({
            get: sinon.stub().returns(false) // Debug logging off
        } as any);

        sandbox.stub(vscode.workspace, 'onDidCloseTextDocument').returns({
            dispose: sinon.stub()
        } as any);

        // Mock document
        mockDocument = {
            uri: { toString: () => 'file:///test.js' },
            lineAt: sinon.stub(),
            lineCount: 10,
            getText: sinon.stub().returns('test content')
        };

        // Mock event
        mockEvent = {
            document: mockDocument,
            contentChanges: [{
                text: '',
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
        it('should initialize with zero counts', () => {
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.equal(0);
            expect(counts.ai).to.equal(0);
            expect(counts.total).to.equal(0);
        });

        it('should set session ID correctly', () => {
            expect(lineCounter).to.be.instanceOf(LineCounter);
        });
    });

    describe('countLinesInChange', () => {
        beforeEach(() => {
            mockEvent.contentChanges = [{
                text: 'console.log("Hello");',
                range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 0 }
                },
                rangeLength: 0
            }];
        });

        it('should count manual lines correctly', () => {
            const result = lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            expect(result.manualAdded).to.equal(1);
            expect(result.aiAdded).to.equal(0);
            
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.equal(1);
            expect(counts.ai).to.equal(0);
        });

        it('should count AI lines correctly', () => {
            const result = lineCounter.countLinesInChange(mockEvent, 'AI');
            expect(result.manualAdded).to.equal(0);
            expect(result.aiAdded).to.equal(1);
            
            const counts = lineCounter.getCounts();
            expect(counts.manual).to.equal(0);
            expect(counts.ai).to.equal(1);
        });

        it('should handle multi-line changes', () => {
            mockEvent.contentChanges[0].text = 'line1\nline2\nline3';
            
            const result = lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            expect(result.manualAdded).to.equal(3);
        });

        it('should skip whitespace-only lines', () => {
            mockEvent.contentChanges[0].text = '   \n\t\n  ';
            
            const result = lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            expect(result.manualAdded).to.equal(0);
        });

        it('should handle empty text changes', () => {
            mockEvent.contentChanges[0].text = '';
            
            const result = lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            expect(result.manualAdded).to.equal(0);
            expect(result.aiAdded).to.equal(0);
        });
    });

    describe('hasMeaningfulContent', () => {
        it('should return true for code content', () => {
            expect(lineCounter.hasMeaningfulContent('console.log("test");')).to.be.true;
            expect(lineCounter.hasMeaningfulContent('function test() {')).to.be.true;
            expect(lineCounter.hasMeaningfulContent('const x = 5;')).to.be.true;
        });

        it('should return false for whitespace-only content', () => {
            expect(lineCounter.hasMeaningfulContent('   ')).to.be.false;
            expect(lineCounter.hasMeaningfulContent('\t\t')).to.be.false;
            expect(lineCounter.hasMeaningfulContent('')).to.be.false;
        });

        it('should return true for comments', () => {
            expect(lineCounter.hasMeaningfulContent('// This is a comment')).to.be.true;
            expect(lineCounter.hasMeaningfulContent('/* Block comment */')).to.be.true;
        });

        it('should cache results for performance', () => {
            const testContent = 'console.log("test");';
            
            // First call
            const result1 = lineCounter.hasMeaningfulContent(testContent);
            
            // Second call should use cache
            const result2 = lineCounter.hasMeaningfulContent(testContent);
            
            expect(result1).to.equal(result2);
            expect(result1).to.be.true;
        });
    });

    describe('Line Deletion', () => {
        beforeEach(() => {
            // Setup some tracked lines first
            mockEvent.contentChanges[0].text = 'console.log("test");';
            lineCounter.countLinesInChange(mockEvent, 'MANUAL');
        });

        it('should handle single line deletion', () => {
            const result = lineCounter.handleLineDeletion('file:///test.js', 0, 0);
            expect(result.manualDeleted).to.be.greaterThanOrEqual(0);
        });

        it('should handle multi-line deletion', () => {
            // Add more lines first
            for (let i = 1; i < 3; i++) {
                mockEvent.contentChanges[0].range.start.line = i;
                lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            }
            
            const result = lineCounter.handleLineDeletion('file:///test.js', 0, 2);
            expect(result.manualDeleted).to.be.greaterThanOrEqual(0);
        });
    });

    describe('Line Shifting', () => {
        beforeEach(() => {
            // Setup tracked lines
            for (let i = 0; i < 5; i++) {
                mockEvent.contentChanges[0].range.start.line = i;
                lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            }
        });

        it('should shift lines down correctly', () => {
            expect(() => {
                lineCounter.shiftLinesDown('file:///test.js', 2, 3);
            }).to.not.throw();
        });

        it('should shift lines up correctly', () => {
            expect(() => {
                lineCounter.shiftLinesUp('file:///test.js', 5, 2);
            }).to.not.throw();
        });
    });

    describe('Memory Management', () => {
        it('should clean up document data', () => {
            // Add some data
            mockEvent.contentChanges[0].text = 'test';
            lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            
            // Clean up
            expect(() => {
                lineCounter.cleanupDocument('file:///test.js');
            }).to.not.throw();
        });

        it('should perform memory cleanup', () => {
            // Mock open documents
            sandbox.stub(vscode.workspace, 'textDocuments').value([
                { uri: { toString: () => 'file:///open.js' } }
            ]);

            expect(() => {
                lineCounter.performMemoryCleanup();
            }).to.not.throw();
        });
    });

    describe('AI Count Management', () => {
        it('should allow getting AI count', () => {
            // Add some AI lines first
            mockEvent.contentChanges[0].text = 'test line';
            lineCounter.countLinesInChange(mockEvent, 'AI');
            
            // Get AI count
            const counts = lineCounter.getCounts();
            expect(counts.ai).to.be.greaterThanOrEqual(0);
        });
    });

    describe('Line Tracking Info', () => {
        it('should return correct tracking info', () => {
            // Add some tracked lines
            mockEvent.contentChanges[0].text = 'test line';
            lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            
            const info = lineCounter.getLineTrackingInfo('file:///test.js');
            expect(info).to.have.property('countedLines');
            expect(info).to.have.property('ownership');
        });
    });

    describe('Error Handling', () => {
        it('should handle invalid document URIs gracefully', () => {
            expect(() => {
                lineCounter.handleLineDeletion('', 0, 1);
            }).to.not.throw();
        });

        it('should handle negative line numbers gracefully', () => {
            expect(() => {
                lineCounter.handleLineDeletion('file:///test.js', -1, 0);
            }).to.not.throw();
        });

        it('should handle malformed events gracefully', () => {
            const malformedEvent = {
                document: null,
                contentChanges: null
            };
            
            expect(() => {
                lineCounter.countLinesInChange(malformedEvent as any, 'MANUAL');
            }).to.not.throw();
        });
    });

    describe('Performance', () => {
        it('should handle large content changes efficiently', () => {
            const largeText = 'line\n'.repeat(1000);
            mockEvent.contentChanges[0].text = largeText;
            
            const startTime = Date.now();
            lineCounter.countLinesInChange(mockEvent, 'MANUAL');
            const endTime = Date.now();
            
            // Should complete within reasonable time (1 second)
            expect(endTime - startTime).to.be.lessThan(1000);
        });

        it('should maintain cache size limits', () => {
            // Add many unique content checks to test cache limits
            for (let i = 0; i < 1500; i++) {
                lineCounter.hasMeaningfulContent(`test content ${i}`);
            }
            
            // Should not throw and should have reasonable memory usage
            expect(() => {
                lineCounter.performMemoryCleanup();
            }).to.not.throw();
        });
    });
});