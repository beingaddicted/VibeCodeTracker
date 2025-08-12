// Import the diff package that's already available in the project
import { diffLines, diffWords } from 'diff';

/**
 * Result of diff-based change analysis
 */
export interface DiffAnalysisResult {
    actualLinesAdded: number;
    actualLinesRemoved: number;
    actualLinesModified: number;
    totalActualChanges: number;
    isCompleteRewrite: boolean;
    changeRatio: number; // Percentage of content that actually changed (0-1)
    diffDetails: DiffChangeDetail[];
}

/**
 * Details about a specific diff change
 */
export interface DiffChangeDetail {
    type: 'added' | 'removed' | 'modified' | 'unchanged';
    lineNumber: number;
    content: string;
    originalLineNumber?: number; // For tracking line movements
}

/**
 * Configuration for diff analysis
 */
export interface DiffAnalysisConfig {
    // Threshold for considering something a "complete rewrite" (0.0 to 1.0)
    completeRewriteThreshold: number;
    
    // Whether to ignore whitespace differences
    ignoreWhitespace: boolean;
    
    // Whether to use word-level diffing for more granular analysis
    useWordDiffing: boolean;
    
    // Whether to ignore case differences
    ignoreCase?: boolean;
}

/**
 * Git-like diff algorithm implementation for detecting actual changes vs complete rewrites
 * This helps distinguish between AI completely rewriting files vs making targeted changes
 */
export class DiffBasedChangeDetector {
    private config: DiffAnalysisConfig;

    constructor(config: DiffAnalysisConfig) {
        this.config = config;
    }

    /**
     * Analyze the differences between original and new content
     * Returns detailed analysis of what actually changed
     */
    analyzeDiff(originalContent: string, newContent: string): DiffAnalysisResult {
        console.log(`[Vibecoder.DiffDetector.Debug] 🔍 STARTING DIFF ANALYSIS:
        📄 Original: ${originalContent.length} chars, ${originalContent.split('\n').length} lines
        📄 New: ${newContent.length} chars, ${newContent.split('\n').length} lines
        🔍 Contents equal: ${originalContent === newContent}`);
        
        // Use the diff library to compute line-based differences
        const changes = diffLines(originalContent, newContent, {
            ignoreWhitespace: this.config.ignoreWhitespace
        });

        console.log(`[Vibecoder.DiffDetector.Debug] 📊 DIFF LIBRARY RESULTS: Found ${changes.length} change blocks`);

        let actualLinesAdded = 0;
        let actualLinesRemoved = 0;
        let actualLinesModified = 0;
        let currentLineNumber = 1;
        const diffDetails: DiffChangeDetail[] = [];

        // Analyze each change
        for (let idx = 0; idx < changes.length; idx++) {
            const change = changes[idx];
            // Fix: Properly count lines regardless of trailing newline
            const lines = change.value.split('\n');
            let lineCount: number;
            
            // Debug: Show the old vs new counting logic
            const oldLogic = lines.length - 1;
            
            // If the content is empty or just a newline, count as 0 lines
            if (change.value === '' || change.value === '\n') {
                lineCount = 0;
            } else {
                // Count actual content lines, ignoring empty carriage return fragments
                // Remove empty lines and carriage-return-only lines that don't represent actual content
                const contentLines = lines.filter(line => line !== '' && line !== '\r');
                lineCount = contentLines.length;
                
                // Special case: if we have exactly one content line and the change doesn't end with newline,
                // and the first element was just a carriage return, count as 1 line
                if (lines.length === 2 && lines[0] === '\r' && lines[1] !== '') {
                    lineCount = 1;
                }
            }
            
            if (lineCount !== oldLogic && change.value !== '' && change.value !== '\n') {
                console.log(`[Vibecoder.DiffDetector.Fix] 🔧 LINE COUNT CORRECTION: Old logic=${oldLogic}, New logic=${lineCount}, Lines=[${lines.map(l => JSON.stringify(l)).join(', ')}]`);
            }
            
            console.log(`[Vibecoder.DiffDetector.Debug] 📋 Change ${idx}: Type=${change.added ? 'ADDED' : change.removed ? 'REMOVED' : 'UNCHANGED'}, Lines=${lineCount}, Content="${change.value.substring(0, 50)}${change.value.length > 50 ? '...' : ''}"`);
            
            if (change.added) {
                actualLinesAdded += lineCount;
                console.log(`[Vibecoder.DiffDetector.Debug] ➕ ADDING ${lineCount} lines to count`);
                for (let i = 0; i < lineCount; i++) {
                    diffDetails.push({
                        type: 'added',
                        lineNumber: currentLineNumber + i,
                        content: change.value.split('\n')[i] || ''
                    });
                }
                currentLineNumber += lineCount;
            } else if (change.removed) {
                actualLinesRemoved += lineCount;
                console.log(`[Vibecoder.DiffDetector.Debug] ➖ REMOVING ${lineCount} lines from count`);
                for (let i = 0; i < lineCount; i++) {
                    diffDetails.push({
                        type: 'removed',
                        lineNumber: currentLineNumber,
                        content: change.value.split('\n')[i] || ''
                    });
                }
                // Don't increment line number for removed lines
            } else {
                // Unchanged content
                console.log(`[Vibecoder.DiffDetector.Debug] ⚪ ${lineCount} unchanged lines`);
                for (let i = 0; i < lineCount; i++) {
                    diffDetails.push({
                        type: 'unchanged',
                        lineNumber: currentLineNumber + i,
                        content: change.value.split('\n')[i] || ''
                    });
                }
                currentLineNumber += lineCount;
            }
        }

        // Calculate additional metrics
        const totalOriginalLines = originalContent.split('\n').length;
        const totalNewLines = newContent.split('\n').length;
        const totalActualChanges = actualLinesAdded + actualLinesRemoved;
        
        // Calculate change ratio (how much of the content actually changed)
        const maxLines = Math.max(totalOriginalLines, totalNewLines);
        const changeRatio = maxLines > 0 ? totalActualChanges / maxLines : 0;
        
        // Determine if this is a complete rewrite
        const isCompleteRewrite = changeRatio >= this.config.completeRewriteThreshold;

        // Enhanced analysis with word-level diffing if enabled
        if (this.config.useWordDiffing && !isCompleteRewrite) {
            actualLinesModified = this.analyzeWordLevelChanges(originalContent, newContent);
        }

        const result = {
            actualLinesAdded,
            actualLinesRemoved,
            actualLinesModified,
            totalActualChanges: totalActualChanges + actualLinesModified,
            isCompleteRewrite,
            changeRatio,
            diffDetails
        };
        
        console.log(`[Vibecoder.DiffDetector.Info] ✅ DIFF ANALYSIS COMPLETE:
        ➕ Added: ${actualLinesAdded} lines
        ➖ Removed: ${actualLinesRemoved} lines
        🔄 Modified: ${actualLinesModified} lines
        📊 Total changes: ${result.totalActualChanges}
        📈 Change ratio: ${(changeRatio * 100).toFixed(1)}%
        🎯 Complete rewrite: ${isCompleteRewrite}`);
        
        return result;
    }

