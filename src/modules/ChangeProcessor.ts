import * as vscode from 'vscode';
import { HybridModeDetector } from './HybridModeDetector';
import { AIDetector } from './AIDetector';
import { LineCounter } from './LineCounter';
import { OwnershipManager } from './OwnershipManager';
import { SessionManager } from './SessionManager';

export class ChangeProcessor {
    private processingCount = 0;
    private readonly MAX_CONCURRENT_PROCESSING = 5;
    
    // Performance and resilience improvements
    private processingQueue: Array<{ event: vscode.TextDocumentChangeEvent; timestamp: number }> = [];
    private readonly MAX_QUEUE_SIZE = 100;
    private readonly PROCESSING_TIMEOUT = 5000; // 5 seconds
    private failureCount = 0;
    private readonly MAX_FAILURES = 10;
    private circuitBreakerOpen = false;
    private lastFailureTime = 0;
    private readonly CIRCUIT_BREAKER_TIMEOUT = 30000; // 30 seconds
    
    // Performance metrics
    private metrics = {
        processedEvents: 0,
        failures: 0,
        averageProcessingTime: 0,
        queueSize: 0
    };
    
    // Document content caching for diff analysis - stores content AFTER each change
    private documentContentCache: Map<string, string> = new Map();
    
    constructor(
        private hybridModeDetector: HybridModeDetector,
        private aiDetector: AIDetector,
        private lineCounter: LineCounter,
        private ownershipManager: OwnershipManager,
        private sessionManager: SessionManager
    ) {
        // Set up document lifecycle management
        this.setupDocumentLifecycle();
    }

    /**
     * Set up document lifecycle management for content caching
     */
    private setupDocumentLifecycle(): void {
        // Initialize cache for documents when they are opened
        vscode.workspace.onDidOpenTextDocument((document) => {
            const documentUri = document.uri.toString();
            const content = document.getText();
            this.documentContentCache.set(documentUri, content);
            console.log(`[Vibecoder.ChangeProcessor.Debug] 📂 DOCUMENT OPENED: Initialized cache for ${documentUri} (${content.length} chars)`);
        });

        // Clean up cache when documents are closed
        vscode.workspace.onDidCloseTextDocument((document) => {
            const documentUri = document.uri.toString();
            this.documentContentCache.delete(documentUri);
            console.log(`[Vibecoder.ChangeProcessor.Debug] 📂 DOCUMENT CLOSED: Cleaned cache for ${documentUri}`);
        });
    }

    /**
     * Initialize cache for already open documents (called during extension activation)
     */
    initializeCacheForOpenDocuments(): void {
        const openDocuments = vscode.workspace.textDocuments;
        console.log(`[Vibecoder.ChangeProcessor.Debug] 🚀 INITIALIZING CACHE: ${openDocuments.length} open documents`);
        
        for (const document of openDocuments) {
            const documentUri = document.uri.toString();
            const content = document.getText();
            this.documentContentCache.set(documentUri, content);
            console.log(`[Vibecoder.ChangeProcessor.Debug] 📄 CACHED: ${documentUri} (${content.length} chars)`);
        }
    }

    /**
     * Process a text document change with enhanced resilience and performance
     */
    async processChange(event: vscode.TextDocumentChangeEvent): Promise<void> {
        console.log(`[VibecoderInfo.ChangeProcessor] 🎯 ENTRY POINT: processChange called with ${event.contentChanges.length} changes`);
        const startTime = Date.now();
        
        try {
            // Circuit breaker check
            if (this.circuitBreakerOpen) {
                if (Date.now() - this.lastFailureTime > this.CIRCUIT_BREAKER_TIMEOUT) {
                    this.circuitBreakerOpen = false;
                    this.failureCount = 0;
                    console.log('[Vibecoder.ChangeProcessor] Circuit breaker reset');
                } else {
                    console.warn('[Vibecoder.ChangeProcessor] Circuit breaker open - dropping event');
                    return;
                }
            }

            // Input validation
            if (!this.validateEvent(event)) {
                return;
            }

            // Queue management for performance
        if (this.processingCount >= this.MAX_CONCURRENT_PROCESSING) {
                this.queueEvent(event);
            return;
        }
        
            await this.processEventWithTimeout(event, startTime);
            
        } catch (error) {
            this.handleProcessingFailure(error);
        }
    }

    /**
     * Validate event input
     */
    private validateEvent(event: vscode.TextDocumentChangeEvent): boolean {
        if (!event) {
            console.warn('[Vibecoder.ChangeProcessor] Null event received');
            return false;
        }
        
        if (!event.document || event.document.isClosed) {
            console.warn('[Vibecoder.ChangeProcessor] Document is closed or invalid');
            return false;
        }
        
        if (event.contentChanges.length === 0) {
            return false; // Nothing to process
        }
        
        if (event.contentChanges.length > 50) {
            console.warn('[Vibecoder.ChangeProcessor] Suspicious large number of changes:', event.contentChanges.length);
            return false; // Potential abuse
        }
        
        return true;
    }

    /**
     * Queue event for later processing
     */
    private queueEvent(event: vscode.TextDocumentChangeEvent): void {
        if (this.processingQueue.length >= this.MAX_QUEUE_SIZE) {
            // Remove oldest events
            this.processingQueue.shift();
            console.warn('[Vibecoder.ChangeProcessor] Queue full, dropping oldest event');
        }
        
        this.processingQueue.push({ event, timestamp: Date.now() });
        this.metrics.queueSize = this.processingQueue.length;
        
        // Process queue in background
        setTimeout(() => this.processQueue(), 10);
    }

