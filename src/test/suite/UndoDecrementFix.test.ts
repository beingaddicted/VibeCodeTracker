import { expect } from 'chai';
import { describe, it, beforeEach } from 'mocha';
import * as vscode from 'vscode';
import { LineCounter } from '../../modules/LineCounter';

describe('Undo Decrement Fix Tests', () => {
    let lineCounter: LineCounter;
    let mockDocument: vscode.TextDocument;

    beforeEach(() => {
        lineCounter = new LineCounter('test-session-id');
        
        // Create mock document
        mockDocument = {
            uri: { toString: () => 'test://test.ts' },
            lineCount: 5,
            lineAt: (line: number) => {
                const lines = [
                    { text: 'function test() {', range: {} as any },
                    { text: '  console.log("hello");', range: {} as any },
                    { text: '  return 42;', range: {} as any },
                    { text: '}', range: {} as any },
                    { text: '', range: {} as any }
                ];
                return lines[line] || { text: '', range: {} as any };
            },
            getText: () => 'function test() {\n  console.log("hello");\n  return 42;\n}\n'
        } as any;
    });

    it('should skip fallback matching during undo operations', async () => {
        const documentUri = mockDocument.uri.toString();
        
        // Setup: Add some AI lines to track
        lineCounter.incrementAILines(3);
        
        // Simulate tracked lines (AI-generated content)
        const trackedLines = new Set([1, 2, 3]);
        const ownership = new Map();
        const content = new Map();
        
        ownership.set(1, { owner: 'ai', timestamp: Date.now() });
        ownership.set(2, { owner: 'ai', timestamp: Date.now() });
        ownership.set(3, { owner: 'ai', timestamp: Date.now() });
        
        content.set(1, 'console.log("AI generated");');
        content.set(2, 'let x = aiFunction();');
        content.set(3, 'return aiResult;');
        
        // Manually set the internal state
        (lineCounter as any).countedLines.set(documentUri, trackedLines);
        (lineCounter as any).documentLineOwnership.set(documentUri, ownership);
        (lineCounter as any).documentLineContent.set(documentUri, content);
        
        console.log('[Vibecoder.UndoTest] BEFORE UNDO: AI lines =', lineCounter.getCounts().ai);
        
        // Test: Call synchronizeLineTracking with undo context
        // This should NOT fallback match and should allow proper decrements
        lineCounter.synchronizeLineTracking(mockDocument, { 
            isUndo: true, 
            reason: 'test undo operation' 
        });
        
        // Wait for async processing
        await new Promise(resolve => setTimeout(resolve, 100));
        
        const finalCounts = lineCounter.getCounts();
        console.log('[Vibecoder.UndoTest] AFTER UNDO: AI lines =', finalCounts.ai);
        
        // The AI counter should have decremented because lines couldn't be matched
        // and fallback matching was skipped during undo
        expect(finalCounts.ai).to.be.lessThan(3, `Expected AI counter to decrement from 3, but got ${finalCounts.ai}`);
    });

    it('should use fallback matching for normal operations', async () => {
        const documentUri = mockDocument.uri.toString();
        
        // Setup: Add some AI lines to track  
        lineCounter.incrementAILines(2);
        
        // Simulate tracked lines that could potentially be fallback matched
        const trackedLines = new Set([1, 2]);
        const ownership = new Map();
        const content = new Map();
        
        ownership.set(1, { owner: 'ai', timestamp: Date.now() });
        ownership.set(2, { owner: 'ai', timestamp: Date.now() });
        
        content.set(1, 'console.log("hello");'); // This should match line 1 in mock document
        content.set(2, 'return 42;'); // This should match line 2 in mock document
        
        // Manually set the internal state
        (lineCounter as any).countedLines.set(documentUri, trackedLines);
        (lineCounter as any).documentLineOwnership.set(documentUri, ownership);
        (lineCounter as any).documentLineContent.set(documentUri, content);
        
        console.log('[Vibecoder.NormalTest] BEFORE SYNC: AI lines =', lineCounter.getCounts().ai);
        
        // Test: Call synchronizeLineTracking without undo context
        // This should use fallback matching to preserve lines
        lineCounter.synchronizeLineTracking(mockDocument);
        
        // Wait for async processing
        await new Promise(resolve => setTimeout(resolve, 100));
        
        const finalCounts = lineCounter.getCounts();
        console.log('[Vibecoder.NormalTest] AFTER SYNC: AI lines =', finalCounts.ai);
        
        // The AI counter should remain the same or close to it due to fallback matching
        expect(finalCounts.ai).to.be.greaterThanOrEqual(1, `Expected AI counter to be preserved via fallback matching, but got ${finalCounts.ai}`);
    });

    describe('Redo operations', () => {
        it('should increment AI counter when redo brings back AI-generated code', async () => {
            // Setup: Create a mutable mock document for this test
            const aiContent = `// AI-generated function with complex logic
function calculateOptimalPath(graph, start, end) {
    const distances = new Map();
    const visited = new Set();
    return findShortestPath(graph, start, end, distances, visited);
}`;
            const emptyContent = '';
            
            let currentContent = aiContent;
            const mutableMockDocument = {
                uri: { toString: () => 'test://redo-test.ts' },
                lineCount: 0,
                lineAt: (line: number) => {
                    const lines = currentContent.split('\n');
                    return { 
                        text: lines[line] || '', 
                        range: {} as any 
                    };
                },
                getText: () => currentContent
            } as any;
            
            // Update lineCount based on current content
            Object.defineProperty(mutableMockDocument, 'lineCount', {
                get: () => currentContent.split('\n').length
            });
            
            const documentUri = mutableMockDocument.uri.toString();
            
            // Set up initial tracked lines to simulate existing AI content
            lineCounter.incrementAILines(6); // Track 6 AI lines initially
            
            // Simulate tracked lines for the AI content
            const trackedLines = new Set([0, 1, 2, 3, 4, 5]);
            const ownership = new Map();
            const content = new Map();
            
            ownership.set(0, { owner: 'ai', timestamp: Date.now() });
            ownership.set(1, { owner: 'ai', timestamp: Date.now() });
            ownership.set(2, { owner: 'ai', timestamp: Date.now() });
            ownership.set(3, { owner: 'ai', timestamp: Date.now() });
            ownership.set(4, { owner: 'ai', timestamp: Date.now() });
            ownership.set(5, { owner: 'ai', timestamp: Date.now() });
            
            content.set(0, '// AI-generated function with complex logic');
            content.set(1, 'function calculateOptimalPath(graph, start, end) {');
            content.set(2, '    const distances = new Map();');
            content.set(3, '    const visited = new Set();');
            content.set(4, '    return findShortestPath(graph, start, end, distances, visited);');
            content.set(5, '}');
            
            // Manually set the internal state
            (lineCounter as any).countedLines.set(documentUri, trackedLines);
            (lineCounter as any).documentLineOwnership.set(documentUri, ownership);
            (lineCounter as any).documentLineContent.set(documentUri, content);
            
            const initialAICount = lineCounter.getCounts().ai;
            console.log(`[Test] Initial AI count: ${initialAICount}`);
            
            // Step 1: Simulate undo operation (remove AI content)
            currentContent = emptyContent;
            await lineCounter.synchronizeLineTracking(mutableMockDocument, { 
                isUndo: true, 
                reason: 'test undo operation' 
            });
            
            const afterUndoCount = lineCounter.getCounts().ai;
            console.log(`[Test] After undo AI count: ${afterUndoCount}`);
            
            // Verify undo worked (should be less than initial)
            expect(afterUndoCount).to.be.lessThan(initialAICount);
            
            // Step 2: Simulate redo operation (restore AI content)
            currentContent = aiContent;
            await lineCounter.synchronizeLineTracking(mutableMockDocument, { 
                reason: 'test redo operation - restoring AI content'
                // Note: No isUndo flag, allowing normal line matching
            });
            
            const afterRedoCount = lineCounter.getCounts().ai;
            console.log(`[Test] After redo AI count: ${afterRedoCount}`);
            
            // Verify redo incremented AI counter (should be higher than after undo)
            expect(afterRedoCount).to.be.greaterThan(afterUndoCount);
            
            // The count should be close to the original (allowing for line matching variations)
            expect(afterRedoCount).to.be.greaterThanOrEqual(1);
        });
    });
});