    /**
     * Perform word-level analysis to detect modified lines
     */
    private analyzeWordLevelChanges(originalContent: string, newContent: string): number {
        const wordChanges = diffWords(originalContent, newContent);
        
        let addedWords = 0;
        let removedWords = 0;

        for (const change of wordChanges) {
            const wordCount = change.value.trim().split(/\s+/).length;
            
            if (change.added) {
                addedWords += wordCount;
            } else if (change.removed) {
                removedWords += wordCount;
            }
        }

        // Estimate modified lines based on word changes
        // This is a heuristic - assume average of 5 words per line
        const estimatedModifiedLines = Math.min(addedWords, removedWords) / 5;
        return Math.round(estimatedModifiedLines);
    }

    /**
     * Get a human-readable summary of the diff analysis
     */
    getDiffSummary(result: DiffAnalysisResult): string {
        const parts: string[] = [];
        
        if (result.actualLinesAdded > 0) {
            parts.push(`+${result.actualLinesAdded} added`);
        }
        
        if (result.actualLinesRemoved > 0) {
            parts.push(`-${result.actualLinesRemoved} removed`);
        }
        
        if (result.actualLinesModified > 0) {
            parts.push(`~${result.actualLinesModified} modified`);
        }

        const summary = parts.length > 0 ? parts.join(', ') : 'no changes';
        const rewriteStatus = result.isCompleteRewrite ? ' (complete rewrite)' : '';
        const changePercent = Math.round(result.changeRatio * 100);
        
        return `${summary} (${changePercent}% changed)${rewriteStatus}`;
    }

    /**
     * Recommend whether to use traditional line counting or diff-based counting
     * based on the analysis results
     */
    shouldUseDiffBasedCounting(result: DiffAnalysisResult): boolean {
        // Use diff-based counting if it's a complete rewrite or if there's a significant
        // difference between total lines and actual changes
        return result.isCompleteRewrite || result.changeRatio > 0.3;
    }

    /**
     * Update configuration
     */
    updateConfig(newConfig: Partial<DiffAnalysisConfig>): void {
        this.config = { ...this.config, ...newConfig };
    }
}
