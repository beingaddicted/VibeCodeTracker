import * as vscode from 'vscode';
import { LineOwnership } from '../types';
import { DiffBasedChangeDetector, DiffAnalysisResult } from './DiffBasedChangeDetector';

export class LineCounter {
    private manualLines: number = 0;
    private aiLines: number = 0;
    private countedLines: Map<string, Set<number>> = new Map(); // Track which lines have been counted
    private documentLineOwnership: Map<string, Map<number, LineOwnership>> = new Map(); // Track line ownership
    private currentSessionId: string;
    
    // Content synchronization for handling Copilot "Keep" scenarios
    private documentLineContent: Map<string, Map<number, string>> = new Map(); // Track actual line content
    
    // Track lines that have been modified during current typing session
    private linesWithContentModifications: Map<string, Set<number>> = new Map();
    
    // Track lines that have been completely rewritten during current typing session
    private linesWithCompleteRewrites: Map<string, Set<number>> = new Map();
    
    // Store ownership information from undo operations for potential redo restoration
    private undoneOwnership: Map<string, Map<number, { ownership: LineOwnership, content: string }>> = new Map();
    
    // Regex for meaningful code content - pre-compiled for performance
    private readonly MEANINGFUL_CODE_REGEX = /[a-zA-Z0-9$_]+|[{}()\[\]<>]=?|=>|[+\-*/%!&|^~]=?|[=:;,.]|\/\/|\/\*|\*\/|["'`]/;
    private readonly CLOSING_BRACKETS_REGEX = /^[})\];]+$/;
    
    // Performance optimization: Cache for meaningful content checks with better memory management
    private meaningfulContentCache = new Map<string, boolean>();
    private readonly MAX_CACHE_SIZE = 1000;
    private readonly MAX_DOCUMENT_ENTRIES = 50; // Limit documents tracked simultaneously
    private readonly MAX_LINES_PER_DOCUMENT = 10000; // Limit lines tracked per document
    
    // Debug logging flag - can be controlled via configuration
    private readonly DEBUG_LOGGING = true; // Enabled for debugging undo counter issues
    
    // Diff-based change detector for sophisticated AI detection
    public diffDetector: DiffBasedChangeDetector;
    


    constructor(currentSessionId: string) {
        this.currentSessionId = currentSessionId;
        
        // Initialize diff-based change detector
        const config = vscode.workspace.getConfiguration('vibecodetracker');
        this.diffDetector = new DiffBasedChangeDetector({
            completeRewriteThreshold: config.get('diffRewriteThreshold', 0.6),
            ignoreWhitespace: true,
            useWordDiffing: false
        });
        
        // Set up automatic memory cleanup
        this.setupMemoryManagement();
        
        // Initialize cleanup counter
        this.cleanupCounter = 0;
    }
    
    private cleanupCounter = 0;
    private readonly CLEANUP_INTERVAL = 100; // Cleanup every 100 operations

    /**
     * Trigger cleanup periodically during operation
     */
    private triggerPeriodicCleanup(): void {
        this.cleanupCounter++;
        if (this.cleanupCounter >= this.CLEANUP_INTERVAL) {
            this.cleanupCounter = 0;
            // Use setTimeout to avoid blocking current operation
            setTimeout(() => this.performMemoryCleanup(), 0);
        }
    }
    
    /**
     * Set up automatic memory management
     */
    private setupMemoryManagement(): void {
        // Clean up when documents are closed
        vscode.workspace.onDidCloseTextDocument((document) => {
            const documentUri = document.uri.toString();
            console.log(`[VibecoderInfo.LineCounter] 🗑️ Auto-cleanup for closed document: ${documentUri}`);
            this.cleanupDocument(documentUri);
        });
        
        // Periodic memory cleanup every 5 minutes
        setInterval(() => {
            console.log('[Vibecoder.LineCounter] 🧹 Performing periodic memory cleanup');
            this.performMemoryCleanup();
        }, 5 * 60 * 1000);
    }
    
    /**
     * Count lines in a change based on mode and content - simplified logic
     */
    countLinesInChange(
        change: vscode.TextDocumentChangeEvent,
        currentMode: 'MANUAL' | 'AI',
        detectionResult?: any
    ): { manualAdded: number; aiAdded: number } {
        
        console.log(`[Vibecoder.LineCounter.Info] 🎯 COUNT LINES START: mode=${currentMode}, changes=${change.contentChanges.length}, detectionResult.isAI=${detectionResult?.isAI}, reason="${detectionResult?.reason || 'N/A'}"`);
        
        let manualAdded = 0;
        let aiAdded = 0;
        
        try {
            const documentUri = change.document.uri.toString();
            
            for (const contentChange of change.contentChanges) {
                const text = contentChange.text;
                const startLine = contentChange.range.start.line;
                
                // Skip empty text
                if (!text) continue;
                

                
                if (currentMode === 'MANUAL') {
                    // In manual mode, immediately process all lines in the pasted content
                    // Skip real-time detection for pure whitespace/newline insertions
                    const isPureWhitespace = text.trim() === '' || text === '\n' || text === '\r\n';
                    
                    if (isPureWhitespace) {
                        if (this.DEBUG_LOGGING) {
                            console.log(`[VibecoderInfo.LineCounter] Manual mode: Skipping real-time detection for pure whitespace insertion: "${text}"`);
                        }
                        continue;
                    }
                    
                    const lines = text.split('\n');
                    let processedInRealTime = false;
                    
                    // Process each line in the change
                    for (let i = 0; i < lines.length; i++) {
                        const lineNumber = startLine + i;
                        const lineContent = lines[i];
                        
                        // Skip empty lines from splitting (except meaningful ones)
                        if (i === lines.length - 1 && lineContent === '' && lines.length > 1) {
                            continue; // Empty line at end due to trailing newline
                        }
                        
                        // Get the actual line text from the document after the change
                        let actualLineText = '';
                        try {
                            actualLineText = change.document.lineAt(lineNumber).text;
                        } catch (error) {
                            // Line might not exist yet, use the content from the change
                            actualLineText = lineContent;
                        }
                        
                        const hasNewMeaningfulContent = this.hasMeaningfulContent(actualLineText);
                        
                        if (hasNewMeaningfulContent && !this.isLineCounted(documentUri, lineNumber)) {
                            // This line now has meaningful content and hasn't been counted yet
                            manualAdded++;
                            const ownershipObj: LineOwnership = {
                                owner: 'manual',
                                lastModified: Date.now(),
                                sessionId: this.currentSessionId
                            };
                            this.markLineCounted(documentUri, lineNumber, ownershipObj, actualLineText);
                            processedInRealTime = true;
                            
                            if (this.DEBUG_LOGGING) {
                                console.log(`[VibecoderInfo.LineCounter] 🎯 MANUAL: Real-time count +1 for line ${lineNumber}: "${actualLineText.substring(0, 50)}${actualLineText.length > 50 ? '...' : ''}"`);
                            }
                        }
                        
                        // Handle ownership transfers for existing lines
                        else if (hasNewMeaningfulContent && this.isLineCounted(documentUri, lineNumber)) {
                            const currentOwnership = this.getLineOwnership(documentUri, lineNumber);
                            if (currentOwnership?.owner === 'ai' && contentChange.rangeLength > 0) {
                                const isCompleteRewrite = this.isCompleteLineRewrite(contentChange, change.document);
                                const isSignificantEdit = this.isSignificantEdit(contentChange);
                                
                                if (isCompleteRewrite) {
                                    // Complete rewrite: Transfer ownership
                                    const updatedOwnership: LineOwnership = {
                                        ...currentOwnership,
                                        owner: 'manual',
                                        lastModified: Date.now()
                                    };
                                    this.setLineOwnership(documentUri, lineNumber, updatedOwnership);
                                    this.aiLines = Math.max(0, this.aiLines - 1);
                                    manualAdded++;
                                    processedInRealTime = true;
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] 🔄 MANUAL: Ownership transfer AI→Manual for line ${lineNumber} (complete rewrite)`);
                                    }
                                } else if (isSignificantEdit) {
                                    // Significant edit (4+ characters): Increment manual counter but keep AI ownership
                                    manualAdded++;
                                    processedInRealTime = true;
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] 🔄 MANUAL: Significant edit on AI line ${lineNumber} (4+ characters changed, AI ownership preserved)`);
                                    }
                                } else {
                                    // Minor modification: Only increment manual
                                    manualAdded++;
                                    processedInRealTime = true;
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] ➕ MANUAL: Partial modification +1 for line ${lineNumber} (AI ownership preserved)`);
                                    }
                                }
                            }
                        }
                    }
                    
                    if (processedInRealTime) {
                        if (this.DEBUG_LOGGING) {
                            console.log(`[VibecoderInfo.LineCounter] Manual mode: Processed ${manualAdded} lines in real-time, skipping fallback processing`);
                        }
                        continue; // Skip the fallback processing below
                    }
                    
                    if (this.DEBUG_LOGGING) {
                        console.log(`[VibecoderInfo.LineCounter] Manual mode: No lines processed in real-time, falling back to standard processing`);
                    }
                }
                
                // Split text into lines for proper counting
                const lines = text.split('\n');
                
                // Process each line
                lines.forEach((line, index) => {
                    try {
                        const lineNumber = startLine + index;
                        
                        // Skip empty lines from splitting, except for the first line which might have content
                        if (index === lines.length - 1 && line === '' && lines.length > 1) {
                            // This is an empty line at the end due to trailing newline
                            return;
                        }
                        
                        // For copy-paste operations in manual mode, handle existing line modifications
                        if (currentMode === 'MANUAL' && this.isLineCounted(documentUri, lineNumber)) {
                            if (this.DEBUG_LOGGING) {
                                console.log(`[VibecoderInfo.LineCounter] Manual mode: Line ${lineNumber} already counted, checking for modification`);
                            }
                            // Only transfer ownership if there was substantial manual edit
                            // This prevents false transfers on trivial changes like newlines, tabs, or small formatting edits
                            const currentOwnership = this.getLineOwnership(documentUri, lineNumber);
                            const isSubstantialEdit = this.isSubstantialManualEdit(contentChange, change.document);
                            

                            
                            if (currentOwnership?.owner === 'ai' && isSubstantialEdit) {
                                // Mark line as modified for substantial content changes
                                const isCompleteRewrite = this.isCompleteLineRewrite(contentChange, change.document);
                                const isSignificantEdit = this.isSignificantEdit(contentChange);
                                this.markLineAsModified(documentUri, lineNumber, isCompleteRewrite);
                                
                                if (isCompleteRewrite) {
                                    // Complete rewrite: Transfer ownership from AI to manual
                                    const updatedOwnership: LineOwnership = {
                                        ...currentOwnership,
                                        owner: 'manual',
                                        lastModified: Date.now()
                                    };
                                    this.setLineOwnership(documentUri, lineNumber, updatedOwnership);
                                    
                                    // Transfer the count as well
                                    this.aiLines = Math.max(0, this.aiLines - 1);
                                    this.manualLines++;
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] 🔄 OWNERSHIP TRANSFER: AI→Manual for line ${lineNumber} (complete rewrite)`);
                                    }
                                } else if (isSignificantEdit) {
                                    // Significant edit: Increment manual counter but keep AI ownership
                                    this.manualLines++;
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] ➕ MANUAL: Significant edit on AI line ${lineNumber} (4+ characters, AI ownership preserved)`);
                                    }
                                } else {
                                    // Minor edit: Just mark as modified, no counter changes
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] 📝 MINOR EDIT: AI line ${lineNumber} modified (< 4 characters, no counter change)`);
                                    }
                                }
                                
                                // Always log this critical manual counter increment

                                console.trace('[Vibecoder.LineCounter.Debug] 📍 STACK TRACE for ownership transfer:');
                                

                            } else if (this.DEBUG_LOGGING) {
                                const isSubstantial = this.isSubstantialManualEdit(contentChange, change.document);
                                console.log(`[Vibecoder.LineCounter] No ownership transfer: currentOwnership=${currentOwnership?.owner || 'none'}, isSubstantialEdit=${isSubstantial}`);
                            }
                            return;
                        }
                        
                        // Skip if line is already counted (avoid double counting in AI mode)
                        if (currentMode === 'AI' && this.isLineCounted(documentUri, lineNumber)) {
                            console.log(`[Vibecoder.LineCounter.DoubleCountPrevention] 🚫 PREVENTED DOUBLE COUNT: Line ${lineNumber} already marked as AI-owned, skipping in traditional counting`);
                            return;
                        }
                        
                        // Check if line has meaningful content
                        if (this.hasMeaningfulContent(line)) {
                            // Use AI detection result if available, otherwise fall back to current mode
                            const isAIGenerated = detectionResult ? detectionResult.isAI : (currentMode === 'AI');
                            const ownership = isAIGenerated ? 'ai' : 'manual';
                            
                            if (isAIGenerated) {
                                aiAdded++;
                                if (this.DEBUG_LOGGING) {
                                    console.log(`[VibecoderInfo.LineCounter] AI detected: +1 line (line ${lineNumber}: "${line.substring(0, 30)}...")`);
                                    console.log(`[Vibecoder.LineCounter.Debug] 🤖 AI ATTRIBUTION: detectionResult.isAI=${detectionResult?.isAI}, mode=${currentMode}, reason="${detectionResult?.reason || 'N/A'}"`);
                                }
                                console.log(`[Vibecoder.ChangeProcessor.Debug] 🆕 AI LINE ADDED: Line ${lineNumber} marked as AI-owned: "${line}"`);
                            
                            } else {
                                manualAdded++;
                                if (this.DEBUG_LOGGING) {
                                    console.log(`[VibecoderInfo.LineCounter] Manual detected: +1 line (line ${lineNumber}: "${line.substring(0, 30)}...")`);
                                    console.log(`[Vibecoder.LineCounter.Debug] 🧑 MANUAL ATTRIBUTION: detectionResult.isAI=${detectionResult?.isAI}, mode=${currentMode}, reason="${detectionResult?.reason || 'N/A'}"`);
                                }
                            }
                            
                            // Mark line as counted with ownership (centralizing ownership management)
                            const ownershipObj: LineOwnership = {
                                owner: ownership,
                                lastModified: Date.now(),
                                sessionId: this.currentSessionId
                            };
                                        this.markLineCounted(documentUri, lineNumber, ownershipObj, line);
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 📝 INSERTION: Line ${lineNumber} marked as ${ownership} with content: "${line}"`);
            }
            
            // Trigger periodic cleanup
            this.triggerPeriodicCleanup();
                        }
                    } catch (lineError) {
                        console.error(`[LineCounter] Error processing line ${startLine + index}:`, lineError);
                    }
                });
            }
            
            // Update internal counters
            if (manualAdded > 0) {
                const oldManualCount = this.manualLines;
                this.manualLines += manualAdded;
                console.log(`[Vibecoder.LineCounter.Debug] 🔴 MANUAL COUNTER INCREMENTED (batch add): ${oldManualCount} → ${this.manualLines} (+${manualAdded})`);
                console.trace('[Vibecoder.LineCounter.Debug] 📍 STACK TRACE for batch manual add:');
            }
            this.aiLines += aiAdded;
            
            if (this.DEBUG_LOGGING && (manualAdded > 0 || aiAdded > 0)) {
                console.log(`[VibecoderInfo.LineCounter] Total added - Manual: ${manualAdded}, AI: ${aiAdded}`);
                console.log(`[VibecoderInfo.LineCounter] Current totals - Manual: ${this.manualLines}, AI: ${this.aiLines}`);
            }
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error in countLinesInChange:', error);
        }
        
        console.log(`[Vibecoder.LineCounter.Info] ✅ COUNT LINES RESULT: manual=${manualAdded}, ai=${aiAdded}, total lines now: manual=${this.manualLines}, ai=${this.aiLines}`);
        
        return { manualAdded, aiAdded };
    }

    /**
     * Enhanced meaningful content detection with better edge case handling
     */
    hasMeaningfulContent(lineText: string): boolean {
        // Input validation
        if (typeof lineText !== 'string') {
            console.warn('[Vibecoder.LineCounter] Invalid lineText type:', typeof lineText);
            return false;
        }
        
        // Check cache first for performance
        if (this.meaningfulContentCache.has(lineText)) {
            const cachedResult = this.meaningfulContentCache.get(lineText)!;
            if (this.DEBUG_LOGGING) {
                console.log(`[VibecoderInfo.LineCounter] hasMeaningfulContent cached: "${lineText}" → ${cachedResult}`);
            }
            return cachedResult;
        }
        
        let result = false;
        
        try {
            // Enhanced empty/whitespace detection
            if (!lineText || lineText.trim() === '') {
                result = false;
                if (this.DEBUG_LOGGING) {
                    console.log(`[VibecoderInfo.LineCounter] hasMeaningfulContent: Empty/whitespace line → ${result}`);
                }
            } else {
                const trimmed = lineText.trim();
                result = this.analyzeMeaningfulContent(trimmed);
                if (this.DEBUG_LOGGING) {
                    console.log(`[VibecoderInfo.LineCounter] hasMeaningfulContent: "${trimmed}" (length: ${trimmed.length}) → ${result}`);
                }
            }
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error in hasMeaningfulContent:', error);
            result = false;
        }
        
        // Cache management with improved eviction
        this.cacheResult(lineText, result);
        
        return result;
    }

    /**
     * Analyze if content is meaningful (separated for better testing)
     */
    private analyzeMeaningfulContent(trimmed: string): boolean {
        // Edge case: Very long lines might be generated content
        if (trimmed.length > 500) {
            console.warn('[Vibecoder.LineCounter] Suspiciously long line detected:', trimmed.length);
        }
        
        // Enhanced comment detection
        if (this.isNonMeaningfulComment(trimmed)) {
            return false;
        }
        
        // Enhanced bracket/delimiter detection
        if (this.isOnlyDelimiters(trimmed)) {
            return false;
        }
        
        // Skip template/placeholder content
        if (this.isTemplatePlaceholder(trimmed)) {
            return false;
        }
        
        // Skip auto-generated content markers
        if (this.isAutoGeneratedMarker(trimmed)) {
            return false;
        }
        
        // Enhanced meaningful code detection
        return this.hasActualCodeContent(trimmed);
    }

    /**
     * Enhanced comment detection
     */
    private isNonMeaningfulComment(text: string): boolean {
        // Short comments that are just markers
        if (text.startsWith('//') && text.length < 5) return true;
        if (text.startsWith('/*') && text.endsWith('*/') && text.length < 8) return true;
        
        // Common placeholder comments
        const placeholderComments = [
            /^\/\/\s*TODO\s*$/i,
            /^\/\/\s*FIXME\s*$/i,
            /^\/\/\s*NOTE\s*$/i,
            /^\/\/\s*$/, // Empty comment
            /^\/\*\s*\*\/$/,  // Empty block comment
        ];
        
        return placeholderComments.some(pattern => pattern.test(text));
    }

    /**
     * Enhanced delimiter-only detection
     */
    private isOnlyDelimiters(text: string): boolean {
        // Original regex plus more edge cases
        if (this.CLOSING_BRACKETS_REGEX.test(text)) return true;
        
        // Additional delimiter patterns
        const delimiterPatterns = [
            /^[\s\}\)\];,]*$/,      // Closing brackets, semicolons, commas
            /^[\s\{]*$/,            // Only opening braces
            /^[\s\(\[]*$/,          // Only opening brackets
            /^[\s\.\.\.\s]*$/,      // Spread operator only
            /^[\s\-\-\-\+\s]*$/,    // Dashes/plus signs only
        ];
        
        return delimiterPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Detect template placeholders
     */
    private isTemplatePlaceholder(text: string): boolean {
        const placeholderPatterns = [
            /^\{\{\s*\w+\s*\}\}$/,           // {{placeholder}}
            /^\$\{\s*\w+\s*\}$/,             // ${placeholder}
            /^<\s*\w+\s*>$/,                 // <placeholder>
            /^\[\s*\w+\s*\]$/,               // [placeholder]
            /^_+$/,                          // Underscores only
            /^\.+$/,                         // Dots only
            /^(Lorem|Ipsum|Dolor)/i,         // Lorem ipsum text
        ];
        
        return placeholderPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Detect auto-generated content markers
     */
    private isAutoGeneratedMarker(text: string): boolean {
        const autoGenPatterns = [
            /generated by/i,
            /auto-generated/i,
            /do not edit/i,
            /automatically created/i,
            /generated on \d{4}-\d{2}-\d{2}/i,
            /generated at \d{2}:\d{2}/i,
        ];
        
        return autoGenPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Enhanced code content detection
     */
    private hasActualCodeContent(text: string): boolean {
        // Original regex check
        if (!this.MEANINGFUL_CODE_REGEX.test(text)) return false;
        
        // For short lines, be more permissive with common code patterns
        if (text.length <= 15) {
            // Check for common code patterns that should always be considered meaningful
            const shortCodePatterns = [
                /\w+\s*\(/,                    // Function calls: foo(
                /\w+\s*=/,                     // Assignments: x =
                /^(if|for|while|do|switch)\b/i, // Control structures
                /^(return|throw|break|continue)\b/i, // Control statements
                /^(import|export|from)\b/i,    // Module statements
                /^(const|let|var)\s+\w/i,      // Variable declarations
                /^(function|class|interface)\b/i, // Declarations
                /^\w+\.\w+/,                   // Property access: obj.prop
                /^\w+\[/,                      // Array access: arr[
                /^[{}\[\]()]/,                 // Structural characters
                /[+\-*/=%&|^<>!]/,             // Operators
                /[;:,]/,                       // Punctuation
                /^#\w+/,                       // Preprocessor directives
                /^@\w+/,                       // Decorators/annotations
                /^\w+\d*$/,                    // Simple identifiers/variables: line1, test, varName
            ];
            
            const hasCodePattern = shortCodePatterns.some(pattern => pattern.test(text));
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] Short line "${text}" code pattern check: ${hasCodePattern}`);
            }
            
            return hasCodePattern;
        }
        
        // For longer lines, additional positive indicators
        const codeIndicators = [
            /\w+\s*\(/,                    // Function calls
            /\w+\s*=/,                     // Assignments
            /\bif\b|\bfor\b|\bwhile\b/,    // Control structures
            /\breturn\b|\bthrow\b/,        // Return/throw statements
            /\bimport\b|\bexport\b/,       // Import/export
            /\bconst\b|\blet\b|\bvar\b/,   // Variable declarations
            /\.\w+/,                       // Property access
            /\w+\[\w*\]/,                  // Array access
            /\w+\s*\?/,                    // Ternary or optional chaining
        ];
        
        return codeIndicators.some(pattern => pattern.test(text)) || true; // Longer lines that pass regex are likely meaningful
    }

    /**
     * Improved cache management
     */
    private cacheResult(lineText: string, result: boolean): void {
        try {
            // Implement LRU-style eviction for better cache performance
            if (this.meaningfulContentCache.size >= this.MAX_CACHE_SIZE) {
                // Remove 10% of oldest entries
                const keysToRemove = Math.floor(this.MAX_CACHE_SIZE * 0.1);
                const keys = Array.from(this.meaningfulContentCache.keys());
                
                for (let i = 0; i < keysToRemove && keys.length > 0; i++) {
                    this.meaningfulContentCache.delete(keys[i]);
                }
            }
            
            this.meaningfulContentCache.set(lineText, result);
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error caching result:', error);
        }
    }

    /**
     * Set line ownership with error handling
     */
    setLineOwnership(documentUri: string, lineNumber: number, ownership: LineOwnership): void {
        try {
            if (!this.documentLineOwnership.has(documentUri)) {
                this.documentLineOwnership.set(documentUri, new Map());
            }
            this.documentLineOwnership.get(documentUri)!.set(lineNumber, ownership);
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error setting line ownership:', error);
        }
    }

    /**
     * Get line ownership with error handling
     */
    getLineOwnership(documentUri: string, lineNumber: number): LineOwnership | undefined {
        try {
            const docOwnership = this.documentLineOwnership.get(documentUri);
            return docOwnership ? docOwnership.get(lineNumber) : undefined;
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error getting line ownership:', error);
            return undefined;
        }
    }

    /**
     * Check if a line has already been counted with error handling
     */
    isLineCounted(documentUri: string, lineNumber: number): boolean {
        try {
            const docOwnership = this.documentLineOwnership.get(documentUri);
            return docOwnership ? docOwnership.has(lineNumber) : false;
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error checking if line is counted:', error);
            return false;
        }
    }

    /**
     * Remove a line from counting tracking (for when content is deleted and becomes meaningless)
     */
    removeLineFromCounting(documentUri: string, lineNumber: number): void {
        try {
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            
            if (docLines) {
                docLines.delete(lineNumber);
            }
            if (docOwnership) {
                docOwnership.delete(lineNumber);
            }
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] Removed line ${lineNumber} from counting tracking`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error removing line from counting:', error);
        }
    }

    /**
     * Mark a line as counted with ownership and error handling
     */
    markLineCounted(documentUri: string, lineNumber: number, ownership: LineOwnership, lineContent?: string): void {
        try {
            // Check if line is already marked to detect double counting
            const alreadyMarked = this.isLineCounted(documentUri, lineNumber);
            if (alreadyMarked) {
                const existingOwnership = this.getLineOwnership(documentUri, lineNumber);
                console.log(`[Vibecoder.LineCounter.DoubleCountDetection] ⚠️ DOUBLE MARKING DETECTED: Line ${lineNumber} already marked as ${existingOwnership?.owner}-owned, now being marked as ${ownership.owner}-owned`);
            }
            
            if (!this.countedLines.has(documentUri)) {
                this.countedLines.set(documentUri, new Set());
            }
            this.countedLines.get(documentUri)!.add(lineNumber);
            
            // Set ownership directly here - centralizing ownership management
            if (!this.documentLineOwnership.has(documentUri)) {
                this.documentLineOwnership.set(documentUri, new Map());
            }
            this.documentLineOwnership.get(documentUri)!.set(lineNumber, ownership);
            
            console.log(`[Vibecoder.LineCounter.MarkLine] ✅ LINE MARKED: Line ${lineNumber} marked as ${ownership.owner}-owned ${alreadyMarked ? '(OVERWRITE)' : '(NEW)'}`);
            
            // Store line content for synchronization
            if (lineContent !== undefined) {
                if (!this.documentLineContent.has(documentUri)) {
                    this.documentLineContent.set(documentUri, new Map());
                }
                this.documentLineContent.get(documentUri)!.set(lineNumber, lineContent.trim());
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error marking line as counted:', error);
        }
    }

    /**
     * Fuzzy content matching for line synchronization
     */
    private isContentMatch(currentText: string, trackedText: string): boolean {
        // Skip empty lines
        if (!currentText.trim() || !trackedText.trim()) {
            return false;
        }
        
        // Exact match (fastest check)
        if (currentText === trackedText) {
            return true;
        }
        
        // Normalize both texts for comparison (remove extra whitespace, normalize quotes)
        const normalize = (text: string): string => {
            return text
                .trim()
                .replace(/\s+/g, ' ')           // Normalize whitespace
                .replace(/[""'']/g, '"')        // Normalize quotes
                .replace(/['']/g, "'")          // Normalize apostrophes
                .toLowerCase();
        };
        
        const normalizedCurrent = normalize(currentText);
        const normalizedTracked = normalize(trackedText);
        
        // Exact match after normalization
        if (normalizedCurrent === normalizedTracked) {
            return true;
        }
        
        // Enhanced similarity checking for AI-generated content
        if (normalizedCurrent.length > 5 && normalizedTracked.length > 5) {
            // Multi-level similarity analysis
            const similarity = this.calculateEnhancedSimilarity(normalizedCurrent, normalizedTracked);
            
            if (similarity >= 0.85) { // Raised threshold to 85% to prevent false matches within AI functions
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🎯 Enhanced fuzzy match (${Math.round(similarity * 100)}%): "${normalizedCurrent.substring(0, 30)}..." ≈ "${normalizedTracked.substring(0, 30)}..."`);
                }
                return true;
            }
        }
        
        // Additional check for code structure similarity (for AI refactors)
        // Be more conservative with structural matching to avoid false positives
        if (this.hasStructuralSimilarity(normalizedCurrent, normalizedTracked)) {
            // Additional safety check: require higher content similarity for structural matches
            const structuralSimilarity = this.calculateTokenSimilarity(normalizedCurrent, normalizedTracked);
            if (structuralSimilarity >= 0.9) { // Require 90% similarity for structural matches to prevent false positives
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🏗️ Structural similarity match (${Math.round(structuralSimilarity * 100)}%): "${normalizedCurrent.substring(0, 30)}..." ≈ "${normalizedTracked.substring(0, 30)}..."`);
                }
                return true;
            } else {
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🚫 Structural similarity rejected (${Math.round(structuralSimilarity * 100)}% < 70%): "${normalizedCurrent.substring(0, 30)}..." vs "${normalizedTracked.substring(0, 30)}..."`);
                }
            }
        }
        
        return false;
    }

    /**
     * Loose content matching for redo restoration (fallback when regular matching fails)
     */
    private isLooseContentMatch(currentText: string, trackedText: string): boolean {
        // Skip empty lines
        if (!currentText.trim() || !trackedText.trim()) {
            return false;
        }
        
        // Very loose matching - just check if they share significant keywords
        const extractSignificantWords = (text: string): string[] => {
            return text
                .toLowerCase()
                .replace(/[^a-zA-Z0-9_]/g, ' ')
                .split(/\s+/)
                .filter(word => word.length >= 3) // Only words with 3+ characters
                .filter(word => !/^(the|and|for|are|but|not|you|all|can|had|was|one|our|out|day|get|has|him|his|how|its|may|new|now|old|see|two|who|boy|did|man|men|end|few|got|her|let|put|say|she|too|use)$/.test(word)); // Filter common words
        };
        
        const words1 = extractSignificantWords(currentText);
        const words2 = extractSignificantWords(trackedText);
        
        if (words1.length === 0 || words2.length === 0) {
            return false;
        }
        
        // Check if they share at least 50% of significant words
        const commonWords = words1.filter(word => words2.includes(word));
        const similarity = commonWords.length / Math.min(words1.length, words2.length);
        
        if (similarity >= 0.5) {
            console.log(`[Vibecoder.LineCounter.RedoDebug] 🟡 LOOSE MATCH (${Math.round(similarity * 100)}%): "${currentText.substring(0, 30)}..." ≈ "${trackedText.substring(0, 30)}..."`);
            return true;
        }
        
        return false;
    }

    /**
     * Enhanced similarity calculation using multiple algorithms
     * Better for AI-generated content that may have structural changes
     */
    private calculateEnhancedSimilarity(text1: string, text2: string): number {
        // 1. Keyword-based similarity (original algorithm)
        const extractKeywords = (text: string): string[] => {
            return text.match(/\w{3,}/g) || [];
        };
        
        const keywords1 = extractKeywords(text1);
        const keywords2 = extractKeywords(text2);
        
        let keywordSimilarity = 0;
        if (keywords1.length > 0 && keywords2.length > 0) {
            const intersection = keywords1.filter(kw => keywords2.includes(kw));
            keywordSimilarity = intersection.length / Math.max(keywords1.length, keywords2.length);
        }
        
        // 2. Character-level similarity (Levenshtein-inspired)
        const charSimilarity = this.calculateCharacterSimilarity(text1, text2);
        
        // 3. Token-based similarity (for code tokens like operators, brackets)
        const tokenSimilarity = this.calculateTokenSimilarity(text1, text2);
        
        // Weighted combination of similarities
        const weights = {
            keywords: 0.5,   // Most important for content identity
            characters: 0.3, // Good for small changes
            tokens: 0.2      // Good for structural similarity
        };
        
        return (keywordSimilarity * weights.keywords) + 
               (charSimilarity * weights.characters) + 
               (tokenSimilarity * weights.tokens);
    }

    /**
     * Calculate character-level similarity using a simplified approach
     */
    private calculateCharacterSimilarity(text1: string, text2: string): number {
        if (text1.length === 0 && text2.length === 0) return 1;
        if (text1.length === 0 || text2.length === 0) return 0;
        
        const maxLength = Math.max(text1.length, text2.length);
        const minLength = Math.min(text1.length, text2.length);
        
        // Simple approach: count common characters in similar positions
        let commonChars = 0;
        for (let i = 0; i < minLength; i++) {
            if (text1[i] === text2[i]) {
                commonChars++;
            }
        }
        
        // Penalize length differences but not too harshly
        const lengthPenalty = Math.abs(text1.length - text2.length) / maxLength;
        const similarity = (commonChars / maxLength) - (lengthPenalty * 0.3);
        
        return Math.max(0, similarity);
    }

    /**
     * Calculate token-based similarity for code structure
     */
    private calculateTokenSimilarity(text1: string, text2: string): number {
        // Extract code tokens (operators, brackets, keywords)
        const extractTokens = (text: string): string[] => {
            return text.match(/[(){}\[\];,=+\-*\/&|!<>.:]+|\w+/g) || [];
        };
        
        const tokens1 = extractTokens(text1);
        const tokens2 = extractTokens(text2);
        
        if (tokens1.length === 0 && tokens2.length === 0) return 1;
        if (tokens1.length === 0 || tokens2.length === 0) return 0;
        
        const intersection = tokens1.filter(token => tokens2.includes(token));
        return intersection.length / Math.max(tokens1.length, tokens2.length);
    }

    /**
     * Check for structural similarity in code (for AI refactors)
     */
    private hasStructuralSimilarity(text1: string, text2: string): boolean {
        // Check for similar code patterns that AI might transform
        const patterns = [
            // Function declarations (with different names)
            { regex: /function\s+\w+\s*\(/g, weight: 1 },
            { regex: /const\s+\w+\s*=/g, weight: 1 },
            { regex: /let\s+\w+\s*=/g, weight: 1 },
            { regex: /var\s+\w+\s*=/g, weight: 1 },
            // Class/interface patterns
            { regex: /class\s+\w+/g, weight: 1 },
            { regex: /interface\s+\w+/g, weight: 1 },
            { regex: /type\s+\w+\s*=/g, weight: 1 },
            // Import/export patterns
            { regex: /import\s+.*from/g, weight: 0.8 },
            { regex: /export\s+(default\s+)?/g, weight: 0.8 },
            // Common code structures
            { regex: /if\s*\(/g, weight: 0.6 },
            { regex: /for\s*\(/g, weight: 0.6 },
            { regex: /while\s*\(/g, weight: 0.6 },
            { regex: /return\s+/g, weight: 0.5 },
            // Property access and method calls
            { regex: /\.\w+\(/g, weight: 0.4 },
            { regex: /\.\w+/g, weight: 0.3 }
        ];
        
        let totalWeight = 0;
        let matchedWeight = 0;
        
        for (const pattern of patterns) {
            const matches1 = (text1.match(pattern.regex) || []).length;
            const matches2 = (text2.match(pattern.regex) || []).length;
            
            if (matches1 > 0 || matches2 > 0) {
                totalWeight += pattern.weight;
                
                // If both have the pattern, add weight based on similarity
                if (matches1 > 0 && matches2 > 0) {
                    const similarity = Math.min(matches1, matches2) / Math.max(matches1, matches2);
                    matchedWeight += pattern.weight * similarity;
                }
            }
        }
        
        // If we found structural patterns and they match reasonably well
        return totalWeight > 0 && (matchedWeight / totalWeight) >= 0.5;
    }

    /**
     * Handle simple line shifts (when lines move up/down due to insertions/deletions above)
     */
    private handleLineShifts(document: vscode.TextDocument, docLines: Set<number>, docContent: Map<number, string>, context?: { isUndo?: boolean; reason?: string }): Map<number, number> {
        const lineShiftMap = new Map<number, number>(); // old line -> new line
        const isUndoOperation = context?.isUndo === true;
        
        if (this.DEBUG_LOGGING) {
            console.log(`[Vibecoder.LineCounter] 🔄 Checking for simple line shifts... (Context: ${isUndoOperation ? 'UNDO' : 'NORMAL'})`);
        }
        
        // CRITICAL FIX: During undo operations, be much more conservative about line matching
        // The whole point of undo is that content should be removed, so we shouldn't aggressively
        // try to rescue lines that were undone
        if (isUndoOperation) {
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 🚫 UNDO CONTEXT: Skipping line shift detection to allow proper decrements`);
                console.log(`[Vibecoder.LineCounter] 🎯 UNDO LOGIC: Lines during undo likely represent legitimately undone content`);
            }
            // Return empty map - no line shifts during undo operations
            return lineShiftMap;
        }
        
        // For each tracked line, check if its content moved to a nearby line
        for (const oldLineNum of docLines) {
            const expectedContent = docContent.get(oldLineNum);
            if (!expectedContent) continue;
            
            // Enhanced search range for AI-generated content (AI can move content far)
            const baseSearchRange = 30; // Increased from 20
            const documentBasedRange = Math.max(baseSearchRange, Math.floor(document.lineCount * 0.3)); // Search up to 30% of document
            const searchRange = Math.min(documentBasedRange, 100); // Cap at 100 lines for performance
            const startSearch = Math.max(0, oldLineNum - searchRange);
            const endSearch = Math.min(document.lineCount - 1, oldLineNum + searchRange);
            
            for (let newLineNum = startSearch; newLineNum <= endSearch; newLineNum++) {
                if (newLineNum >= document.lineCount) break;
                
                const currentLineText = document.lineAt(newLineNum).text.trim();
                
                // Check for exact content match first (most reliable)
                if (currentLineText === expectedContent) {
                    lineShiftMap.set(oldLineNum, newLineNum);
                    
                    if (this.DEBUG_LOGGING && oldLineNum !== newLineNum) {
                        console.log(`[Vibecoder.LineCounter] ↕️ Exact line shift detected: ${oldLineNum} → ${newLineNum}: "${expectedContent.substring(0, 40)}..."`);
                    }
                    break; // Found exact match, stop searching
                }
                
                // Also check for enhanced content match (for AI-modified content)
                // Skip fuzzy matching for normal operations to prevent false consolidation of AI lines
                else if (!context?.isUndo && this.isContentMatch(currentLineText, expectedContent)) {
                    // For normal operations (not undo), only allow fuzzy matching if content is very similar (98%+)
                    const similarity = this.calculateTokenSimilarity(currentLineText.toLowerCase(), expectedContent.toLowerCase());
                    if (similarity >= 0.98) {
                        lineShiftMap.set(oldLineNum, newLineNum);
                        
                        if (this.DEBUG_LOGGING && oldLineNum !== newLineNum) {
                            console.log(`[Vibecoder.LineCounter] ↕️ High-confidence fuzzy line shift detected: ${oldLineNum} → ${newLineNum}: "${expectedContent.substring(0, 40)}..." → "${currentLineText.substring(0, 40)}..."`);
                        }
                        break; // Found high-confidence match, stop searching
                    } else if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🚫 Fuzzy match rejected (${Math.round(similarity * 100)}% < 98%): "${expectedContent.substring(0, 30)}..." vs "${currentLineText.substring(0, 30)}..."`);
                    }
                }
                // For undo operations, allow normal fuzzy matching
                else if (context?.isUndo && this.isContentMatch(currentLineText, expectedContent)) {
                    lineShiftMap.set(oldLineNum, newLineNum);
                    
                    if (this.DEBUG_LOGGING && oldLineNum !== newLineNum) {
                        console.log(`[Vibecoder.LineCounter] ↕️ Undo fuzzy line shift detected: ${oldLineNum} → ${newLineNum}: "${expectedContent.substring(0, 40)}..." → "${currentLineText.substring(0, 40)}..."`);
                    }
                    break; // Found enhanced match, stop searching
                }
            }
        }
        
        return lineShiftMap;
    }

    /**
     * Shift tracked lines down when content is inserted above them
     */
    shiftLinesDown(documentUri: string, fromLine: number, shiftAmount: number): void {
        try {
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            const docContent = this.documentLineContent.get(documentUri);
            
            if (!docLines || !docOwnership || !docContent) {
                return;
            }
            
            // FIXED: Shift lines AFTER the insertion point (not including the insertion line itself)
            // If insertion happens at line 5, lines 6, 7, 8... should shift down
            const linesToShift = Array.from(docLines).filter(lineNum => lineNum > fromLine);
            if (linesToShift.length === 0) {
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] ↕️ SHIFT SKIPPED: No tracked lines after line ${fromLine} to shift`);
                }
                return;
            }
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] ↕️ SHIFTING LINES DOWN: lines after ${fromLine}, shift by ${shiftAmount}`);
                console.log(`[Vibecoder.LineCounter] 📋 Before shift - tracked lines: [${Array.from(docLines).sort((a,b) => a-b).join(', ')}]`);
            }
            
            // Create new maps with shifted line numbers
            const newLines = new Set<number>();
            const newOwnership = new Map<number, LineOwnership>();
            const newContent = new Map<number, string>();
            
            for (const lineNum of docLines) {
                // FIXED: Shift lines AFTER the insertion point (not including insertion line)
                if (lineNum > fromLine) {
                    // Shift this line down
                    const newLineNum = lineNum + shiftAmount;
                    newLines.add(newLineNum);
                    
                    const ownership = docOwnership.get(lineNum);
                    const content = docContent.get(lineNum);
                    
                    if (ownership) {
                        newOwnership.set(newLineNum, ownership);
                    }
                    if (content) {
                        newContent.set(newLineNum, content);
                    }
                    
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] ↕️ Shifted line ${lineNum} → ${newLineNum}`);
                    }
                } else {
                    // Keep this line as-is (it's at or above the insertion point)
                    newLines.add(lineNum);
                    
                    const ownership = docOwnership.get(lineNum);
                    const content = docContent.get(lineNum);
                    
                    if (ownership) {
                        newOwnership.set(lineNum, ownership);
                    }
                    if (content) {
                        newContent.set(lineNum, content);
                    }
                }
            }
            
            // Update the tracking maps
            this.countedLines.set(documentUri, newLines);
            this.documentLineOwnership.set(documentUri, newOwnership);
            this.documentLineContent.set(documentUri, newContent);
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 📋 After shift - tracked lines: [${Array.from(newLines).sort((a,b) => a-b).join(', ')}]`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error shifting lines down:', error);
        }
    }

    /**
     * Shift tracked lines up when content is deleted above them
     */
    shiftLinesUp(documentUri: string, deletedFromLine: number, shiftAmount: number): void {
        try {
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            const docContent = this.documentLineContent.get(documentUri);
            
            if (!docLines || !docOwnership || !docContent) {
                return;
            }
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] ↕️ SHIFTING LINES UP: from line ${deletedFromLine}, shift by ${shiftAmount}`);
                console.log(`[Vibecoder.LineCounter] 📋 Before shift - tracked lines: [${Array.from(docLines).sort((a,b) => a-b).join(', ')}]`);
            }
            
            // Create new maps with shifted line numbers
            const newLines = new Set<number>();
            const newOwnership = new Map<number, LineOwnership>();
            const newContent = new Map<number, string>();
            
            // FIXED: Track potential line collisions when shifting up
            const newLineCollisions = new Map<number, number>(); // newLine -> count of lines mapping to it
            
            for (const lineNum of docLines) {
                if (lineNum > deletedFromLine) {
                    // Shift this line up
                    const newLineNum = Math.max(0, lineNum - shiftAmount);
                    newLines.add(newLineNum);
                    
                    // Track collisions for debugging
                    newLineCollisions.set(newLineNum, (newLineCollisions.get(newLineNum) || 0) + 1);
                    
                    const ownership = docOwnership.get(lineNum);
                    const content = docContent.get(lineNum);
                    
                    if (ownership) {
                        newOwnership.set(newLineNum, ownership);
                    }
                    if (content) {
                        newContent.set(newLineNum, content);
                    }
                    
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] ↕️ Shifted line ${lineNum} → ${newLineNum}`);
                        
                        // Warn about potential collisions
                        if (newLineCollisions.get(newLineNum)! > 1) {
                            console.log(`[Vibecoder.LineCounter] ⚠️ WARNING: Line collision at ${newLineNum} (${newLineCollisions.get(newLineNum)} lines mapping to it)`);
                        }
                    }
                } else {
                    // Keep this line as-is
                    newLines.add(lineNum);
                    
                    const ownership = docOwnership.get(lineNum);
                    const content = docContent.get(lineNum);
                    
                    if (ownership) {
                        newOwnership.set(lineNum, ownership);
                    }
                    if (content) {
                        newContent.set(lineNum, content);
                    }
                }
            }
            
            // Update the tracking maps
            this.countedLines.set(documentUri, newLines);
            this.documentLineOwnership.set(documentUri, newOwnership);
            this.documentLineContent.set(documentUri, newContent);
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 📋 After shift - tracked lines: [${Array.from(newLines).sort((a,b) => a-b).join(', ')}]`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error shifting lines up:', error);
        }
    }

    /**
     * Aggressive rescue attempt for unmatched lines using relaxed matching
     * This is the last resort to prevent losing tracked lines
     */
    private aggressiveLineRescue(
        document: vscode.TextDocument, 
        unmatchedLines: Set<number>, 
        docContent: Map<number, string>, 
        docOwnership: Map<number, LineOwnership>,
        alreadyAssigned: Set<number>
    ): { lines: Map<number, string>, ownership: Map<number, LineOwnership> } {
        
        const rescuedLines = new Map<number, string>();
        const rescuedOwnership = new Map<number, LineOwnership>();
        
        // Strategy 1: Very relaxed content matching across entire document
        for (const unmatchedLineNum of unmatchedLines) {
            const originalContent = docContent.get(unmatchedLineNum);
            const originalOwnership = docOwnership.get(unmatchedLineNum);
            
            if (!originalContent || !originalOwnership) continue;
            
            // Search the entire document with very relaxed matching
            for (let candidateLineNum = 0; candidateLineNum < document.lineCount; candidateLineNum++) {
                // Skip if already assigned
                if (alreadyAssigned.has(candidateLineNum) || rescuedLines.has(candidateLineNum)) {
                    continue;
                }
                
                const candidateContent = document.lineAt(candidateLineNum).text.trim();
                
                // Skip empty lines
                if (!candidateContent || !this.hasMeaningfulContent(candidateContent)) {
                    continue;
                }
                
                // Very relaxed matching criteria
                if (this.isVeryRelaxedMatch(originalContent, candidateContent)) {
                    rescuedLines.set(candidateLineNum, candidateContent);
                    rescuedOwnership.set(candidateLineNum, originalOwnership);
                    
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🚑 RESCUED: line ${unmatchedLineNum} → ${candidateLineNum} (relaxed match)`);
                        console.log(`[Vibecoder.LineCounter] 🚑   Original: "${originalContent.substring(0, 40)}..."`);
                        console.log(`[Vibecoder.LineCounter] 🚑   Found: "${candidateContent.substring(0, 40)}..."`);
                    }
                    break; // Found a rescue match
                }
            }
        }
        
        // Strategy 2: If still have unmatched lines, use ownership-based heuristics
        const stillUnmatched = Array.from(unmatchedLines).filter(line => 
            !Array.from(rescuedLines.keys()).some(rescued => {
                const originalContent = docContent.get(line);
                const rescuedContent = rescuedLines.get(rescued);
                return originalContent === rescuedContent;
            })
        );
        
        if (stillUnmatched.length > 0) {
            this.rescueByOwnershipHeuristics(document, stillUnmatched, docContent, docOwnership, alreadyAssigned, rescuedLines, rescuedOwnership);
        }
        
        return { lines: rescuedLines, ownership: rescuedOwnership };
    }

    /**
     * Very relaxed content matching for aggressive rescue
     */
    private isVeryRelaxedMatch(originalContent: string, candidateContent: string): boolean {
        // Normalize aggressively
        const normalize = (text: string): string => {
            return text.trim()
                .replace(/\s+/g, ' ')                    // Normalize all whitespace
                .replace(/['""`]/g, '"')                 // Normalize quotes
                .replace(/[(){}\[\]]/g, '')              // Remove brackets for comparison
                .replace(/[;,]/g, '')                    // Remove punctuation
                .toLowerCase();
        };
        
        const norm1 = normalize(originalContent);
        const norm2 = normalize(candidateContent);
        
        // If either is too short, require exact match
        if (norm1.length < 5 || norm2.length < 5) {
            return norm1 === norm2;
        }
        
        // Check if one contains most of the other
        const shorter = norm1.length < norm2.length ? norm1 : norm2;
        const longer = norm1.length < norm2.length ? norm2 : norm1;
        
        // If the shorter is mostly contained in the longer
        const containmentScore = this.calculateContainmentScore(shorter, longer);
        if (containmentScore >= 0.7) {
            return true;
        }
        
        // Check word overlap
        const words1 = norm1.split(' ').filter(w => w.length > 2);
        const words2 = norm2.split(' ').filter(w => w.length > 2);
        
        if (words1.length > 0 && words2.length > 0) {
            const commonWords = words1.filter(w => words2.includes(w));
            const wordOverlap = commonWords.length / Math.min(words1.length, words2.length);
            return wordOverlap >= 0.5; // 50% word overlap
        }
        
        return false;
    }

    /**
     * Calculate how much of text1 is contained in text2
     */
    private calculateContainmentScore(shorter: string, longer: string): number {
        if (shorter.length === 0) return 0;
        
        let matchedChars = 0;
        let i = 0, j = 0;
        
        while (i < shorter.length && j < longer.length) {
            if (shorter[i] === longer[j]) {
                matchedChars++;
                i++;
            }
            j++;
        }
        
        return matchedChars / shorter.length;
    }

    /**
     * Rescue lines using ownership patterns and context heuristics
     */
    private rescueByOwnershipHeuristics(
        document: vscode.TextDocument,
        stillUnmatched: number[],
        docContent: Map<number, string>,
        docOwnership: Map<number, LineOwnership>,
        alreadyAssigned: Set<number>,
        rescuedLines: Map<number, string>,
        rescuedOwnership: Map<number, LineOwnership>
    ): void {
        
        for (const unmatchedLineNum of stillUnmatched) {
            const originalOwnership = docOwnership.get(unmatchedLineNum);
            const originalContent = docContent.get(unmatchedLineNum);
            if (!originalOwnership) continue;
            
            // Look for unassigned meaningful lines that could belong to this ownership type
            const candidateLines: Array<{lineNum: number, content: string, score: number}> = [];
            
            for (let candidateLineNum = 0; candidateLineNum < document.lineCount; candidateLineNum++) {
                if (alreadyAssigned.has(candidateLineNum) || rescuedLines.has(candidateLineNum)) {
                    continue;
                }
                
                const candidateContent = document.lineAt(candidateLineNum).text.trim();
                if (!candidateContent || !this.hasMeaningfulContent(candidateContent)) {
                    continue;
                }
                
                // Score based on context and ownership type
                const score = this.calculateOwnershipContextScore(candidateContent, originalOwnership);
                
                if (score > 0.3) { // Minimum threshold for consideration
                    candidateLines.push({
                        lineNum: candidateLineNum,
                        content: candidateContent,
                        score: score
                    });
                }
            }
            
            // Take the best candidate if any
            if (candidateLines.length > 0) {
                candidateLines.sort((a, b) => b.score - a.score);
                const bestCandidate = candidateLines[0];
                
                rescuedLines.set(bestCandidate.lineNum, bestCandidate.content);
                rescuedOwnership.set(bestCandidate.lineNum, originalOwnership);
                
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🚑 HEURISTIC RESCUE: line ${unmatchedLineNum} → ${bestCandidate.lineNum} (score: ${bestCandidate.score.toFixed(2)})`);
                    console.log(`[Vibecoder.LineCounter] 🚑   Original: "${originalContent?.substring(0, 40) || 'unknown'}..."`);
                    console.log(`[Vibecoder.LineCounter] 🚑   Found: "${bestCandidate.content.substring(0, 40)}..."`);
                }
            }
        }
    }

    /**
     * Calculate ownership context score for rescue heuristics
     */
    private calculateOwnershipContextScore(content: string, ownership: LineOwnership): number {
        let score = 0.3; // Base score for having meaningful content
        
        // Bonus for AI ownership context
        if (ownership.owner === 'ai') {
            // AI-generated content often has certain patterns
            if (/^(function|const|let|var|class|interface|type|export|import)\s/.test(content)) {
                score += 0.3;
            }
            if (/\/\/|\/\*|\*\//.test(content)) {
                score += 0.2; // Comments
            }
            if (/[{};]/.test(content)) {
                score += 0.1; // Code structure
            }
        }
        
        // Bonus for manual ownership context  
        if (ownership.owner === 'manual') {
            // Manual content might be simpler or have certain patterns
            if (content.length < 50) {
                score += 0.1; // Short lines more likely manual
            }
            if (/console\.log|debug|test|temp/i.test(content)) {
                score += 0.2; // Debug/test content often manual
            }
        }
        
        return Math.min(score, 1.0);
    }

    /**
     * Synchronize line tracking after document reorganization (e.g., Copilot "Keep")
     */
    synchronizeLineTracking(document: vscode.TextDocument, context?: { isUndo?: boolean; reason?: string }): Promise<void> {
        // Defer synchronization for large documents to prevent UI blocking
        if (document.lineCount > 1000) {
            return new Promise<void>((resolve) => {
                setTimeout(async () => {
                    await this.synchronizeLineTrackingInternal(document, context);
                    resolve();
                }, 0);
            });
        } else {
            return this.synchronizeLineTrackingInternal(document, context);
        }
    }

    private async synchronizeLineTrackingInternal(document: vscode.TextDocument, context?: { isUndo?: boolean; reason?: string }): Promise<void> {
        try {
            console.log(`[Vibecoder.LineCounter.Debug] 🔄 SYNC INTERNAL CALLED: context=${JSON.stringify(context)}, docLines=${document.lineCount}`);
            
            const documentUri = document.uri.toString();
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            const docContent = this.documentLineContent.get(documentUri);
            
            // Special handling for redo operations when no tracked lines exist
            const isRedoOperation = context?.reason?.toLowerCase().includes('redo');
            const hasNoTrackedLines = !docLines || docLines.size === 0;
            
            console.log(`[Vibecoder.LineCounter.Debug] 🔍 REDO CHECK: isRedo=${isRedoOperation}, hasNoTrackedLines=${hasNoTrackedLines}, docLinesSize=${docLines?.size || 0}, reason="${context?.reason}"`);
            
            if (hasNoTrackedLines && isRedoOperation) {
                console.log(`[Vibecoder.LineCounter] 🔄 REDO SPECIAL CASE: No tracked lines but redo detected, analyzing document for AI content restoration`);
                await this.handleRedoContentRestoration(document, documentUri);
                return;
            }
            
            if (!docLines || !docOwnership || !docContent) {
                return; // Nothing to synchronize
            }
            
            // Store initial counter state for debugging
            const initialAILines = this.aiLines;
            const initialManualLines = this.manualLines;
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 🔄 SYNCHRONIZING LINE TRACKING after content reorganization`);
                console.log(`[Vibecoder.LineCounter] 📋 Before sync - tracked lines: [${Array.from(docLines).sort((a,b) => a-b).join(', ')}]`);
                console.log(`[Vibecoder.LineCounter] 📊 Before sync - AI: ${initialAILines}, Manual: ${initialManualLines}`);
                
                // Log all current line ownership for debugging
                console.log(`[Vibecoder.LineCounter] 🔍 Current ownership mapping:`);
                for (const [lineNum, ownership] of docOwnership) {
                    const content = docContent.get(lineNum) || 'NO_CONTENT';
                    console.log(`[Vibecoder.LineCounter] 📋 Line ${lineNum}: ${ownership.owner} - "${content.substring(0, 30)}..."`);
                }
            }
            
            const newLines = new Set<number>();
            const newOwnership = new Map<number, LineOwnership>();
            const newContent = new Map<number, string>();
            
            // Step 1: Handle simple line shifts first (most reliable)
            const lineShiftMap = this.handleLineShifts(document, docLines, docContent, context);
            const unmatchedTrackedLines = new Set(docContent.keys());
            
            // Apply line shifts
            for (const [oldLineNum, newLineNum] of lineShiftMap) {
                const ownership = docOwnership.get(oldLineNum);
                const content = docContent.get(oldLineNum);
                
                if (ownership && content) {
                    newLines.add(newLineNum);
                    newOwnership.set(newLineNum, ownership);
                    newContent.set(newLineNum, document.lineAt(newLineNum).text.trim());
                    unmatchedTrackedLines.delete(oldLineNum);
                }
            }

            // Step 2: Optimized fuzzy matching with chunking for large documents
            if (unmatchedTrackedLines.size > 0) {
                await this.performOptimizedFuzzyMatching(
                    document, 
                    unmatchedTrackedLines, 
                    newLines, 
                    newOwnership, 
                    newContent, 
                    docOwnership, 
                    docContent,
                    context
                );
            }
            
            // Fallback: For remaining unmatched lines, use position-based heuristics
            // BUT be more conservative during undo operations to avoid false re-matches
            if (unmatchedTrackedLines.size > 0) {
                const isUndoOperation = context?.isUndo === true;
                
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🔄 Applying fallback position-based matching for ${unmatchedTrackedLines.size} unmatched lines`);
                    console.log(`[Vibecoder.LineCounter] 🔍 Context: ${isUndoOperation ? 'UNDO OPERATION' : 'NORMAL'} - ${context?.reason || 'no reason'}`);
                    console.log(`[Vibecoder.LineCounter] 🔍 Unmatched lines: [${Array.from(unmatchedTrackedLines).sort((a,b) => a-b).join(', ')}]`);
                    
                    // Log what content each unmatched line had
                    for (const unmatchedLineNum of unmatchedTrackedLines) {
                        const content = docContent.get(unmatchedLineNum);
                        const ownership = docOwnership.get(unmatchedLineNum);
                        console.log(`[Vibecoder.LineCounter] 🔍 Unmatched line ${unmatchedLineNum} (${ownership?.owner || 'NO_OWNER'}): "${content?.substring(0, 30) || 'NO_CONTENT'}..."`);
                    }
                }
                
                // CRITICAL FIX: During undo operations, be much more conservative about fallback matching
                // The whole point of undo is that content should be removed, so we shouldn't aggressively
                // try to rescue lines that can't be properly matched
                if (isUndoOperation) {
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🚫 UNDO CONTEXT: Skipping aggressive fallback matching to allow proper decrements`);
                        console.log(`[Vibecoder.LineCounter] 🎯 UNDO LOGIC: Unmatched lines during undo likely represent legitimately undone content`);
                    }
                    // Skip fallback matching entirely during undo operations
                    // Let these lines be handled as "permanently lost" in the next section
                } else {
                    // Normal fallback matching for non-undo operations
                    for (const unmatchedLineNum of unmatchedTrackedLines) {
                        const trackedContent = docContent.get(unmatchedLineNum);
                        const ownership = docOwnership.get(unmatchedLineNum);
                        
                        if (trackedContent && ownership) {
                            // Try to find a reasonable position for this line
                            // Look for nearby meaningful content within a reasonable range
                            const searchRange = 5; // Search ±5 lines from original position
                            const startSearch = Math.max(0, unmatchedLineNum - searchRange);
                            const endSearch = Math.min(document.lineCount - 1, unmatchedLineNum + searchRange);
                            
                            for (let candidateLineNum = startSearch; candidateLineNum <= endSearch; candidateLineNum++) {
                                // Skip if this line is already assigned
                                if (newLines.has(candidateLineNum)) {
                                    continue;
                                }
                                
                                const candidateText = document.lineAt(candidateLineNum).text.trim();
                                
                                // Check if this is a meaningful line that could be our missing line
                                if (candidateText.length > 5 && this.hasMeaningfulContent(candidateText)) {
                                    // Assign it as a potential match
                                    newLines.add(candidateLineNum);
                                    newOwnership.set(candidateLineNum, ownership);
                                    newContent.set(candidateLineNum, candidateText);
                                    
                                    if (this.DEBUG_LOGGING) {
                                        console.log(`[Vibecoder.LineCounter] 🎯 Fallback match: line ${unmatchedLineNum} → ${candidateLineNum} (position-based)`);
                                    }
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            
            // Report any remaining unmatched lines
            const finalUnmatched = new Set(unmatchedTrackedLines);
            for (const [lineNum] of newContent) {
                for (const unmatchedLine of unmatchedTrackedLines) {
                    if (newLines.has(lineNum)) {
                        finalUnmatched.delete(unmatchedLine);
                    }
                }
            }
            
            // Aggressive rescue attempt for final unmatched lines
            // CRITICAL FIX: During undo operations, skip aggressive rescue to allow proper decrements
            if (finalUnmatched.size > 0) {
                const isUndoOperation = context?.isUndo === true;
                
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] ⚠️ FINAL UNMATCHED TRACKED LINES: ${Array.from(finalUnmatched).join(', ')}`);
                    console.log(`[Vibecoder.LineCounter] 🔍 Context: ${isUndoOperation ? 'UNDO OPERATION' : 'NORMAL'} - ${context?.reason || 'no reason'}`);
                }
                
                if (isUndoOperation) {
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🚫 UNDO CONTEXT: Skipping aggressive rescue to allow proper decrements`);
                        console.log(`[Vibecoder.LineCounter] 🎯 UNDO LOGIC: Final unmatched lines during undo represent legitimately undone content`);
                    }
                    
                    // Skip all rescue mechanisms during undo operations
                    // These lines should be considered permanently lost and decremented
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 💔 PERMANENTLY LOST LINES (UNDO): ${Array.from(finalUnmatched).join(', ')}`);
                    }
                    
                    // Store lost lines for potential redo restoration
                    const lostLinesData = new Map<number, { ownership: LineOwnership, content: string }>();
                    
                    // Count lost lines by ownership and decrement counters
                    let aiLinesRemoved = 0;
                    let manualLinesRemoved = 0;
                    
                    for (const lostLine of finalUnmatched) {
                        const content = docContent.get(lostLine);
                        const ownership = docOwnership.get(lostLine);
                        
                        if (this.DEBUG_LOGGING) {
                            console.log(`[Vibecoder.LineCounter] 💔 Lost line ${lostLine}: "${content?.substring(0, 50) || 'undefined'}..."`);
                        }
                        
                        if (ownership && content !== undefined) {
                            // Store lost line data for potential redo restoration
                            lostLinesData.set(lostLine, { ownership, content });
                            
                            if (ownership.owner === 'ai') {
                                aiLinesRemoved++;
                                if (this.DEBUG_LOGGING) {
                                    console.log(`[Vibecoder.LineCounter] 📉 Will decrement AI counter for lost line ${lostLine}`);
                                }
                            } else if (ownership.owner === 'manual') {
                                manualLinesRemoved++;
                                if (this.DEBUG_LOGGING) {
                                    console.log(`[Vibecoder.LineCounter] 📉 Will decrement Manual counter for lost line ${lostLine}`);
                                }
                            }
                        } else if (this.DEBUG_LOGGING) {
                            console.log(`[Vibecoder.LineCounter] ⚠️ Lost line ${lostLine} has no ownership record`);
                        }
                    }
                    
                    // Apply decrements for undo operations
                    if (aiLinesRemoved > 0) {
                        const oldAICount = this.aiLines;
                        this.aiLines = Math.max(0, this.aiLines - aiLinesRemoved);
                        if (this.DEBUG_LOGGING) {
                            console.log(`[Vibecoder.LineCounter] 📉 DECREMENT AI COUNTER (UNDO): ${oldAICount} → ${this.aiLines} (-${aiLinesRemoved})`);
                        }
                    }
                    
                    if (manualLinesRemoved > 0) {
                        const oldManualCount = this.manualLines;
                        this.manualLines = Math.max(0, this.manualLines - manualLinesRemoved);
                        if (this.DEBUG_LOGGING) {
                            console.log(`[Vibecoder.LineCounter] 📉 DECREMENT MANUAL COUNTER (UNDO): ${oldManualCount} → ${this.manualLines} (-${manualLinesRemoved})`);
                        }
                    }
                    
                    // Store lost lines for potential redo restoration
                    this.storeUndoneOwnership(documentUri, lostLinesData);
                } else {
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🚑 ATTEMPTING AGGRESSIVE RESCUE for ${finalUnmatched.size} unmatched lines...`);
                    }
                
                const rescuedLines = this.aggressiveLineRescue(document, finalUnmatched, docContent, docOwnership, newLines);
                
                // Merge rescued lines into the tracking
                for (const [lineNum, content] of rescuedLines.lines) {
                    newLines.add(lineNum);
                    newContent.set(lineNum, content);
                }
                for (const [lineNum, ownership] of rescuedLines.ownership) {
                    newOwnership.set(lineNum, ownership);
                }
                
                // Try to restore ownership using stored undone ownership information (for redo operations)
                const stillUnmatched = finalUnmatched.size - rescuedLines.lines.size;
                let redoRestoredCount = 0;
                
                if (stillUnmatched > 0) {
                    const storedUndoneOwnership = this.undoneOwnership.get(documentUri);
                    if (storedUndoneOwnership && storedUndoneOwnership.size > 0) {
                        console.log(`[Vibecoder.LineCounter] 🔄 ATTEMPTING REDO RESTORATION using stored undone ownership for ${storedUndoneOwnership.size} lines`);
                        
                        // Try to match current document content with stored undone ownership
                        console.log(`[Vibecoder.LineCounter.RedoDebug] 🔍 REDO RESTORATION: Attempting to restore ${storedUndoneOwnership.size} undone lines`);
                        
                        // Log what we're trying to restore
                        for (const [originalLine, data] of storedUndoneOwnership) {
                            console.log(`[Vibecoder.LineCounter.RedoDebug] 📋 SEARCHING FOR: Line ${originalLine} (${data.ownership.owner}): "${data.content.substring(0, 50)}..."`);
                        }
                        
                        for (let currentLineNum = 0; currentLineNum < document.lineCount; currentLineNum++) {
                            // Skip if this line is already assigned
                            if (newLines.has(currentLineNum)) {
                                continue;
                            }
                            
                            const currentLineText = document.lineAt(currentLineNum).text.trim();
                            if (!currentLineText || !this.hasMeaningfulContent(currentLineText)) {
                                continue;
                            }
                            
                            // Check if this content matches any of the stored undone ownership
                            for (const [originalLine, data] of storedUndoneOwnership) {
                                const { ownership, content: originalContent } = data;
                                
                                console.log(`[Vibecoder.LineCounter.RedoDebug] 🔍 COMPARING: Line ${currentLineNum}: "${currentLineText.substring(0, 50)}..." vs stored line ${originalLine}: "${originalContent.substring(0, 50)}..."`);
                                
                                const isMatch = this.isContentMatch(currentLineText, originalContent);
                                const isLooseMatch = !isMatch && this.isLooseContentMatch(currentLineText, originalContent);
                                
                                if (isMatch || isLooseMatch) {
                                    console.log(`[Vibecoder.LineCounter.RedoDebug] ✅ MATCH FOUND: ${isMatch ? 'EXACT/FUZZY' : 'LOOSE'} match for line ${originalLine} → ${currentLineNum}`);
                                    
                                    if (isLooseMatch) {
                                        console.log(`[Vibecoder.LineCounter.RedoDebug] 🟡 LOOSE MATCH: Using fallback matching criteria`);
                                    }
                                    // Found a match! Restore the ownership
                                    newLines.add(currentLineNum);
                                    newOwnership.set(currentLineNum, ownership);
                                    newContent.set(currentLineNum, currentLineText);
                                    
                                    // Restore the counter
                                    if (ownership.owner === 'ai') {
                                        this.aiLines++;
                                        console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORED: AI line ${originalLine} → ${currentLineNum}, AI counter now: ${this.aiLines}`);
                                    } else if (ownership.owner === 'manual') {
                                        this.manualLines++;
                                        console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORED: Manual line ${originalLine} → ${currentLineNum}, Manual counter now: ${this.manualLines}`);
                                    }
                                    
                                    redoRestoredCount++;
                                    storedUndoneOwnership.delete(originalLine); // Remove from stored ownership
                                    break;
                                } else {
                                    console.log(`[Vibecoder.LineCounter.RedoDebug] ❌ NO MATCH: Line ${currentLineNum} vs stored line ${originalLine}`);
                                }
                            }
                        }
                        
                        if (redoRestoredCount > 0) {
                            console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORATION COMPLETE: Restored ${redoRestoredCount} lines from undone ownership`);
                        }
                        
                        // Report any remaining unmatched lines
                        if (storedUndoneOwnership.size > 0) {
                            console.log(`[Vibecoder.LineCounter.RedoDebug] ❌ PERMANENTLY LOST LINES: ${storedUndoneOwnership.size} lines could not be restored`);
                            
                            // Count lost undone lines by ownership and decrement counters
                            let undoneAILinesLost = 0;
                            let undoneManualLinesLost = 0;
                            
                            for (const [originalLine, data] of storedUndoneOwnership) {
                                console.log(`[Vibecoder.LineCounter.RedoDebug] 💔 LOST: Line ${originalLine} (${data.ownership.owner}): "${data.content.substring(0, 50)}..."`);
                                
                                if (data.ownership.owner === 'ai') {
                                    undoneAILinesLost++;
                                } else if (data.ownership.owner === 'manual') {
                                    undoneManualLinesLost++;
                                }
                            }
                            
                            // Apply decrements for permanently lost undone lines
                            if (undoneAILinesLost > 0) {
                                const oldAICount = this.aiLines;
                                this.aiLines = Math.max(0, this.aiLines - undoneAILinesLost);
                                console.log(`[Vibecoder.LineCounter.RedoDebug] 📉 DECREMENT AI COUNTER for lost undone lines: ${oldAICount} → ${this.aiLines} (-${undoneAILinesLost})`);
                            }
                            
                            if (undoneManualLinesLost > 0) {
                                const oldManualCount = this.manualLines;
                                this.manualLines = Math.max(0, this.manualLines - undoneManualLinesLost);
                                console.log(`[Vibecoder.LineCounter.RedoDebug] 📉 DECREMENT MANUAL COUNTER for lost undone lines: ${oldManualCount} → ${this.manualLines} (-${undoneManualLinesLost})`);
                            }
                        }
                        
                        // If we've restored everything from undone ownership, clear it
                        if (storedUndoneOwnership.size === 0) {
                            this.clearUndoneOwnership(documentUri);
                        }
                    }
                }
                
                if (this.DEBUG_LOGGING) {
                    const finalStillUnmatched = stillUnmatched - redoRestoredCount;
                    console.log(`[Vibecoder.LineCounter] 🚑 RESCUE COMPLETE: Saved ${rescuedLines.lines.size} lines, restored ${redoRestoredCount} from redo, ${finalStillUnmatched} remain unmatched`);
                    if (finalStillUnmatched > 0) {
                        const remainingUnmatched = Array.from(finalUnmatched).filter(line => 
                            !Array.from(rescuedLines.lines.keys()).includes(line) &&
                            !Array.from(newLines).some(newLine => {
                                // Check if this was restored via redo
                                const originalContent = docContent.get(line);
                                const newContent = document.lineAt(newLine).text.trim();
                                return originalContent && this.isContentMatch(newContent, originalContent);
                            })
                        );
                        if (remainingUnmatched.length > 0) {
                            console.log(`[Vibecoder.LineCounter] 💔 PERMANENTLY LOST LINES: ${remainingUnmatched.join(', ')}`);
                            
                            // Count lost lines by ownership and decrement counters
                            let aiLinesRemoved = 0;
                            let manualLinesRemoved = 0;
                            
                            for (const lostLine of remainingUnmatched) {
                                const content = docContent.get(lostLine);
                                const ownership = docOwnership.get(lostLine);
                                
                                console.log(`[Vibecoder.LineCounter] 💔 Lost line ${lostLine}: "${content?.substring(0, 50) || 'undefined'}..."`);
                                
                                if (ownership) {
                                    if (ownership.owner === 'ai') {
                                        aiLinesRemoved++;
                                        console.log(`[Vibecoder.LineCounter] 📉 Will decrement AI counter for lost line ${lostLine}`);
                                    } else if (ownership.owner === 'manual') {
                                        manualLinesRemoved++;
                                        console.log(`[Vibecoder.LineCounter] 📉 Will decrement Manual counter for lost line ${lostLine}`);
                                    }
                                } else {
                                    console.log(`[Vibecoder.LineCounter] ⚠️ Lost line ${lostLine} has no ownership record`);
                                }
                            }
                            
                            // Apply decrements
                            if (aiLinesRemoved > 0) {
                                const oldAICount = this.aiLines;
                                this.aiLines = Math.max(0, this.aiLines - aiLinesRemoved);
                                console.log(`[Vibecoder.LineCounter] 📉 DECREMENT AI COUNTER: ${oldAICount} → ${this.aiLines} (-${aiLinesRemoved})`);
                            }
                            
                            if (manualLinesRemoved > 0) {
                                const oldManualCount = this.manualLines;
                                this.manualLines = Math.max(0, this.manualLines - manualLinesRemoved);
                                console.log(`[Vibecoder.LineCounter] 📉 DECREMENT MANUAL COUNTER: ${oldManualCount} → ${this.manualLines} (-${manualLinesRemoved})`);
                            }
                        }
                    }
                }
                } // Close the else block for non-undo operations
            }
            
            // Update the tracking maps
            this.countedLines.set(documentUri, newLines);
            this.documentLineOwnership.set(documentUri, newOwnership);
            this.documentLineContent.set(documentUri, newContent);
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 📋 After sync - tracked lines: [${Array.from(newLines).sort((a,b) => a-b).join(', ')}]`);
                console.log(`[Vibecoder.LineCounter] 📊 After sync - AI: ${this.aiLines}, Manual: ${this.manualLines}`);
                console.log(`[Vibecoder.LineCounter] 📊 COUNTER CHANGES - AI: ${initialAILines} → ${this.aiLines} (${this.aiLines - initialAILines}), Manual: ${initialManualLines} → ${this.manualLines} (${this.manualLines - initialManualLines})`);
                console.log(`[Vibecoder.LineCounter] ✅ Synchronization complete`);
            }
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error during line tracking synchronization:', error);
        }
    }

    /**
     * Optimized fuzzy matching with chunking to prevent UI blocking
     */
    private async performOptimizedFuzzyMatching(
        document: vscode.TextDocument,
        unmatchedTrackedLines: Set<number>,
        newLines: Set<number>,
        newOwnership: Map<number, LineOwnership>,
        newContent: Map<number, string>,
        docOwnership: Map<number, LineOwnership>,
        docContent: Map<number, string>,
        context?: { isUndo?: boolean; reason?: string }
    ): Promise<void> {
        const CHUNK_SIZE = 50; // Process 50 lines at a time
        let processedLines = 0;
        const isUndoOperation = context?.isUndo === true;

        if (this.DEBUG_LOGGING && unmatchedTrackedLines.size > 0) {
            console.log(`[Vibecoder.LineCounter] 🔍 Fuzzy matching for ${unmatchedTrackedLines.size} remaining lines... (Context: ${isUndoOperation ? 'UNDO' : 'NORMAL'})`);
        }
        
        // CRITICAL FIX: During undo operations, be much more conservative about fuzzy matching
        // The whole point of undo is that content should be removed, so we shouldn't aggressively
        // try to rescue lines that were undone
        if (isUndoOperation) {
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] 🚫 UNDO CONTEXT: Skipping fuzzy matching to allow proper decrements`);
                console.log(`[Vibecoder.LineCounter] 🎯 UNDO LOGIC: Lines during undo likely represent legitimately undone content`);
            }
            // Skip fuzzy matching entirely during undo operations
            return;
        }

        for (let currentLineNum = 0; currentLineNum < document.lineCount; currentLineNum++) {
            // Skip if this line is already assigned from line shifts
            if (newLines.has(currentLineNum)) {
                continue;
            }

            const currentLineText = document.lineAt(currentLineNum).text.trim();

            // Find if this content matches any remaining unmatched tracked line using fuzzy matching
            for (const trackedLineNum of unmatchedTrackedLines) {
                const trackedContent = docContent.get(trackedLineNum);
                if (trackedContent && this.isContentMatch(currentLineText, trackedContent)) {
                    // Found a match! Update the tracking
                    newLines.add(currentLineNum);
                    const ownership = docOwnership.get(trackedLineNum);
                    if (ownership) {
                        newOwnership.set(currentLineNum, ownership);
                    }
                    newContent.set(currentLineNum, currentLineText);
                    unmatchedTrackedLines.delete(trackedLineNum);

                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 🔄 Fuzzy remapped line ${trackedLineNum} → ${currentLineNum}: "${trackedContent.substring(0, 30)}..."`);
                    }
                    break; // Only match each line once
                }
            }

            // Yield to event loop periodically to prevent UI blocking
            processedLines++;
            if (processedLines % CHUNK_SIZE === 0) {
                await new Promise(resolve => setTimeout(resolve, 0));
            }

            // Early exit if all lines are matched
            if (unmatchedTrackedLines.size === 0) {
                break;
            }
        }
    }

    /**
     * Store ownership information from undo operations for potential redo restoration
     */
    storeUndoneOwnership(documentUri: string, undoneOwnership: Map<number, { ownership: LineOwnership, content: string }>): void {
        if (undoneOwnership.size > 0) {
            this.undoneOwnership.set(documentUri, undoneOwnership);
            console.log(`[Vibecoder.LineCounter] 💾 Stored undone ownership for ${undoneOwnership.size} lines in ${documentUri}`);
            
            if (this.DEBUG_LOGGING) {
                const storedLines = Array.from(undoneOwnership.keys()).sort((a, b) => a - b);
                console.log(`[Vibecoder.LineCounter] 💾 Stored lines: [${storedLines.join(', ')}]`);
                
                // Log the content being stored for debugging
                undoneOwnership.forEach((data, lineNum) => {
                    console.log(`[Vibecoder.LineCounter] 💾 Stored line ${lineNum} (${data.ownership.owner}): "${data.content.substring(0, 50)}..."`);
                });
            }
        }
    }

    /**
     * Clear stored undone ownership for a document (called when redo cycle is complete)
     */
    clearUndoneOwnership(documentUri: string): void {
        if (this.undoneOwnership.has(documentUri)) {
            this.undoneOwnership.delete(documentUri);
            console.log(`[Vibecoder.LineCounter] 🗑️ Cleared stored undone ownership for ${documentUri}`);
        }
    }

    /**
     * Handle line deletions
     */
    handleLineDeletion(
        documentUri: string,
        startLine: number,
        endLine: number
    ): { manualDeleted: number; aiDeleted: number } {
        
        console.log(`[Vibecoder.LineCounter.Critical] 🔍 DELETION HANDLER START: lines ${startLine} to ${endLine} in ${documentUri}`);
        let manualDeleted = 0;
        let aiDeleted = 0;
        
        try {
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            
            console.log(`[Vibecoder.LineCounter.Critical] 📋 TRACKING DATA CHECK:
            🔹 Has docLines: ${!!docLines}
            🔹 DocLines size: ${docLines?.size || 0}
            🔹 Has docOwnership: ${!!docOwnership}
            🔹 DocOwnership size: ${docOwnership?.size || 0}
            🔹 Current totals - Manual: ${this.manualLines}, AI: ${this.aiLines}`);
            
            if (!docLines || !docOwnership) {
                console.log(`[Vibecoder.LineCounter.Critical] ❌ No tracking data found for ${documentUri}`);
                return { manualDeleted: 0, aiDeleted: 0 };
            }
            
            // Special case: If this looks like a complete document clear (starting from line 1 and extending very far)
            const isDocumentClear = startLine === 1 && endLine > 1000;
            if (isDocumentClear && docOwnership) {
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🔄 DOCUMENT CLEAR DETECTED: Resetting all counts for this document`);
                }
                
                // Count all owned lines before clearing
                docOwnership.forEach((ownership) => {
                    if (ownership.owner === 'manual') {
                        manualDeleted++;
                    } else if (ownership.owner === 'ai') {
                        aiDeleted++;
                    }
                });
                
                // Clear all tracking for this document
                this.countedLines.delete(documentUri);
                this.documentLineOwnership.delete(documentUri);
                
                // Update counters
                if (manualDeleted > 0) {
                    this.decrementManualLines(documentUri, manualDeleted);
                }
                if (aiDeleted > 0) {
                    this.decrementAILines(documentUri, aiDeleted);
                }
                
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] Document clear complete - Deleted: ${manualDeleted} manual, ${aiDeleted} AI lines`);
                    console.log(`[Vibecoder.LineCounter] After document clear - Manual: ${this.manualLines}, AI: ${this.aiLines}`);
                }
                
                return { manualDeleted, aiDeleted };
            }
            
            if (docLines && docOwnership) {
                // DEBUG: Show what lines are currently tracked
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] 🔍 DELETION DEBUG:`);
                    console.log(`[Vibecoder.LineCounter] 📋 Tracked lines in docLines: [${Array.from(docLines).sort((a,b) => a-b).join(', ')}]`);
                    console.log(`[Vibecoder.LineCounter] 🎯 Trying to delete lines: ${startLine} to ${endLine}`);
                    console.log(`[Vibecoder.LineCounter] 👤 Ownership map has ${docOwnership.size} entries`);
                }
                
                // SIMPLIFIED LOGIC: If a tracked line with meaningful content is being deleted, decrement the respective counter
                // No need to distinguish between "newline deletion" vs "content deletion" - just check if content is meaningful
                const linesToDelete: number[] = [];
                
                console.log(`[Vibecoder.LineCounter.Critical] 🔍 SIMPLIFIED DELETION LOGIC:`);
                console.log(`[Vibecoder.LineCounter.Critical] 📍 Deleting lines ${startLine} to ${endLine}`);
                console.log(`[Vibecoder.LineCounter.Critical] 📋 Currently tracked lines: [${Array.from(docLines).sort((a,b) => a-b).join(', ')}]`);
                
                // Check each line in the deletion range
                for (let line = startLine; line <= endLine; line++) {
                    if (docLines.has(line)) {
                        // This line was tracked - check if it had meaningful content before decrementing
                        const storedContent = this.documentLineContent.get(documentUri)?.get(line);
                        const hadMeaningfulContent = storedContent ? this.hasMeaningfulContent(storedContent) : false;
                        
                        if (hadMeaningfulContent) {
                            linesToDelete.push(line);
                            
                            const ownership = docOwnership.get(line);
                            console.log(`[Vibecoder.LineCounter.Critical] ✅ Line ${line} was tracked (${ownership?.owner || 'unknown'} ownership) with meaningful content - will decrement`);
                            console.log(`[Vibecoder.LineCounter.Critical] 📝 Meaningful content: "${storedContent}"`);
                        } else {
                            // Line was tracked but had no meaningful content - remove from tracking without decrementing
                            docLines.delete(line);
                            
                            const ownership = docOwnership.get(line);
                            console.log(`[Vibecoder.LineCounter.Critical] 🔄 Line ${line} was tracked (${ownership?.owner || 'unknown'} ownership) but no meaningful content - removed from tracking, no decrement`);
                            console.log(`[Vibecoder.LineCounter.Critical] 📝 Non-meaningful content: "${storedContent}"`);
                        }
                    } else {
                        console.log(`[Vibecoder.LineCounter.Critical] ❌ Line ${line} was not tracked - no decrement needed`);
                    }
                }
                
                console.log(`[Vibecoder.LineCounter.Critical] 🎯 Total lines to decrement: ${linesToDelete.length}`);
                
                // Process all tracked lines in the deletion range
                for (const line of linesToDelete) {
                    const ownership = docOwnership.get(line);
                    const storedContent = this.documentLineContent.get(documentUri)?.get(line);
                    
                    console.log(`[Vibecoder.LineCounter.Critical] 🔍 DELETION DEBUG for line ${line}:`);
                    console.log(`[Vibecoder.LineCounter.Critical]   📍 Tracked: true`);
                    console.log(`[Vibecoder.LineCounter.Critical]   👤 Ownership: ${ownership?.owner || 'none'}`);
                    console.log(`[Vibecoder.LineCounter.Critical]   📝 Content: "${storedContent || 'no content stored'}"`);
                    console.log(`[Vibecoder.LineCounter.Critical]   ⏰ Last modified: ${ownership?.lastModified ? new Date(ownership.lastModified).toISOString() : 'never'}`);
                    
                    // Remove from tracking since line was deleted
                    docLines.delete(line);
                    
                    // Use tracked ownership to count deletions
                    if (ownership?.owner === 'manual') {
                        manualDeleted++;
                        console.log(`[Vibecoder.LineCounter.Critical] ➖ Decrementing MANUAL count for line ${line}`);
                    } else if (ownership?.owner === 'ai') {
                        aiDeleted++;
                        console.log(`[Vibecoder.LineCounter.Critical] ➖ Decrementing AI count for line ${line}`);
                    } else {
                        console.log(`[Vibecoder.LineCounter.Critical] ⚠️  WARNING: Line ${line} has no valid ownership (${ownership?.owner || 'none'}) - no decrement applied`);
                    }
                }
                
                // SIMPLIFIED: All tracked lines in deletion range have been processed above
                // Lines with meaningful content are in linesToDelete, lines without were removed from tracking
                
                // FIXED: Do NOT apply fallback logic for untracked lines
                // Untracked lines are considered pre-existing and their deletion should not affect counters
                if (linesToDelete.length === 0) {
                    if (this.DEBUG_LOGGING) {
                        console.log(`[Vibecoder.LineCounter] 📝 UNTRACKED DELETION: No tracked lines found in deletion range ${startLine}-${endLine}`);
                        console.log(`[Vibecoder.LineCounter] ✅ Pre-existing/untracked lines - deletion will NOT affect counters`);
                        console.log(`[Vibecoder.LineCounter] 🎯 This is correct behavior: only tracked lines should affect counts`);
                    }
                    
                    // Do not apply fallback logic - untracked lines are pre-existing
                    // Their deletion should not decrement any counters
                    // This fixes the issue where deleting pre-existing code incorrectly decremented counters
                }
                
                // Update counters using the new methods
                console.log(`[Vibecoder.LineCounter.Critical] 📊 FINAL COUNTER UPDATES: manual=${manualDeleted}, ai=${aiDeleted}`);
                if (manualDeleted > 0) {
                    console.log(`[Vibecoder.LineCounter.Critical] ➖ DECREMENTING MANUAL: ${manualDeleted} lines`);
                    this.decrementManualLines(documentUri, manualDeleted);
                }
                if (aiDeleted > 0) {
                    console.log(`[Vibecoder.LineCounter.Critical] ➖ DECREMENTING AI: ${aiDeleted} lines`);
                    this.decrementAILines(documentUri, aiDeleted);
                }
                
                // Adjust line numbers for remaining lines after deletion
                const deletedLineCount = endLine - startLine + 1;
                const updatedLines = new Set<number>();
                const updatedOwnership = new Map<number, LineOwnership>();
                
                docLines.forEach(lineNum => {
                    if (lineNum > endLine) {
                        // Lines after the deleted range need to be shifted up
                        const newLineNum = lineNum - deletedLineCount;
                        updatedLines.add(newLineNum);
                        const ownership = docOwnership.get(lineNum);
                        if (ownership) {
                            updatedOwnership.set(newLineNum, ownership);
                        }
                    } else if (lineNum < startLine) {
                        // Lines before the deleted range stay the same
                        updatedLines.add(lineNum);
                        const ownership = docOwnership.get(lineNum);
                        if (ownership) {
                            updatedOwnership.set(lineNum, ownership);
                        }
                    }
                    // Lines in the deleted range are already removed above
                });
                
                this.countedLines.set(documentUri, updatedLines);
                this.documentLineOwnership.set(documentUri, updatedOwnership);
                
                if (this.DEBUG_LOGGING) {
                    console.log(`[Vibecoder.LineCounter] Line adjustment complete. Shifted ${updatedLines.size} remaining lines`);
                }
            }
            
            console.log(`[Vibecoder.LineCounter.Critical] 🏁 DELETION COMPLETE: Deleted ${manualDeleted} manual, ${aiDeleted} AI lines`);
            console.log(`[Vibecoder.LineCounter.Critical] 📊 AFTER DELETION TOTALS: Manual=${this.manualLines}, AI=${this.aiLines}`);
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter.Critical] ❌ ERROR in handleLineDeletion:', error);
        }
        
        console.log(`[Vibecoder.LineCounter.Critical] 🔄 RETURNING: {manualDeleted: ${manualDeleted}, aiDeleted: ${aiDeleted}}`);
        return { manualDeleted, aiDeleted };
    }

    /**
     * Handle manual deletion by analyzing content differences rather than line numbers
     * This fixes the issue where line synchronization changes the line numbers after paste
     */
    handleManualDeletionByContent(
        documentUri: string,
        previousContent: string,
        _currentContent: string,
        change: vscode.TextDocumentContentChangeEvent
    ): { manualDeleted: number; aiDeleted: number } {
        
        console.log(`[Vibecoder.LineCounter.Critical] 🔍 CONTENT-BASED DELETION START: ${documentUri}`);
        
        let manualDeleted = 0;
        let aiDeleted = 0;
        
        try {
            const docLines = this.countedLines.get(documentUri);
            const docOwnership = this.documentLineOwnership.get(documentUri);
            const docContent = this.documentLineContent.get(documentUri);
            
            if (!docLines || !docOwnership || !docContent) {
                console.log(`[Vibecoder.LineCounter.Critical] ❌ No tracking data for content-based deletion`);
                return { manualDeleted: 0, aiDeleted: 0 };
            }
            
            console.log(`[Vibecoder.LineCounter.Critical] 📋 CONTENT DELETION DATA:
            🔹 Tracked lines: ${docLines.size}
            🔹 Ownership entries: ${docOwnership.size}
            🔹 Content entries: ${docContent.size}`);
            
            // Get the deleted content from the change
            const deletedContent = this.extractDeletedContentFromChange(previousContent, change);
            const deletedLines = deletedContent.split('\n').filter(line => line.trim() !== '');
            
            console.log(`[Vibecoder.LineCounter.Critical] 🗑️ DELETED CONTENT:
            📝 Total chars: ${deletedContent.length}
            📄 Lines: ${deletedLines.length}
            🔍 Preview: "${deletedContent.substring(0, 100)}${deletedContent.length > 100 ? '...' : ''}"`);
            
            // Find which tracked lines match the deleted content
            const linesToRemove: number[] = [];
            
            for (const [lineNumber, storedContent] of docContent.entries()) {
                // Check if this stored content exists in the deleted content
                const normalizedStored = storedContent.trim();
                const contentMatches = deletedLines.some(deletedLine => {
                    const normalizedDeleted = deletedLine.trim();
                    return normalizedDeleted === normalizedStored || 
                           normalizedDeleted.includes(normalizedStored) ||
                           normalizedStored.includes(normalizedDeleted);
                });
                
                if (contentMatches && docLines.has(lineNumber)) {
                    linesToRemove.push(lineNumber);
                    const ownership = docOwnership.get(lineNumber);
                    
                    console.log(`[Vibecoder.LineCounter.Critical] ✅ CONTENT MATCH FOUND:
                    📍 Line: ${lineNumber}
                    👤 Owner: ${ownership?.owner || 'none'}
                    📝 Content: "${normalizedStored}"`);
                    
                    if (ownership?.owner === 'manual') {
                        manualDeleted++;
                    } else if (ownership?.owner === 'ai') {
                        aiDeleted++;
                    }
                }
            }
            
            // Remove the matched lines from tracking
            for (const lineNumber of linesToRemove) {
                docLines.delete(lineNumber);
                docOwnership.delete(lineNumber);
                docContent.delete(lineNumber);
                console.log(`[Vibecoder.LineCounter.Critical] 🗑️ REMOVED from tracking: line ${lineNumber}`);
            }
            
            // Update counters
            if (manualDeleted > 0) {
                console.log(`[Vibecoder.LineCounter.Critical] ➖ DECREMENTING MANUAL: ${manualDeleted} lines`);
                this.decrementManualLines(documentUri, manualDeleted);
            }
            if (aiDeleted > 0) {
                console.log(`[Vibecoder.LineCounter.Critical] ➖ DECREMENTING AI: ${aiDeleted} lines`);
                this.decrementAILines(documentUri, aiDeleted);
            }
            
            console.log(`[Vibecoder.LineCounter.Critical] 🏁 CONTENT-BASED DELETION COMPLETE: ${manualDeleted} manual, ${aiDeleted} AI`);
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter.Critical] ❌ ERROR in content-based deletion:', error);
        }
        
        return { manualDeleted, aiDeleted };
    }

    /**
     * Extract deleted content from a change event
     */
    private extractDeletedContentFromChange(previousContent: string, change: vscode.TextDocumentContentChangeEvent): string {
        const startPos = change.range.start;
        const endPos = change.range.end;
        
        // Convert positions to absolute offsets
        const prevLines = previousContent.split('\n');
        let startOffset = 0;
        let endOffset = 0;
        
        // Calculate start offset
        for (let i = 0; i < startPos.line && i < prevLines.length; i++) {
            startOffset += prevLines[i].length + 1; // +1 for newline
        }
        startOffset += startPos.character;
        
        // Calculate end offset
        endOffset = startOffset;
        for (let i = startPos.line; i < endPos.line && i < prevLines.length; i++) {
            if (i === startPos.line) {
                endOffset += prevLines[i].length - startPos.character + 1; // +1 for newline
            } else {
                endOffset += prevLines[i].length + 1; // +1 for newline
            }
        }
        if (endPos.line < prevLines.length) {
            endOffset += endPos.character - (endPos.line === startPos.line ? startPos.character : 0);
        }
        
        return previousContent.substring(startOffset, endOffset);
    }

    /**
     * Handle Enter key press for manual line counting (disabled - real-time detection handles all counting)
     */
    handleEnterKey(_document: vscode.TextDocument, _position: vscode.Position, _currentMode: 'MANUAL' | 'AI'): boolean {
        // Enter key handler is now disabled since real-time detection handles all counting
        // This prevents double counting issues
        
        if (this.DEBUG_LOGGING) {
            console.log('[Vibecoder.LineCounter] Enter key: Handler disabled - real-time detection handles all counting');
        }
        
        return false;
    }

    /**
     * Try to detect the ownership of deleted content when tracking has lost sync
     */
    // NOTE: detectDeletedContentOwnership method removed
    // We no longer use fallback logic to guess ownership of untracked lines
    // Only explicitly tracked lines should affect counters

    /**
     * Detect if a content change represents a complete line rewrite
     */
    private isCompleteLineRewrite(contentChange: vscode.TextDocumentContentChangeEvent, document: vscode.TextDocument): boolean {
        if (contentChange.rangeLength === 0) return false; // Pure insertion, not a rewrite
        
        const startLine = contentChange.range.start.line;
        const lineText = document.lineAt(startLine).text;
        
        // Complete rewrite: starts at character 0 and extends to (or beyond) end of line
        return contentChange.range.start.character === 0 && 
               contentChange.range.end.character >= lineText.length;
    }

    /**
     * Detect if a content change represents a significant edit (4+ characters) that should increment manual counter
     */
    private isSignificantEdit(contentChange: vscode.TextDocumentContentChangeEvent): boolean {
        if (contentChange.rangeLength === 0 && contentChange.text.length >= 4) {
            // Pure insertion of 4+ characters
            return true;
        }
        
        if (contentChange.rangeLength >= 4) {
            // Deletion of 4+ characters
            return true;
        }
        
        if (contentChange.rangeLength > 0 && contentChange.text.length > 0) {
            // Replacement: check total change magnitude
            const netChange = Math.abs(contentChange.text.length - contentChange.rangeLength);
            const totalChange = contentChange.text.length + contentChange.rangeLength;
            return netChange >= 4 || totalChange >= 4;
        }
        
        return false;
    }

    /**
     * Check if a content change represents a substantial manual edit worthy of ownership transfer
     * Only transfer ownership for meaningful changes, not trivial formatting or small edits
     */
    public isSubstantialManualEdit(contentChange: vscode.TextDocumentContentChangeEvent, document: vscode.TextDocument): boolean {
        // Must have some content being replaced/modified
        if (contentChange.rangeLength === 0) {
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter.Debug] ❌ SUBSTANTIAL EDIT: Not substantial - rangeLength is 0 (pure insertion)`);
            }
            return false;
        }
        
        // Get the text being replaced and the new text
        const replacedText = document.getText(contentChange.range);
        const newText = contentChange.text;
        
        if (this.DEBUG_LOGGING) {
            console.log(`[Vibecoder.LineCounter.Debug] 🔬 SUBSTANTIAL EDIT INPUT:
            📝 Range: ${JSON.stringify(contentChange.range)}
            📝 Range length: ${contentChange.rangeLength}
            📝 Replaced text: "${replacedText.replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"
            📝 New text: "${newText.replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`);
        }
        
        // Calculate the meaningful difference in content
        const meaningfulReplacedText = this.extractMeaningfulContent(replacedText);
        const meaningfulNewText = this.extractMeaningfulContent(newText);
        
        // Calculate change magnitude (how much meaningful content changed)
        const oldLength = meaningfulReplacedText.length;
        const newLength = meaningfulNewText.length;
        const lengthDiff = Math.abs(newLength - oldLength);
        const contentDiff = meaningfulReplacedText !== meaningfulNewText;
        
        // Only trigger ownership transfer if:
        // 1. There's actual meaningful content change (not just whitespace/formatting)
        // 2. The change is substantial (>5 characters of meaningful content difference OR content is actually different)
        const isSubstantial = contentDiff && (lengthDiff > 5 || (oldLength > 0 && newLength > 0));
        
        if (this.DEBUG_LOGGING) {
            console.log(`[Vibecoder.LineCounter.Debug] 📝 SUBSTANTIAL EDIT CHECK:
            🔹 Replaced: "${replacedText.replace(/\n/g, '\\n').replace(/\r/g, '\\r')}" (meaningful: "${meaningfulReplacedText}")
            🔹 New: "${newText.replace(/\n/g, '\\n').replace(/\r/g, '\\r')}" (meaningful: "${meaningfulNewText}")
            🔹 Length diff: ${lengthDiff}, Content diff: ${contentDiff}
            🔹 Is substantial: ${isSubstantial}`);
        }
        
        return isSubstantial;
    }

    /**
     * Extract meaningful content from text, ignoring whitespace, newlines, and tabs
     */
    private extractMeaningfulContent(text: string): string {
        if (!text) return '';
        
        // Remove all whitespace, newlines, carriage returns, and tabs
        return text.replace(/[\s\n\r\t]+/g, '');
    }

    /**
     * Mark a line as having content modifications during current typing session
     */
    markLineAsModified(documentUri: string, lineNumber: number, isCompleteRewrite: boolean = false): void {
        if (!this.linesWithContentModifications.has(documentUri)) {
            this.linesWithContentModifications.set(documentUri, new Set());
        }
        this.linesWithContentModifications.get(documentUri)!.add(lineNumber);
        
        if (isCompleteRewrite) {
            if (!this.linesWithCompleteRewrites.has(documentUri)) {
                this.linesWithCompleteRewrites.set(documentUri, new Set());
            }
            this.linesWithCompleteRewrites.get(documentUri)!.add(lineNumber);
        }
        
        if (this.DEBUG_LOGGING) {
            console.log(`[Vibecoder.LineCounter] Line ${lineNumber} marked as ${isCompleteRewrite ? 'completely rewritten' : 'partially modified'} during typing session`);
        }
    }
    
    /**
     * Check if a line was modified during current typing session
     */
    wasLineModifiedInSession(documentUri: string, lineNumber: number): boolean {
        return this.linesWithContentModifications.get(documentUri)?.has(lineNumber) || false;
    }
    
    /**
     * Check if a line was completely rewritten during current typing session
     */
    wasLineCompletelyRewrittenInSession(documentUri: string, lineNumber: number): boolean {
        return this.linesWithCompleteRewrites.get(documentUri)?.has(lineNumber) || false;
    }
    
    /**
     * Clear content modification tracking for a line (called after Enter key processing)
     */
    clearLineModificationTracking(documentUri: string, lineNumber: number): void {
        this.linesWithContentModifications.get(documentUri)?.delete(lineNumber);
        this.linesWithCompleteRewrites.get(documentUri)?.delete(lineNumber);
    }
    
    /**
     * Increment manual lines directly with error handling
     */
    incrementManualLines(count: number): void {
        try {
            const oldCount = this.manualLines;
            this.manualLines += count;
            
            // Always log manual counter increments with stack trace
            console.log(`[Vibecoder.LineCounter.Debug] 🔴 MANUAL COUNTER INCREMENTED: ${oldCount} → ${this.manualLines} (+${count})`);
            console.trace('[Vibecoder.LineCounter.Debug] 📍 STACK TRACE for manual increment:');
            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] Manual lines incremented by ${count}, total: ${this.manualLines}`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error incrementing manual lines:', error);
        }
    }

    /**
     * Increment AI lines directly with error handling
     */
    incrementAILines(count: number): void {
        try {
            this.aiLines += count;
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] AI lines incremented by ${count}, total: ${this.aiLines}`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error incrementing AI lines:', error);
        }
    }

    /**
     * Decrement manual lines with error handling
     */
    decrementManualLines(documentUri: string, count: number): void {
        try {
            this.manualLines = Math.max(0, this.manualLines - count);
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] Manual lines decremented by ${count} for ${documentUri}, total: ${this.manualLines}`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error decrementing manual lines:', error);
        }
    }

    /**
     * Decrement AI lines with error handling
     */
    decrementAILines(documentUri: string, count: number): void {
        try {
            this.aiLines = Math.max(0, this.aiLines - count);
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] AI lines decremented by ${count} for ${documentUri}, total: ${this.aiLines}`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error decrementing AI lines:', error);
        }
    }

    /**
     * Get current counts
     */
    getCounts(): { manual: number; ai: number; total: number } {
        return {
            manual: this.manualLines,
            ai: this.aiLines,
            total: this.manualLines + this.aiLines
        };
    }

    /**
     * Reset all counters with memory cleanup
     */
    reset(): void {
        try {
            this.manualLines = 0;
            this.aiLines = 0;
            this.countedLines.clear();
            this.documentLineOwnership.clear();
            this.meaningfulContentCache.clear();
            
            if (this.DEBUG_LOGGING) {
                console.log('[Vibecoder.LineCounter] Reset all counters and cleared caches');
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error during reset:', error);
        }
    }

    /**
     * Clean up counted lines for a document with memory optimization
     */
    cleanupDocument(documentUri: string): void {
        try {
            this.countedLines.delete(documentUri);
            this.documentLineOwnership.delete(documentUri);
            this.documentLineContent.delete(documentUri);
            this.linesWithContentModifications.delete(documentUri);
            this.linesWithCompleteRewrites.delete(documentUri);

            
            if (this.DEBUG_LOGGING) {
                console.log(`[Vibecoder.LineCounter] Cleaned up document: ${documentUri}`);
            }
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error cleaning up document:', error);
        }
    }
    
    /**
     * Sophisticated AI change analysis using git diff algorithms
     * This handles cases where AI rewrites entire files with minimal actual changes
     */
    countLinesInAIChangeWithSophisticatedDiff(
        previousContent: string,
        currentContent: string,
        change: vscode.TextDocumentChangeEvent,
        aiDetectionConfidence: number
    ): number {
        try {
            const document = change.document;
            const documentUri = document.uri.toString();
            
            if (!previousContent) {
                console.log(`[Vibecoder.LineCounter.Critical] ⚠️ NO PREVIOUS CONTENT: Falling back to traditional counting`);
                const fallbackResult = this.countLinesInChange(change, 'AI', undefined);
                return fallbackResult.aiAdded;
            }
            
            // Check if content actually changed
            if (previousContent === currentContent) {
                console.log(`[Vibecoder.LineCounter.Debug] 📋 CONTENT IDENTICAL: No actual changes detected, counting 0 lines`);
                console.log(`[Vibecoder.LineCounter.Debug] 🔍 IDENTICAL CONTENT ANALYSIS:
                📄 Previous content (first 100 chars): "${previousContent.substring(0, 100)}${previousContent.length > 100 ? '...' : ''}"
                📄 Current content (first 100 chars): "${currentContent.substring(0, 100)}${currentContent.length > 100 ? '...' : ''}"
                🎯 This could be legitimate (no real changes) or indicate a cache timing issue that should have been fixed`);
                return 0;
            }
            
            console.log(`[Vibecoder.LineCounter.Debug] 📊 CONTENT COMPARISON:
            📄 Previous length: ${previousContent.length} chars
            📄 Current length: ${currentContent.length} chars
            🔍 Content changed: ${previousContent !== currentContent}`);
            
            // Perform sophisticated diff analysis
            const diffResult = this.diffDetector.analyzeDiff(previousContent, currentContent);
            const diffSummary = this.diffDetector.getDiffSummary(diffResult);
            
            console.log(`[Vibecoder.LineCounter.Info] 🔬 SOPHISTICATED DIFF ANALYSIS:
            📊 Traditional would count: ${this.calculateTraditionalLineCount(change)} lines
            🧬 Diff analysis found: ${diffResult.totalActualChanges} actual changes
            📈 Change ratio: ${(diffResult.changeRatio * 100).toFixed(1)}%
            🎯 Is complete rewrite: ${diffResult.isCompleteRewrite}
            📋 Summary: ${diffSummary}`);
            
            // Enhanced debugging for diff details
            console.log(`[Vibecoder.LineCounter.Debug] 🔍 DIFF DETAILS:
            ➕ Lines added: ${diffResult.actualLinesAdded}
            ➖ Lines removed: ${diffResult.actualLinesRemoved}
            🔄 Lines modified: ${diffResult.actualLinesModified}
            📋 Total changes: ${diffResult.totalActualChanges}`);
            
            // Decision logic for counting - prioritize accurate diff analysis
            let linesToCount: number;
            let reason: string;
            
            // Always prioritize diff-based counting when sophisticated analysis is enabled
            // The actualLinesAdded is the most accurate measure of new AI-generated content
            if (diffResult.actualLinesAdded > 0) {
                linesToCount = diffResult.actualLinesAdded;
                reason = 'Diff-based counting - actual new lines added';
                console.log(`[Vibecoder.LineCounter.Info] ✨ PRIORITIZING DIFF ANALYSIS: Counting ${linesToCount} actual new lines (accurate detection)`);
                
                if (diffResult.isCompleteRewrite) {
                    console.log(`[Vibecoder.LineCounter.Info] 📊 REWRITE DETECTED: Even though change ratio is ${(diffResult.changeRatio * 100).toFixed(1)}%, prioritizing actual additions over traditional count`);
                    console.log(`[Vibecoder.LineCounter.Info] 🎯 ACCURACY GAIN: Traditional would count ${this.calculateTraditionalLineCount(change)} vs diff-accurate ${linesToCount}`);
                }
            } else if (diffResult.isCompleteRewrite) {
                // Only fallback to traditional if no actual additions were detected
                linesToCount = this.calculateTraditionalLineCount(change);
                reason = 'Complete rewrite with no diff-detected additions - using traditional';
                console.log(`[Vibecoder.LineCounter.Critical] 🚨 FALLBACK TO TRADITIONAL: No additions detected in ${(diffResult.changeRatio * 100).toFixed(1)}% rewrite`);
            } else {
                linesToCount = 0;
                reason = 'No additions detected';
                console.log(`[Vibecoder.LineCounter.Debug] 📋 NO ADDITIONS: No new lines added according to diff analysis`);
            }
            
            // Track the lines that were actually added (for ownership management)
            const newlyAddedAILines = this.trackDiffBasedChanges(documentUri, diffResult, change);
            
            // CRITICAL FIX: Only increment AI counter for newly attributed lines (prevents double counting)
            if (newlyAddedAILines > 0) {
                this.aiLines += newlyAddedAILines;
                console.log(`[Vibecoder.LineCounter.Debug] 📊 INCREMENTED AI COUNTER: Added ${newlyAddedAILines} newly attributed AI lines, total now: ${this.aiLines}`);
            } else if (linesToCount > 0) {
                console.log(`[Vibecoder.LineCounter.Debug] ✅ AI MODIFICATION ONLY: ${linesToCount} lines were modified but already AI-owned, no counter increment needed`);
            }
            
            // Log final decision
            console.log(`[Vibecoder.LineCounter.Info] 🎯 FINAL AI COUNTING DECISION:
            💡 Reason: ${reason}
            📊 Lines counted: ${linesToCount}
            🤖 AI confidence: ${aiDetectionConfidence}%
            📈 Efficiency: Saved ${this.calculateTraditionalLineCount(change) - linesToCount} lines from misattribution`);
            
            // Note: Content cache is now managed by ChangeProcessor
            
            console.log(`[Vibecoder.LineCounter.Success] ✅ SOPHISTICATED DIFF COMPLETED SUCCESSFULLY: Returning ${linesToCount} AI lines`);
            return linesToCount;
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error in sophisticated diff analysis:', error);
            // Fallback to simple line counting WITHOUT marking lines (to prevent double counting)
            const fallbackLines = this.calculateTraditionalLineCount(change);
            console.log(`[Vibecoder.LineCounter.Fallback] 🚨 FALLBACK COUNTING: Using traditional count of ${fallbackLines} lines`);
            
            // Increment AI counter but don't mark lines as counted (ownership will be handled elsewhere)
            if (fallbackLines > 0) {
                this.aiLines += fallbackLines;
                console.log(`[Vibecoder.LineCounter.Fallback] 📊 FALLBACK AI COUNTER: Added ${fallbackLines} AI lines, total now: ${this.aiLines}`);
            }
            
            return fallbackLines;
        }
    }
    
    /**
     * Calculate what traditional line counting would have counted
     */
    private calculateTraditionalLineCount(change: vscode.TextDocumentChangeEvent): number {
        let totalLines = 0;
        for (const contentChange of change.contentChanges) {
            const newlineCount = (contentChange.text.match(/\n/g) || []).length;
            totalLines += newlineCount;
        }
        return totalLines;
    }
    
    /**
     * Track lines that were actually changed according to diff analysis
     * Returns the number of newly attributed AI lines (not already AI-owned)
     */
    private trackDiffBasedChanges(documentUri: string, diffResult: DiffAnalysisResult, _change: vscode.TextDocumentChangeEvent): number {
        // Track only the lines that were actually added according to diff analysis
        const addedLines = diffResult.diffDetails.filter(detail => detail.type === 'added');
        let newlyAddedAILines = 0;
        
        for (const addedLine of addedLines) {
            // Check if this line is already AI-owned
            const existingOwnership = this.getLineOwnership(documentUri, addedLine.lineNumber);
            const wasAlreadyAIOwned = existingOwnership?.owner === 'ai';
            
            this.markLineCounted(
                documentUri, 
                addedLine.lineNumber, 
                { owner: 'ai', sessionId: this.currentSessionId, lastModified: Date.now() },
                addedLine.content
            );
            
            if (!wasAlreadyAIOwned) {
                newlyAddedAILines++;
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🆕 NEW AI LINE: Line ${addedLine.lineNumber} marked as AI-owned: "${addedLine.content}"`);
            } else {
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 MODIFIED AI LINE: Line ${addedLine.lineNumber} updated (already AI-owned): "${addedLine.content}"`);
            }
        }
        
        console.log(`[Vibecoder.LineCounter.Debug] 📝 DIFF-BASED TRACKING: Marked ${addedLines.length} total lines, ${newlyAddedAILines} newly attributed to AI`);
        return newlyAddedAILines;
    }

    /**
     * Perform memory cleanup for performance optimization
     */
    performMemoryCleanup(): void {
        try {
            // Clean up closed documents
            const openDocuments = new Set(
                vscode.workspace.textDocuments.map(doc => doc.uri.toString())
            );
            
            // Remove tracking for closed documents
            for (const documentUri of this.countedLines.keys()) {
                if (!openDocuments.has(documentUri)) {
                    this.cleanupDocument(documentUri);
                }
            }
            
            // Aggressive cleanup if we exceed document limits
            if (this.countedLines.size > this.MAX_DOCUMENT_ENTRIES) {
                const documentsToClean = Array.from(this.countedLines.keys())
                    .filter(uri => !openDocuments.has(uri))
                    .slice(0, Math.max(1, this.countedLines.size - this.MAX_DOCUMENT_ENTRIES + 10));
                
                for (const documentUri of documentsToClean) {
                    this.cleanupDocument(documentUri);
                }
                
                console.log(`[Vibecoder.LineCounter] Cleaned up ${documentsToClean.length} documents to manage memory`);
            }
            
            // Check for oversized document tracking
            for (const [documentUri, lines] of this.countedLines.entries()) {
                if (lines.size > this.MAX_LINES_PER_DOCUMENT) {
                    console.warn(`[Vibecoder.LineCounter] Document ${documentUri} has ${lines.size} tracked lines, cleaning up oldest entries`);
                    // Keep only the most recent lines (assuming higher line numbers are more recent)
                    const sortedLines = Array.from(lines).sort((a, b) => b - a);
                    const linesToKeep = new Set(sortedLines.slice(0, this.MAX_LINES_PER_DOCUMENT * 0.8));
                    
                    // Clean up excess lines
                    this.countedLines.set(documentUri, linesToKeep);
                    
                    // Clean up related ownership and content data
                    const ownership = this.documentLineOwnership.get(documentUri);
                    const content = this.documentLineContent.get(documentUri);
                    
                    if (ownership) {
                        for (const lineNum of ownership.keys()) {
                            if (!linesToKeep.has(lineNum)) {
                                ownership.delete(lineNum);
                            }
                        }
                    }
                    
                    if (content) {
                        for (const lineNum of content.keys()) {
                            if (!linesToKeep.has(lineNum)) {
                                content.delete(lineNum);
                            }
                        }
                    }
                }
            }
            
            // Enhanced cache management with LRU-style cleanup
            if (this.meaningfulContentCache.size > this.MAX_CACHE_SIZE) {
                // Clear cache when it gets too large (simple approach for now)
                this.meaningfulContentCache.clear();
                if (this.DEBUG_LOGGING) {
                    console.log('[Vibecoder.LineCounter] Cleared meaningful content cache');
                }
            }
            
        } catch (error) {
            console.error('[Vibecoder.LineCounter] Error during memory cleanup:', error);
        }
    }

    /**
     * Handle redo operations when no tracked lines exist but content has been restored
     */
    private async handleRedoContentRestoration(document: vscode.TextDocument, documentUri: string): Promise<void> {
        console.log(`[Vibecoder.LineCounter] 🔄 ANALYZING REDO CONTENT RESTORATION`);

        // Check if we have stored undone ownership data
        const storedUndoneData = this.undoneOwnership.get(documentUri);
        if (!storedUndoneData || storedUndoneData.size === 0) {
            console.log(`[Vibecoder.LineCounter] ⚠️ REDO RESTORATION: No stored undone ownership data found for ${documentUri}`);
            return;
        }

        console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORATION: Found ${storedUndoneData.size} stored lines to potentially restore`);

        let restoredAILines = 0;
        let restoredManualLines = 0;
        const newLines = new Set<number>();
        const newOwnership = new Map<number, LineOwnership>();
        const newContent = new Map<number, string>();

        // Try to match stored content with current document lines
        for (const [, storedData] of storedUndoneData) {
            const storedContent = storedData.content.trim();
            
            // Search for this content in the current document
            for (let currentLineNumber = 0; currentLineNumber < document.lineCount; currentLineNumber++) {
                const currentLine = document.lineAt(currentLineNumber);
                const currentContent = currentLine.text.trim();
                
                // If content matches and line isn't already tracked
                if (currentContent === storedContent && !newLines.has(currentLineNumber)) {
                    newLines.add(currentLineNumber);
                    newOwnership.set(currentLineNumber, storedData.ownership);
                    newContent.set(currentLineNumber, currentLine.text);
                    
                    if (storedData.ownership.owner === 'ai') {
                        restoredAILines++;
                        console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORED AI LINE ${currentLineNumber}: "${currentContent.substring(0, 50)}..."`);
                    } else {
                        restoredManualLines++;
                        console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORED MANUAL LINE ${currentLineNumber}: "${currentContent.substring(0, 50)}..."`);
                    }
                    
                    break; // Found a match, move to next stored line
                }
            }
        }

        // Update tracking data structures
        this.countedLines.set(documentUri, newLines);
        this.documentLineOwnership.set(documentUri, newOwnership);
        this.documentLineContent.set(documentUri, newContent);

        // Update counters
        if (restoredAILines > 0) {
            this.aiLines += restoredAILines;
            console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORATION: Added ${restoredAILines} AI lines back, total now: ${this.aiLines}`);
        }
        
        if (restoredManualLines > 0) {
            this.manualLines += restoredManualLines;
            console.log(`[Vibecoder.LineCounter] 🔄 REDO RESTORATION: Added ${restoredManualLines} manual lines back, total now: ${this.manualLines}`);
        }

        // Clear the stored undo data since it's been used
        this.clearUndoneOwnership(documentUri);

        console.log(`[Vibecoder.LineCounter] ✅ REDO CONTENT RESTORATION COMPLETE: ${restoredAILines} AI + ${restoredManualLines} manual lines restored`);
    }

    /**
     * Debug method to get line tracking info
     */
    getLineTrackingInfo(documentUri: string): {
        countedLines: number[];
        ownership: Map<number, LineOwnership>;
    } {
        const countedLines = Array.from(this.countedLines.get(documentUri) || []).sort((a, b) => a - b);
        const ownership = this.documentLineOwnership.get(documentUri) || new Map();
        
        return { countedLines, ownership };
    }
}