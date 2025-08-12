import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';
import * as vscode from 'vscode';
import { AIDetector } from '../../modules/AIDetector';

describe('AIDetector', () => {
    let aiDetector: AIDetector;
    let sandbox: sinon.SinonSandbox;
    let mockEvent: any;
    let mockClipboard: sinon.SinonStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        aiDetector = new AIDetector();

        // Mock clipboard
        mockClipboard = sandbox.stub(vscode.env.clipboard, 'readText');
        mockClipboard.resolves('clipboard content');

        // Mock document
        const mockDocument = {
            uri: { toString: () => 'file:///test.js' },
            lineCount: 10,
            getText: () => 'test content'
        };

        // Mock event
        mockEvent = {
            document: mockDocument,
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
        it('should initialize with default values', () => {
            expect(aiDetector).to.be.instanceOf(AIDetector);
        });
    });

    describe('detectAIBehavior', () => {
        it('should detect manual typing correctly', async () => {
            mockEvent.contentChanges[0].text = 'x'; // Single character
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result).to.have.property('isAI');
            expect(result).to.have.property('confidence');
            expect(result).to.have.property('reason');
            expect(result).to.have.property('changeSize');
            expect(result).to.have.property('speed');
        });

        it('should detect AI generation patterns', async () => {
            // Large multi-line insertion typical of AI
            mockEvent.contentChanges[0].text = `
function calculateTotal(items) {
    let total = 0;
    for (const item of items) {
        total += item.price * item.quantity;
    }
    return total;
}

function validateEmail(email) {
    const regex = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
    return regex.test(email);
}
            `.trim();

            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.isAI).to.be.true;
            expect(result.confidence).to.be.greaterThan(70);
        });

        it('should detect fast typing speed as AI', async () => {
            // Simulate very fast insertion (would be caught by speed detection)
            mockEvent.contentChanges[0].text = 'const x = 1;\nconst y = 2;\nconst z = 3;';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            // Speed should be very low (indicating fast insertion)
            expect(result.speed).to.be.lessThan(1);
        });

        it('should handle clipboard paste detection', async () => {
            const clipboardText = 'console.log("from clipboard");';
            mockClipboard.resolves(clipboardText);
            mockEvent.contentChanges[0].text = clipboardText;
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            // Should detect as manual paste, not AI
            expect(result.isAI).to.be.false;
            expect(result.reason).to.include('clipboard');
        });

        it('should handle multi-line code patterns', async () => {
            mockEvent.contentChanges[0].text = `
class Calculator {
    constructor() {
        this.result = 0;
    }
    
    add(value) {
        this.result += value;
        return this;
    }
    
    multiply(value) {
        this.result *= value;
        return this;
    }
}`;

            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.changeSize).to.be.greaterThan(100);
            expect(result.confidence).to.be.greaterThan(0);
        });
    });

    describe('Speed Calculation', () => {
        it('should calculate typing speed correctly', async () => {
            // First change to establish baseline
            await aiDetector.detectAIBehavior(mockEvent);
            
            // Wait a bit (simulated)
            const clock = sandbox.useFakeTimers();
            clock.tick(1000); // 1 second
            
            // Second change
            mockEvent.contentChanges[0].text = 'another line';
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.speed).to.be.a('number');
            expect(result.speed).to.be.greaterThanOrEqual(0);
            
            clock.restore();
        });

        it('should handle very fast typing as AI indicator', async () => {
            // Simulate instantaneous large insertion
            mockEvent.contentChanges[0].text = 'function test() {\n    return "instant";\n}';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.speed).to.be.lessThan(3); // Below human typing threshold
        });
    });

    describe('Pattern Detection', () => {
        it('should recognize AI code patterns', async () => {
            // Typical AI-generated code with comments
            mockEvent.contentChanges[0].text = `
// Function to calculate the factorial of a number
function factorial(n) {
    if (n <= 1) {
        return 1;
    }
    return n * factorial(n - 1);
}

// Function to check if a number is prime
function isPrime(num) {
    if (num <= 1) return false;
    if (num <= 3) return true;
    if (num % 2 === 0 || num % 3 === 0) return false;
    
    for (let i = 5; i * i <= num; i += 6) {
        if (num % i === 0 || num % (i + 2) === 0) {
            return false;
        }
    }
    return true;
}`;

            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.confidence).to.be.greaterThan(80);
        });

        it('should recognize manual typing patterns', async () => {
            mockEvent.contentChanges[0].text = 'x';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.isAI).to.be.false;
        });

        it('should handle code with syntax errors (manual typing)', async () => {
            mockEvent.contentChanges[0].text = 'consol.lg("test"'; // Typo and missing closing
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            // Syntax errors suggest manual typing
            expect(result.confidence).to.be.lessThan(90);
        });
    });

    describe('Context Analysis', () => {
        it('should build context from multiple changes', async () => {
            // First change
            await aiDetector.detectAIBehavior(mockEvent);
            
            // Second change
            mockEvent.contentChanges[0].text = 'another line';
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result).to.have.property('confidence');
        });

        it('should adapt to coding patterns over time', async () => {
            // Simulate several manual changes
            for (let i = 0; i < 5; i++) {
                mockEvent.contentChanges[0].text = `char${i}`;
                await aiDetector.detectAIBehavior(mockEvent);
            }
            
            // Next change should benefit from context
            mockEvent.contentChanges[0].text = 'y';
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.isAI).to.be.false;
        });
    });

    describe('Clipboard Verification', () => {
        it('should correctly identify clipboard paste', async () => {
            const clipboardContent = 'function test() { return true; }';
            mockClipboard.resolves(clipboardContent);
            mockEvent.contentChanges[0].text = clipboardContent;
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.isAI).to.be.false;
            expect(result.reason).to.include('Manual paste');
        });

        it('should handle clipboard read errors gracefully', async () => {
            mockClipboard.rejects(new Error('Clipboard access denied'));
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            // Should not throw and should still provide a result
            expect(result).to.have.property('isAI');
        });

        it('should handle partial clipboard matches', async () => {
            mockClipboard.resolves('partial content here');
            mockEvent.contentChanges[0].text = 'partial content modified';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            // Should recognize similarity but not exact match
            expect(result).to.have.property('confidence');
        });
    });

    describe('Performance Tests', () => {
        it('should handle large text changes efficiently', async () => {
            const largeText = 'line of code\n'.repeat(1000);
            mockEvent.contentChanges[0].text = largeText;
            
            const startTime = Date.now();
            const result = await aiDetector.detectAIBehavior(mockEvent);
            const endTime = Date.now();
            
            expect(endTime - startTime).to.be.lessThan(1000); // Should complete within 1 second
            expect(result).to.have.property('isAI');
        });

        it('should maintain performance with many context entries', async () => {
            // Build up large context history
            for (let i = 0; i < 150; i++) {
                mockEvent.contentChanges[0].text = `test content ${i}`;
                await aiDetector.detectAIBehavior(mockEvent);
            }
            
            // Should still perform well
            const startTime = Date.now();
            const result = await aiDetector.detectAIBehavior(mockEvent);
            const endTime = Date.now();
            
            expect(endTime - startTime).to.be.lessThan(500);
            expect(result).to.have.property('isAI');
        });
    });

    describe('Edge Cases', () => {
        it('should handle empty text changes', async () => {
            mockEvent.contentChanges[0].text = '';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.changeSize).to.equal(0);
            expect(result.isAI).to.be.false;
        });

        it('should handle null/undefined text', async () => {
            mockEvent.contentChanges[0].text = null;
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result).to.have.property('isAI');
        });

        it('should handle malformed events', async () => {
            mockEvent.contentChanges = null;
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result).to.have.property('isAI');
        });

        it('should handle very long single lines', async () => {
            mockEvent.contentChanges[0].text = 'x'.repeat(10000);
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.changeSize).to.equal(10000);
        });
    });

    describe('Confidence Scoring', () => {
        it('should provide confidence scores within valid range', async () => {
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.confidence).to.be.at.least(0);
            expect(result.confidence).to.be.at.most(100);
        });

        it('should have higher confidence for clear AI patterns', async () => {
            mockEvent.contentChanges[0].text = `
// This is a comprehensive solution
function quickSort(arr) {
    if (arr.length <= 1) {
        return arr;
    }
    
    const pivot = arr[Math.floor(arr.length / 2)];
    const left = arr.filter(x => x < pivot);
    const middle = arr.filter(x => x === pivot);
    const right = arr.filter(x => x > pivot);
    
    return [...quickSort(left), ...middle, ...quickSort(right)];
}`;

            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.confidence).to.be.greaterThan(85);
        });

        it('should have lower confidence for ambiguous cases', async () => {
            mockEvent.contentChanges[0].text = 'let x = 5;';
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.confidence).to.be.lessThan(95);
        });
    });

    describe('Adaptive Learning', () => {
        it('should adjust thresholds based on patterns', async () => {
            // Simulate consistent manual typing
            for (let i = 0; i < 10; i++) {
                mockEvent.contentChanges[0].text = String.fromCharCode(97 + i); // a, b, c, etc.
                await aiDetector.detectAIBehavior(mockEvent);
            }
            
            // Should adapt to recognize manual patterns
            mockEvent.contentChanges[0].text = 'k';
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.isAI).to.be.false;
        });
    });

    describe('Multiple Content Changes', () => {
        it('should handle multiple simultaneous changes', async () => {
            mockEvent.contentChanges = [
                {
                    text: 'first change',
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                    rangeLength: 0
                },
                {
                    text: 'second change',
                    range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
                    rangeLength: 0
                }
            ];
            
            const result = await aiDetector.detectAIBehavior(mockEvent);
            
            expect(result.changeSize).to.be.greaterThan(20);
        });
    });
});