    /**
     * Process queued events
     */
    private async processQueue(): Promise<void> {
        while (this.processingQueue.length > 0 && this.processingCount < this.MAX_CONCURRENT_PROCESSING) {
            const queueItem = this.processingQueue.shift();
            if (queueItem) {
                // Skip old events
                if (Date.now() - queueItem.timestamp > 5000) {
                    console.warn('[Vibecoder.ChangeProcessor] Dropping stale queued event');
                    continue;
                }
                
                await this.processEventWithTimeout(queueItem.event, queueItem.timestamp);
            }
        }
        this.metrics.queueSize = this.processingQueue.length;
    }

    /**
     * Process event with timeout protection
     */
    private async processEventWithTimeout(event: vscode.TextDocumentChangeEvent, startTime: number): Promise<void> {
        this.processingCount++;
        
        try {
            // Create timeout promise
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error('Processing timeout')), this.PROCESSING_TIMEOUT);
            });

            // Race between processing and timeout
            await Promise.race([
                this.processEventCore(event),
                timeoutPromise
            ]);

            // Update metrics
            this.metrics.processedEvents++;
            const processingTime = Date.now() - startTime;
            this.metrics.averageProcessingTime = 
                (this.metrics.averageProcessingTime * (this.metrics.processedEvents - 1) + processingTime) / this.metrics.processedEvents;

        } catch (error) {
            this.handleProcessingFailure(error);
        } finally {
            this.processingCount--;
        }
    }

    /**
     * Core processing logic (extracted for clarity)
     */
    private async processEventCore(event: vscode.TextDocumentChangeEvent): Promise<void> {
        console.log(`[VibecoderInfo.ChangeProcessor] 🚀 STARTING CORE PROCESSING: ${event.contentChanges.length} change(s)`);
        
        const documentUri = event.document.uri.toString();
        
        // CRITICAL FIX: event.document.getText() returns POST-change content, not PRE-change!
        // We need to properly reconstruct the previous content from the cache or by applying inverse changes
        const currentContent = event.document.getText(); // This is POST-change content
        let previousContent = this.documentContentCache.get(documentUri);
        
        // If no cached content, this is the first change for this document
        if (previousContent === undefined) {
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🆕 FIRST CHANGE for document, using empty baseline`);
            // For the very first change to a document, we have no previous content to diff against
            // Use empty string as previousContent to indicate no baseline
            previousContent = '';
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 BASELINE SET: empty string for initial change`);
        }
        
        // CRITICAL FIX: The cached content should be the ACTUAL previous content (pre-change)
        // If we have cached content, it should represent the state before this change event
        const previousContentSnapshot = String(previousContent);
        const currentContentSnapshot = String(currentContent);
        
        console.log(`[Vibecoder.ChangeProcessor.Debug] 📸 CONTENT COMPARISON SETUP (BEFORE cache update):
        📄 Previous: ${previousContentSnapshot.length} chars
        📄 Current: ${currentContentSnapshot.length} chars
        🔍 Has previous: ${previousContentSnapshot.length > 0}
        🔍 Content changed: ${previousContentSnapshot !== currentContentSnapshot}`);
        
        // CRITICAL: Check if content is identical BUT there were actual VS Code changes
        // This can happen during redo operations where content returns to previous state
        const hasVSCodeChanges = event.contentChanges.length > 0 && 
            event.contentChanges.some(change => change.rangeLength > 0 || change.text.length > 0);
            
        if (previousContentSnapshot === currentContentSnapshot) {
            if (!hasVSCodeChanges) {
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🚫 CONTENT IDENTICAL: Skipping all processing - no actual changes detected`);
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔍 CONTENT IDENTICAL ANALYSIS:
                📄 This indicates either:
                1. A VS Code event fired without actual content changes
                2. Multiple rapid events with same final state
                3. Cache timing issue (should be fixed)
                ✅ SAFE TO SKIP: No line counting or ownership changes needed`);
                // Still update cache for consistency, but don't process changes
                this.documentContentCache.set(documentUri, currentContent);
                return;
            } else {
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 CONTENT IDENTICAL BUT VS CODE CHANGES DETECTED: This could be a REDO operation`);
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📄 VS Code changes: ${event.contentChanges.length} change(s), proceeding with AI detection for potential undo/redo`);
                // Don't return - continue processing as this might be undo/redo
            }
        }
        
        // NOW update cache with the CURRENT (post-change) content for the NEXT change event
        this.documentContentCache.set(documentUri, currentContent);
        console.log(`[Vibecoder.ChangeProcessor.Debug] 💾 CACHE UPDATE AFTER COMPARISON: ${documentUri} (${currentContent.length} chars)`);
        
        // Detect AI behavior with clipboard verification using snapshots
        const detectionResult = await this.aiDetector.detectAIBehavior(event, previousContentSnapshot, currentContentSnapshot);
        
        console.log(`[VibecoderInfo.ChangeProcessor] 🧠 AI DETECTION COMPLETE: ${detectionResult.isAI ? 'AI' : 'MANUAL'} (${detectionResult.confidence}%)`);
        
        // CENTRALIZED UNDO/REDO HANDLING: Handle all undo/redo operations here before routing to insertion/deletion
        if (detectionResult?.isUndo === true || detectionResult?.isRedo === true) {
            const operationType = detectionResult.isRedo ? 'REDO' : 'UNDO';
            console.log(`[Vibecoder.ChangeProcessor] 🔄 ${operationType} OPERATION DETECTED: Handling centrally, reason: "${detectionResult.reason}"`);
            
            if (detectionResult.isRedo) {
                // For REDO operations: Allow normal line matching to detect restored AI content
                console.log(`[Vibecoder.ChangeProcessor] ↪️ REDO: Using normal synchronization to detect restored AI lines`);
                await this.lineCounter.synchronizeLineTracking(event.document, { 
                    reason: detectionResult.reason || 'redo operation detected' 
                    // Note: No isUndo context, allowing normal line matching and AI line detection
                });
            } else {
                // For UNDO operations: Use undo context to prevent false line re-matching
                console.log(`[Vibecoder.ChangeProcessor] ↩️ UNDO: Using undo context to prevent false line re-matching`);
                await this.lineCounter.synchronizeLineTracking(event.document, { 
                    isUndo: true, 
                    reason: detectionResult.reason || 'undo operation detected' 
                });
            }
            
            // Update session totals immediately after undo/redo processing
            const counts = this.lineCounter.getCounts();
            this.sessionManager.updateCurrentSession({
                humanWrittenLines: counts.manual,
                agentGeneratedLines: counts.ai,
                totalLines: counts.ai + counts.manual
            });
            
            console.log(`[Vibecoder.ChangeProcessor] ✅ ${operationType} COMPLETED: AI=${counts.ai}, Manual=${counts.manual}`);
            
            // Early return - skip normal insertion/deletion processing for undo/redo operations
            return;
        }
            
            // Update hybrid mode
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 CALLING HybridModeDetector.processChange with isAI=${detectionResult.isAI}`);
            const modeBefore = this.hybridModeDetector.getCurrentMode();
            this.hybridModeDetector.processChange(detectionResult.isAI);
            const currentMode = this.hybridModeDetector.getCurrentMode();
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 MODE TRANSITION: ${modeBefore} → ${currentMode}`);
            
        // Note: AI detection result will be passed to handlers as needed
        console.log(`[VibecoderInfo.ChangeProcessor] 📊 CURRENT MODE: ${currentMode}`);
        
        // Handle immediate line shifts (e.g., Enter key pressed above tracked lines)
        this.handleImmediateLineShifts(event);
        
        // Check if we need to synchronize line tracking (handles Copilot "Keep" scenarios)
        this.checkAndSynchronizeLineTracking(event);
            
            // Process each content change
            for (const change of event.contentChanges) {
                try {
                console.log(`[VibecoderInfo.ChangeProcessor] 🔍 PROCESSING CHANGE:
                📝 Text: "${change.text}"
                📍 Range: ${JSON.stringify(change.range)}
                🔢 Range length: ${change.rangeLength}
                ❓ Is deletion: ${change.text === ''}`);
                
                if (change.text === '' && change.rangeLength > 0) {
                    // Handle deletion - must have empty text AND content was actually removed
                    console.log(`[VibecoderInfo.ChangeProcessor] 🗑️ DELETION DETECTED: Calling handleDeletion for empty text change`);
                        await this.handleDeletion(event.document, change, detectionResult, previousContentSnapshot, currentContentSnapshot);
                    } else {
                        // Handle insertion/modification
                        await this.handleInsertion(event.document, change, currentMode, detectionResult, previousContentSnapshot, currentContentSnapshot);
                    }
                } catch (changeError) {
                console.error('[Vibecoder.ChangeProcessor] Error processing individual change:', changeError);
                throw changeError; // Bubble up for circuit breaker
                }
            }
            
            // Update session totals
            const counts = this.lineCounter.getCounts();
            console.log(`[Vibecoder.ChangeProcessor.Debug] 📊 UPDATING SESSION with LineCounter counts:`, {
                manual: counts.manual,
                ai: counts.ai,
                total: counts.total
            });
            this.sessionManager.updateCurrentSession({
                humanWrittenLines: counts.manual,
                agentGeneratedLines: counts.ai,
                totalLines: counts.total
            });
            
            // Note: Cache was already updated immediately after getting currentContent to prevent race conditions
    }

    /**
     * Handle processing failures with circuit breaker
     */
    private handleProcessingFailure(error: any): void {
        this.failureCount++;
        this.metrics.failures++;
        this.lastFailureTime = Date.now();
        
        console.error('[Vibecoder.ChangeProcessor] Processing failure:', error);
        
        if (this.failureCount >= this.MAX_FAILURES) {
            this.circuitBreakerOpen = true;
            console.error('[Vibecoder.ChangeProcessor] Circuit breaker opened due to repeated failures');
        }
    }

    /**
     * Get performance metrics
     */
    getMetrics() {
        return {
            ...this.metrics,
            processingCount: this.processingCount,
            failureCount: this.failureCount,
            circuitBreakerOpen: this.circuitBreakerOpen
        };
    }

    /**
     * Handle immediate line shifts (e.g., pressing Enter above tracked lines)
     */
    private handleImmediateLineShifts(event: vscode.TextDocumentChangeEvent): void {
        try {
            for (const change of event.contentChanges) {
                const documentUri = event.document.uri.toString();
                const startLine = change.range.start.line;
                const endLine = change.range.end.line;
                const text = change.text;
                const rangeLength = change.rangeLength;
                
                // Count newlines in the inserted text
                const newlineCount = (text.match(/\n/g) || []).length;
                
                if (rangeLength === 0 && newlineCount > 0) {
                    // INSERTION: Text contains newlines and nothing was deleted
                    console.log(`[VibecoderInfo.ChangeProcessor] ↕️ LINE INSERTION detected at line ${startLine}: ${newlineCount} new lines added`);
                    console.log(`[VibecoderInfo.ChangeProcessor] ↕️ Text preview: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`);
                    
                    // Shift all tracked lines at and below the insertion point
                    // Fixed: Use startLine directly as the reference point
                    this.lineCounter.shiftLinesDown(documentUri, startLine, newlineCount);
                    
                } else if (text === '' && rangeLength > 0 && startLine !== endLine) {
                    // DELETION: Content was deleted across multiple lines
                    const linesDeleted = endLine - startLine;
                    
                    console.log(`[Vibecoder.ChangeProcessor] ↕️ MULTI-LINE DELETION from ${startLine} to ${endLine} - shifting ${linesDeleted} lines up`);
                    
                    // Shift all tracked lines up to fill the gap
                    this.lineCounter.shiftLinesUp(documentUri, endLine, linesDeleted);
                    
                } else if (rangeLength > 0 && newlineCount > 0) {
                    // REPLACEMENT: Content was replaced with text containing newlines
                    const replacedLines = endLine - startLine;
                    const netLineChange = newlineCount - replacedLines;
                    
                    if (netLineChange > 0) {
                        console.log(`[Vibecoder.ChangeProcessor] ↕️ LINE REPLACEMENT with net insertion: ${netLineChange} lines added at line ${startLine}`);
                        this.lineCounter.shiftLinesDown(documentUri, startLine, netLineChange);
                    } else if (netLineChange < 0) {
                        console.log(`[Vibecoder.ChangeProcessor] ↕️ LINE REPLACEMENT with net deletion: ${Math.abs(netLineChange)} lines removed from line ${startLine}`);
                        this.lineCounter.shiftLinesUp(documentUri, startLine + newlineCount, Math.abs(netLineChange));
                    }
                    // If netLineChange === 0, no shifting needed
                }
            }
        } catch (error) {
            console.error('[Vibecoder.ChangeProcessor] Error handling immediate line shifts:', error);
        }
    }

    /**
     * Check if line tracking is out of sync and synchronize if needed
     */
    private checkAndSynchronizeLineTracking(event: vscode.TextDocumentChangeEvent): void {
        try {
            // Detect if this might be a "Keep" operation from Copilot
            // These typically have many content changes or large insertions followed by reorganization
            const hasMultipleChanges = event.contentChanges.length > 5;
            const hasLargeInsertion = event.contentChanges.some(change => 
                change.text.length > 200 || (change.text.match(/\n/g) || []).length > 5
            );
            
            if (hasMultipleChanges || hasLargeInsertion) {
                console.log(`[Vibecoder.ChangeProcessor] 🔄 POTENTIAL REORGANIZATION DETECTED - triggering sync check`);
                console.log(`[Vibecoder.ChangeProcessor] 📊 Changes: ${event.contentChanges.length}, Has large insertion: ${hasLargeInsertion}`);
                
                // Small delay to let all changes settle
                setTimeout(async () => {
                    await this.lineCounter.synchronizeLineTracking(event.document);
                }, 100);
            }
        } catch (error) {
            console.error('[Vibecoder.ChangeProcessor] Error in synchronization check:', error);
        }
    }

    /**
     * Handle text insertion
     */
    private async handleInsertion(
        document: vscode.TextDocument,
        change: vscode.TextDocumentContentChangeEvent,
        currentMode: 'MANUAL' | 'AI',
        detectionResult?: any,
        previousContent?: string,
        currentContent?: string
    ): Promise<void> {
        const documentUri = document.uri.toString();
        const startLine = change.range.start.line;
        
        // Check for ownership transfer for substantial manual operations
        let ownershipTransferred = false;

        // Check if we're modifying existing lines (both manual and AI modes can edit existing content)
        // Only transfer ownership for actual content modifications, not pure line insertions (Enter key)
        const isPureNewlineInsertion = change.text === '\n' || change.text === '\r\n';
        const isContentModification = change.text.length > 0 && !isPureNewlineInsertion && change.rangeLength > 0;
        
        // Check if sophisticated diff analysis will be used for this change (AI mode with content)
        const config = vscode.workspace.getConfiguration('vibecodetracker');
        const useSophisticatedDiff = config.get('enableSophisticatedDiffAnalysis', true);
        const willUseSophisticatedDiff = currentMode === 'AI' && useSophisticatedDiff && previousContent && currentContent;
        
        if (isContentModification) {
            const linesAffected = Math.max(1, (change.text.match(/\n/g) || []).length + 1);
            let manualEditCount = 0;
            let aiEditCount = 0;
            
            console.log(`[VibecoderInfo.ChangeProcessor] 🔄 CONTENT MODIFICATION detected in ${currentMode} mode: modifying existing content (rangeLength: ${change.rangeLength})`);
            
            // CHECK FOR UNDO OPERATION: If this is an undo (manual mode + large replacement), handle as line deletion
            const isLargeReplacement = change.rangeLength > 100; // Large amount of content being replaced
            const isUndoOperation = currentMode === 'MANUAL' && detectionResult?.isAI === false && 
                                  (detectionResult?.reason?.toLowerCase().includes('undo') || 
                                   detectionResult?.reason?.toLowerCase().includes('reduction') || 
                                   detectionResult?.reason?.toLowerCase().includes('reversal') ||
                                   detectionResult?.isUndo === true);
            
            // DEBUG: Log undo detection criteria
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🔍 UNDO DETECTION CHECK:
            🔄 currentMode: ${currentMode}
            🤖 detectionResult.isAI: ${detectionResult?.isAI}
            📝 detectionResult.reason: "${detectionResult?.reason || 'undefined'}"
            🏷️ detectionResult.isUndo: ${detectionResult?.isUndo}
            📏 isLargeReplacement: ${isLargeReplacement} (rangeLength: ${change.rangeLength})
            ✅ isUndoOperation: ${isUndoOperation}`);
            
            if (isUndoOperation && isLargeReplacement) {
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 UNDO OPERATION DETECTED: Handling line ownership preservation for undo/redo cycle`);
                
                // For undo operations, we need to handle ownership more carefully to support proper redo
                const startLineRange = change.range.start.line;
                const endLineRange = change.range.end.line;
                
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📍 UNDO RANGE: lines ${startLineRange} to ${endLineRange} (${endLineRange - startLineRange + 1} lines affected)`);
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📝 CHANGE DETAILS: rangeLength=${change.rangeLength}, text.length=${change.text.length}`);
                const beforeCounts = this.lineCounter.getCounts();
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📊 BEFORE UNDO: AI=${beforeCounts.ai}, Manual=${beforeCounts.manual}`);
                
                // Store information about what's being undone for potential redo
                const undoneOwnership = new Map<number, { ownership: any, content: string }>();
                let aiLinesRemoved = 0;
                
                for (let line = startLineRange; line <= endLineRange; line++) {
                    const existingOwnership = this.ownershipManager.getOwnership(documentUri, line);
                    const lineContent = line < document.lineCount ? document.lineAt(line).text : '<line out of range>';
                    
                    console.log(`[Vibecoder.ChangeProcessor.Debug] 📋 Checking line ${line}: owner="${existingOwnership?.owner || 'none'}", content="${lineContent.substring(0, 40)}..."`);
                    
                    if (existingOwnership?.owner === 'ai') {
                        // Store both ownership and content for potential redo restoration
                        undoneOwnership.set(line, { 
                            ownership: existingOwnership, 
                            content: lineContent 
                        });
                        
                        // Temporarily remove AI ownership and decrement AI counter
                        this.ownershipManager.removeOwnership(documentUri, line);
                        this.lineCounter.decrementAILines(documentUri, 1);
                        aiLinesRemoved++;
                        console.log(`[Vibecoder.ChangeProcessor.Debug] ➖ Temporarily removed AI line ${line} due to undo (stored for redo): "${lineContent.substring(0, 40)}..."`);
                    }
                }
                
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📋 UNDO SUMMARY: Found ${aiLinesRemoved} AI-owned lines out of ${endLineRange - startLineRange + 1} lines in undo range`);
                
                if (aiLinesRemoved > 0) {
                    console.log(`[Vibecoder.ChangeProcessor] 🔄 UNDO PROCESSED: Temporarily removed ${aiLinesRemoved} AI lines (ownership preserved for redo)`);
                    const afterCounts = this.lineCounter.getCounts();
                    console.log(`[Vibecoder.ChangeProcessor.Debug] 📊 AFTER UNDO: AI=${afterCounts.ai}, Manual=${afterCounts.manual}`);
                    ownershipTransferred = true; // Prevent normal line counting
                    
                    // Store the undone ownership information for potential redo restoration
                    // This will be used by the LineCounter synchronization logic
                    this.lineCounter.storeUndoneOwnership(documentUri, undoneOwnership);
                    
                    // Add change event for undo operation
                    this.sessionManager.addChangeEvent({
                        fileUri: documentUri,
                        changeType: 'manual',
                        linesAdded: 0,
                        linesDeleted: aiLinesRemoved,
                        ownership: 'transferred'
                    });
                }
            } else {
                // Normal content modification handling (not an undo)
                // Determine if this is a complete rewrite (replacing entire line content) or partial edit
                const isCompleteRewrite = change.rangeLength > 0 && change.range.start.character === 0 && 
                                         change.range.end.character >= document.lineAt(startLine).text.length;
                
                for (let line = startLine; line < startLine + linesAffected; line++) {
                    const existingOwnership = this.ownershipManager.getOwnership(documentUri, line);
                    
                    if (currentMode === 'MANUAL') {
                        // Manual mode editing existing lines
                        if (existingOwnership?.owner === 'ai') {
                            if (isCompleteRewrite) {
                                // Complete rewrite: AI -1, Manual +1 (full transfer)
                                this.ownershipManager.transferOwnership(documentUri, line, 'manual');
                                console.log(`[VibecoderInfo.ChangeProcessor] Complete manual rewrite of AI line ${line}`);
                            } else {
                                // Partial edit: Only increment manual counter for substantial edits
                                const isSubstantialEdit = this.lineCounter.isSubstantialManualEdit(change, document);
                                if (isSubstantialEdit) {
                                    this.ownershipManager.markManualEdit(documentUri, line);
                                    manualEditCount++;
                                    console.log(`[VibecoderInfo.ChangeProcessor] Substantial manual edit of AI line ${line} - Manual +1`);
                                } else {
                                    console.log(`[VibecoderInfo.ChangeProcessor] Non-substantial manual edit of AI line ${line} - no counter change`);
                                }
                            }
                        }
                    } else if (currentMode === 'AI') {
                        // AI mode editing existing lines
                        if (existingOwnership?.owner === 'manual') {
                            if (isCompleteRewrite) {
                                // Complete rewrite: Manual -1, AI +1 (full transfer)
                                this.ownershipManager.transferOwnership(documentUri, line, 'ai');
                                console.log(`[VibecoderInfo.ChangeProcessor] Complete AI rewrite of manual line ${line}`);
                            } else {
                                // Partial edit: Manual stays, AI +1 
                                if (!willUseSophisticatedDiff) {
                                    this.ownershipManager.markAIEdit(documentUri, line);
                                    aiEditCount++;
                                } else {
                                    console.log(`[Vibecoder.ChangeProcessor.Debug] 🚫 SKIPPING markAIEdit for line ${line} - sophisticated diff will handle counting`);
                                }
                            }
                        }
                    }
                }
            }
            
            if (manualEditCount > 0) {
                ownershipTransferred = true; // Set flag to prevent double counting
                console.log(`[VibecoderInfo.ChangeProcessor] Manual edits on ${manualEditCount} AI lines - AI preserved, Manual +${manualEditCount}`);

                // Add change event for manual edits
                this.sessionManager.addChangeEvent({
                    fileUri: documentUri,
                    changeType: 'manual',
                    linesAdded: manualEditCount,
                    linesDeleted: 0,
                    ownership: 'manual_edit'
                });
            }
            
            if (aiEditCount > 0) {
                ownershipTransferred = true; // Set flag to prevent double counting
                console.log(`[VibecoderInfo.ChangeProcessor] AI edits on ${aiEditCount} manual lines - Manual preserved, AI +${aiEditCount}`);

                // Add change event for AI edits
                this.sessionManager.addChangeEvent({
                    fileUri: documentUri,
                    changeType: 'ai',
                    linesAdded: aiEditCount,
                    linesDeleted: 0,
                    ownership: 'ai_edit'
                });
            }
        } else if (isPureNewlineInsertion) {
            console.log(`[VibecoderInfo.ChangeProcessor] 📝 PURE NEWLINE INSERTION detected: only shifting lines, no ownership transfer`);
            console.log(`[VibecoderInfo.ChangeProcessor] 📍 Pure newline at line ${startLine}, current mode: ${currentMode}`);
            console.log(`[VibecoderInfo.ChangeProcessor] 🚫 Skipping countLinesInChange to prevent incorrect ownership changes`);
        }

        // Count lines only for new content (not ownership transfers) and not pure newlines
        if (!ownershipTransferred && change.text.length > 0 && !isPureNewlineInsertion) {
            let lineResult: { manualAdded: number; aiAdded: number };
            
            console.log(`[Vibecoder.ChangeProcessor.Debug] 📊 LINE COUNTING START:
            🔄 ownershipTransferred: ${ownershipTransferred}
            📝 change.text.length: ${change.text.length}
            🚫 isPureNewlineInsertion: ${isPureNewlineInsertion}
            🤖 currentMode: ${currentMode}`);
            
            // Use sophisticated diff analysis for AI changes when enabled
            if (willUseSophisticatedDiff) {
                console.log(`[VibecoderInfo.ChangeProcessor] 🔬 Using sophisticated diff-based AI analysis`);
                console.log(`[Vibecoder.ChangeProcessor.Debug] ⚠️ PREVENTING DOUBLE COUNTING: Sophisticated diff will handle all AI counting`);
                
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📊 CONTENT DIFF SETUP:
                🔹 Previous content length: ${previousContent.length}
                🔹 Current content length: ${currentContent.length}  
                🔹 Content equal: ${previousContent === currentContent}
                🔹 Change text: "${change.text?.substring(0, 100)}${(change.text?.length || 0) > 100 ? '...' : ''}"
                🔹 Change size: ${change.text?.length || 0} chars`);
                
                // Use sophisticated diff analysis for AI changes
                    const aiCountedLines = this.lineCounter.countLinesInAIChangeWithSophisticatedDiff(
                        previousContent,
                        currentContent,
                        { document, contentChanges: [change] } as any,
                        detectionResult?.confidence || 0
                    );
                    lineResult = { manualAdded: 0, aiAdded: aiCountedLines };
            } else {
                console.log(`[VibecoderInfo.ChangeProcessor] 📊 Using traditional counting (mode: ${currentMode})`);
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 TRADITIONAL COUNT REASON:
                🔹 Mode: ${currentMode}
                🔹 UseSophisticatedDiff: ${useSophisticatedDiff}
                🔹 Has previousContent: ${!!previousContent}
                🔹 Has currentContent: ${!!currentContent}`);
                
                lineResult = this.lineCounter.countLinesInChange(
                    { document, contentChanges: [change] } as any,
                    currentMode,
                    detectionResult
                );
            }

            // Ownership is now set directly in LineCounter.markLineCounted during countLinesInChange

            // Add change event
            if (lineResult.manualAdded > 0 || lineResult.aiAdded > 0) {
                this.sessionManager.addChangeEvent({
                    fileUri: documentUri,
                    changeType: currentMode === 'AI' ? 'ai' : 'manual',
                    linesAdded: lineResult.aiAdded + lineResult.manualAdded,
                    linesDeleted: 0,
                    ownership: ownershipTransferred ? 'transferred' : 'new'
                });
            }
        }
        
        // Handle line insertion adjustments for ownership tracking
        if ((change.text.match(/\n/g) || []).length > 0) {
            this.ownershipManager.handleLineInsertion(
                documentUri,
                startLine + 1,
                (change.text.match(/\n/g) || []).length
            );
        }
    }

    /**
     * Handle text deletion
     */
    private async handleDeletion(
        document: vscode.TextDocument,
        change: vscode.TextDocumentContentChangeEvent,
        detectionResult?: any,
        previousContent?: string,
        currentContent?: string
    ): Promise<void> {
        const documentUri = document.uri.toString();
        const startLine = change.range.start.line;
        const endLine = change.range.end.line;
        
        console.log(`[Vibecoder.ChangeProcessor] 🗑️ DELETION ANALYSIS:
        📍 Range: line ${startLine} to ${endLine}
        📊 Change range: ${JSON.stringify(change.range)}
        📝 Text being deleted: "${change.text}"
        🔢 Range length: ${change.rangeLength}`);

        // Check if this is an undo operation (Ctrl+Z detection)
        if (detectionResult?.isUndo) {
            console.log(`[Vibecoder.ChangeProcessor.Debug] ↩️ UNDO OPERATION: Handling special decrement logic for AI lines`);
            // For undo operations, we need to identify which lines were originally AI-generated
            // and decrement only those from the AI counter
            await this.handleUndoDeletion(document, change, startLine, endLine);
            return; // Early return for undo operations
        }

        // Check if this is a manual deletion (user deliberately deleting content they created/pasted)
        const isManualDeletion = !detectionResult.isAI && detectionResult.confidence >= 50;
        if (isManualDeletion) {
            console.log(`[Vibecoder.ChangeProcessor.Debug] ✂️ MANUAL DELETION: User is manually deleting content (confidence: ${detectionResult.confidence}%)`);
        }

        // Calculate how many lines were actually deleted
        const deletedLineCount = endLine - startLine;
        console.log(`[Vibecoder.ChangeProcessor] 📐 Calculated deleted line count: ${deletedLineCount}`);
        
        if (deletedLineCount > 0) {
            // For manual deletions, we need to find which tracked lines are actually being deleted
            // by checking the content rather than just line numbers
            if (isManualDeletion && previousContent && currentContent) {
                console.log(`[Vibecoder.ChangeProcessor.Debug] 🔍 MANUAL DELETION: Finding tracked lines by content analysis`);
                const deletionResult = this.lineCounter.handleManualDeletionByContent(
                    documentUri, 
                    previousContent, 
                    currentContent, 
                    change
                );
                console.log(`[Vibecoder.ChangeProcessor] Manual content-based deletion: ${deletionResult.manualDeleted} manual, ${deletionResult.aiDeleted} AI lines`);
                
                // Add change event if lines were deleted
                if (deletionResult.manualDeleted > 0 || deletionResult.aiDeleted > 0) {
                    this.sessionManager.addChangeEvent({
                        fileUri: documentUri,
                        changeType: deletionResult.manualDeleted > deletionResult.aiDeleted ? 'manual' : 'ai',
                        linesAdded: 0,
                        linesDeleted: deletionResult.manualDeleted + deletionResult.aiDeleted
                    });
                }
            } else {
                // Multi-line deletion - use LineCounter's comprehensive deletion handling
                const deletionResult = this.lineCounter.handleLineDeletion(documentUri, startLine, endLine);
                
                console.log(`[Vibecoder.ChangeProcessor] Multi-line deletion: ${deletionResult.manualDeleted} manual, ${deletionResult.aiDeleted} AI lines`);
                
                // Ownership management is now handled directly by LineCounter.handleLineDeletion
                
                // Add change event if lines were deleted
                if (deletionResult.manualDeleted > 0 || deletionResult.aiDeleted > 0) {
                    this.sessionManager.addChangeEvent({
                        fileUri: documentUri,
                        changeType: deletionResult.manualDeleted > deletionResult.aiDeleted ? 'manual' : 'ai',
                        linesAdded: 0,
                        linesDeleted: deletionResult.manualDeleted + deletionResult.aiDeleted
                    });
                }
            }
        } else {
            // Single line content deletion (within a line) - check if the line becomes empty or meaningless
            const currentLineText = document.lineAt(startLine).text;
            const wasLineCounted = this.lineCounter.isLineCounted(documentUri, startLine);
            const hasMeaningfulContent = this.lineCounter.hasMeaningfulContent(currentLineText);
            const ownership = this.ownershipManager.getOwnership(documentUri, startLine);
            
            console.log(`[Vibecoder.ChangeProcessor] 📝 SINGLE-LINE DELETION ANALYSIS:
            📍 Line ${startLine}: "${currentLineText}"
            ✅ Was counted: ${wasLineCounted}
            🎯 Has meaningful content: ${hasMeaningfulContent}
            👤 Ownership: ${ownership?.owner || 'none'}
            🔄 Should decrement: ${wasLineCounted && !hasMeaningfulContent}`);
            
            // If the line was previously counted but now has no meaningful content, remove it from count
            if (wasLineCounted && !hasMeaningfulContent) {
                
            if (ownership?.owner === 'manual') {
                    this.lineCounter.decrementManualLines(documentUri, 1);
                    console.log(`[Vibecoder.ChangeProcessor] Decremented manual lines due to content deletion on line ${startLine}`);
            } else if (ownership?.owner === 'ai') {
                    this.lineCounter.decrementAILines(documentUri, 1);
                    console.log(`[Vibecoder.ChangeProcessor] Decremented AI lines due to content deletion on line ${startLine}`);
                }
                
                // Remove from tracking since it's no longer meaningful
                this.lineCounter.removeLineFromCounting(documentUri, startLine);
                this.ownershipManager.removeOwnership(documentUri, startLine);
                
                // Add change event
            this.sessionManager.addChangeEvent({
                fileUri: documentUri,
                    changeType: ownership?.owner === 'manual' ? 'manual' : 'ai',
                linesAdded: 0,
                    linesDeleted: 1
            });
            }
        }
    }

    /**
     * Handle undo operations - specifically decrement AI lines when AI-generated content is undone
     */
    private async handleUndoDeletion(
        document: vscode.TextDocument,
        _change: vscode.TextDocumentContentChangeEvent,
        startLine: number,
        endLine: number
    ): Promise<void> {
        const documentUri = document.uri.toString();
        
        console.log(`[Vibecoder.ChangeProcessor.Debug] 🔄 UNDO DELETION: Analyzing lines ${startLine} to ${endLine}`);
        
        let aiLinesUndone = 0;
        let manualLinesUndone = 0;
        
        // For line deletions, check ownership of each deleted line
        if (endLine > startLine) {
            for (let lineNum = startLine; lineNum < endLine; lineNum++) {
                const ownership = this.ownershipManager.getOwnership(documentUri, lineNum);
                const isLineCounted = this.lineCounter.isLineCounted(documentUri, lineNum);
                
                console.log(`[Vibecoder.ChangeProcessor.Debug] 📋 Line ${lineNum}: Owner=${ownership?.owner || 'none'}, Counted=${isLineCounted}`);
                
                if (isLineCounted && ownership) {
                    if (ownership.owner === 'ai') {
                        aiLinesUndone++;
                        console.log(`[Vibecoder.ChangeProcessor.Debug] ➖ AI line ${lineNum} being undone`);
                    } else if (ownership.owner === 'manual') {
                        manualLinesUndone++;
                        console.log(`[Vibecoder.ChangeProcessor.Debug] ➖ Manual line ${lineNum} being undone`);
                    }
                    
                    // Remove the line from tracking since it's being undone
                    this.lineCounter.removeLineFromCounting(documentUri, lineNum);
                    this.ownershipManager.removeOwnership(documentUri, lineNum);
                }
            }
        } else {
            // Single line content deletion within undo
            const ownership = this.ownershipManager.getOwnership(documentUri, startLine);
            const isLineCounted = this.lineCounter.isLineCounted(documentUri, startLine);
            
            if (isLineCounted && ownership) {
                const currentLineText = document.lineAt(startLine).text;
                const hasMeaningfulContent = this.lineCounter.hasMeaningfulContent(currentLineText);
                
                // If the line becomes meaningless after undo deletion, remove it from tracking
                if (!hasMeaningfulContent) {
                    if (ownership.owner === 'ai') {
                        aiLinesUndone++;
                        console.log(`[Vibecoder.ChangeProcessor.Debug] ➖ AI line ${startLine} made meaningless by undo`);
                    } else if (ownership.owner === 'manual') {
                        manualLinesUndone++;
                        console.log(`[Vibecoder.ChangeProcessor.Debug] ➖ Manual line ${startLine} made meaningless by undo`);
                    }
                    
                    this.lineCounter.removeLineFromCounting(documentUri, startLine);
                    this.ownershipManager.removeOwnership(documentUri, startLine);
                }
            }
        }
        
        // Decrement counters for undone lines
        if (aiLinesUndone > 0) {
            this.lineCounter.decrementAILines(documentUri, aiLinesUndone);
            console.log(`[Vibecoder.ChangeProcessor.Info] ↩️ UNDO: Decremented ${aiLinesUndone} AI lines`);
        }
        
        if (manualLinesUndone > 0) {
            this.lineCounter.decrementManualLines(documentUri, manualLinesUndone);
            console.log(`[Vibecoder.ChangeProcessor.Info] ↩️ UNDO: Decremented ${manualLinesUndone} manual lines`);
        }
        
        // Add change event for the undo operation
        if (aiLinesUndone > 0 || manualLinesUndone > 0) {
            this.sessionManager.addChangeEvent({
                fileUri: documentUri,
                changeType: 'manual', // Undo is always a manual action
                linesAdded: 0,
                linesDeleted: aiLinesUndone + manualLinesUndone
            });
            
            console.log(`[Vibecoder.ChangeProcessor.Info] ✅ UNDO COMPLETE: ${aiLinesUndone} AI + ${manualLinesUndone} manual lines undone`);
        } else {
            console.log(`[Vibecoder.ChangeProcessor.Debug] 🤷 UNDO: No tracked lines were affected`);
        }
    }



    /**
     * Reset the ChangeProcessor state - clears document content cache
     */
    reset(): void {
        console.log('[Vibecoder.ChangeProcessor] 🔄 Resetting ChangeProcessor - clearing document content cache');
        this.documentContentCache.clear();
        this.processingQueue = [];
        this.processingCount = 0;
        this.failureCount = 0;
        this.circuitBreakerOpen = false;
        this.metrics = {
            processedEvents: 0,
            failures: 0,
            averageProcessingTime: 0,
            queueSize: 0
        };
    }
}