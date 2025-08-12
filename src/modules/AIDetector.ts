import * as vscode from 'vscode';

export interface AIDetectionResult {
    isAI: boolean;
    confidence: number;
    reason: string;
    changeSize: number;
    speed: number;
    isUndo?: boolean; // Optional flag to indicate if this is an undo operation
    isRedo?: boolean; // Optional flag to indicate if this is a redo operation
}

export class AIDetector {
    private lastChangeTime: number = Date.now();
    private recentChanges: Array<{ time: number; size: number; wasAI: boolean }> = [];
    
    // Speed thresholds with adaptive learning - MADE MORE AGGRESSIVE
    private readonly HUMAN_TYPING_SPEED = 3; // chars/second (reduced from 5)
    private readonly SPEED_WINDOW_MS = 1000; // 1 second window
    
    // Context tracking for improved accuracy
    private contextHistory: Array<{ 
        pattern: string; 
        wasAI: boolean; 
        confidence: number; 
        timestamp: number 
    }> = [];
    private readonly CONTEXT_HISTORY_SIZE = 100;
    
    // Confidence weighting system (clipboard removed from general scoring)
    private confidenceWeights = {
        speed: 0.35,      // Increased
        patterns: 0.35,   // Increased  
        context: 0.2,
        timing: 0.1       // Decreased
    };
    
    // Learning system
    private adaptiveThresholds = {
        typingSpeed: this.HUMAN_TYPING_SPEED,
        pasteThreshold: 50,
        aiConfidenceMin: 0.7
    };
    
    // SIMPLIFIED: No clipboard history tracking needed with new simple logic
    
    // Undo/Redo operation tracking
    private recentOperations: Array<{
        timestamp: number;
        type: 'insert' | 'delete' | 'replace';
        size: number;
        location: { line: number; character: number };
        content: string;
    }> = [];
    
    // Track recent undo operations for redo detection
    private recentUndos: Array<{
        timestamp: number;
        contentBefore: string;
        contentAfter: string;
        changeSize: number;
    }> = [];

    private readonly UNDO_DETECTION_WINDOW = 30000; // 30 seconds
    private readonly REDO_DETECTION_WINDOW = 10000; // 10 seconds
    
    /**
     * Detect if a change is likely AI-generated with clipboard verification
     */
    async detectAIBehavior(change: vscode.TextDocumentChangeEvent, previousContent?: string, currentContent?: string): Promise<AIDetectionResult> {
        const changeSize = this.calculateChangeSize(change);
        const currentTime = Date.now();
        const timeDelta = currentTime - this.lastChangeTime;
        
        // Calculate typing speed from current change
        const speed = timeDelta > 0 ? (changeSize / timeDelta) * 1000 : 0;
        
        // CRITICAL: Early exit if content is identical - no real change occurred
        if (previousContent !== undefined && currentContent !== undefined && previousContent === currentContent) {

            return {
                isAI: false,
                confidence: 100,
                reason: 'No actual content change - identical previous and current content',
                changeSize: 0, // Force to 0 since no real change
                speed: 0,
                isUndo: false
            };
        }
        
        // CRITICAL: Check if this is a redo operation first (more specific than undo)
        const isRedoOperation = this.detectRedoOperation(change, timeDelta, changeSize, previousContent, currentContent);
        if (isRedoOperation) {
            console.log(`[VibecoderInfo.AIDetector] ↪️ REDO OPERATION DETECTED: Restoring previously undone changes`);
            return {
                isAI: false,
                confidence: 95,
                reason: 'Redo operation detected - restoring previously undone changes',
                changeSize,
                speed,
                isRedo: true // Mark this as a redo operation
            };
        }
        
        // CRITICAL: Check if this is an undo operation
        const isUndoOperation = this.detectUndoOperation(change, timeDelta, changeSize, previousContent, currentContent);
        if (isUndoOperation) {
            console.log(`[VibecoderInfo.AIDetector] ↩️ UNDO OPERATION DETECTED: Treating as manual operation to reverse previous changes`);
            
            // Track this undo for potential redo detection
            if (previousContent && currentContent) {
                this.recentUndos.push({
                    timestamp: Date.now(),
                    contentBefore: previousContent,
                    contentAfter: currentContent,
                    changeSize
                });
                
                // Clean up old undo records
                this.recentUndos = this.recentUndos.filter(undo => 
                    Date.now() - undo.timestamp <= this.REDO_DETECTION_WINDOW
                );
            }
            
            return {
                isAI: false,
                confidence: 95,
                reason: 'Undo operation detected - reversing previous changes',
                changeSize,
                speed,
                isUndo: true // Mark this as an undo operation
            };
        }
        

        
        // Get base detection result
        const baseResult = this.applyDetectionRules(change, changeSize, timeDelta, speed);
        console.log(`[VibecoderInfo.AIDetector] 📋 BASE RESULT: ${baseResult.isAI ? '🤖 AI' : '👤 MANUAL'} (${baseResult.confidence}%) - ${baseResult.reason}`);
        
        // Apply contextual analysis with clipboard verification
        const enhancedResult = await this.enhanceWithContextAndClipboard(baseResult, change, changeSize, timeDelta, speed);
        console.log(`[VibecoderInfo.AIDetector] ✨ ENHANCED RESULT: ${enhancedResult.isAI ? '🤖 AI' : '👤 MANUAL'} (${enhancedResult.confidence}%) - ${enhancedResult.reason}`);
        
        // Track this operation for undo detection (before updating other tracking)
        const operationType = changeSize > 0 ? 'insert' : 'delete';
        this.trackOperation(change, operationType, previousContent, currentContent);
        
        // Update tracking with learning
        this.updateTrackingWithLearning(currentTime, changeSize, enhancedResult);
        
        // Update adaptive thresholds based on patterns
        this.updateAdaptiveThresholds(enhancedResult);
        
        console.log(`[VibecoderInfo.AIDetector] 🎯 FINAL DECISION: ${enhancedResult.isAI ? '🤖 AI-GENERATED' : '👤 MANUAL'} | Speed: ${speed.toFixed(2)} chars/sec | Confidence: ${enhancedResult.confidence}% | Context: ${this.getContextSummary()}`);
        console.log(`[VibecoderInfo.AIDetector] ═══════════════════════════════════════════════════════════════`);
        
        // DEBUG: Log the final isAI value before returning

        
        return enhancedResult;
    }

    /**
     * Enhanced context analysis with clipboard verification
     */
    private async enhanceWithContextAndClipboard(
        baseResult: AIDetectionResult, 
        change: vscode.TextDocumentChangeEvent,
        changeSize: number,
        timeDelta: number,
        speed: number
    ): Promise<AIDetectionResult> {
        const text = change.contentChanges.map(c => c.text).join('');
        
        // Calculate individual confidence scores
        const speedConfidence = this.calculateSpeedConfidence(speed, timeDelta);
        const patternConfidence = this.calculatePatternConfidence(text);
        const contextConfidence = this.calculateContextConfidence(text);
        const timingConfidence = this.calculateTimingConfidence(timeDelta, changeSize);
        
        // SIMPLIFIED: Remove complex clipboard confidence scoring - use only exact match check
        // Weight and combine confidences (NO clipboard weighting in general scoring)
        const weightedConfidence = 
            (speedConfidence * this.confidenceWeights.speed) +
            (patternConfidence * this.confidenceWeights.patterns) +
            (contextConfidence * this.confidenceWeights.context) +
            (timingConfidence * this.confidenceWeights.timing);
        
        // Determine if AI based on weighted confidence (without clipboard interference)
        const isAI = weightedConfidence > this.adaptiveThresholds.aiConfidenceMin;
        
        // STRICT CLIPBOARD VERIFICATION: ALWAYS override if we have EXACT clipboard match
        // Clipboard match is the ultimate proof of manual paste - ignore all other criteria

        const hasExactClipboardMatch = await this.hasExactClipboardMatch(text);

        if (hasExactClipboardMatch) {
            console.log(`[VibecoderInfo.AIDetector] 📋 CLIPBOARD MATCH OVERRIDES ALL: Exact match found - DEFINITELY MANUAL PASTE`);
            return {
                isAI: false,
                confidence: 99,
                reason: 'Exact clipboard match - verified manual paste (overrides all other detection)',
                changeSize,
                speed
            };
        }
        
        // If we have strong AI indicators, override clipboard confidence
        if (this.hasStrongAIIndicators(text, changeSize, timeDelta)) {
            console.log(`[VibecoderInfo.AIDetector] 🤖 STRONG AI OVERRIDE: AI patterns override clipboard confidence`);
            return {
                ...baseResult,
                isAI: true,
                confidence: 95,
                reason: 'Strong AI indicators override clipboard detection'
            };
        }
        
        // FIXED: Don't let enhanced analysis override clear AI detection from base rules
        console.log(`[VibecoderInfo.AIDetector] 🔄 ENHANCED VS BASE: Enhanced=${isAI ? 'AI' : 'MANUAL'}(${Math.round(weightedConfidence * 100)}%) vs Base=${baseResult.isAI ? 'AI' : 'MANUAL'}(${baseResult.confidence}%)`);
        
        // If base result has high confidence for AI, don't let enhanced analysis override it
        if (baseResult.isAI && baseResult.confidence >= 85) {
            console.log(`[VibecoderInfo.AIDetector] 🛡️ PROTECTING HIGH-CONFIDENCE AI DETECTION: Base result has ${baseResult.confidence}% confidence, not overriding`);
            return baseResult;
        }
        
        // Only override if enhanced analysis also suggests AI or if base result was uncertain
        if (Math.abs(baseResult.confidence - (weightedConfidence * 100)) > 20) {
            // Don't override AI detection with Manual classification
            if (baseResult.isAI && !isAI) {
                console.log(`[VibecoderInfo.AIDetector] 🚫 BLOCKED OVERRIDE: Not changing AI detection to Manual`);
                return baseResult;
            }
            
            const enhancedReason = `Enhanced analysis: ${baseResult.reason} (weighted: ${(weightedConfidence * 100).toFixed(1)}%)`;
            return {
                ...baseResult,
                isAI,
                confidence: Math.round(weightedConfidence * 100),
                reason: enhancedReason
            };
        }
        
        return baseResult;
    }

    private applyDetectionRules(
        change: vscode.TextDocumentChangeEvent,
        changeSize: number,
        timeDelta: number,
        speed: number
    ): AIDetectionResult {
        const changes = change.contentChanges;
        
        // Rule 1: Single characters = ALWAYS HUMAN (100% confidence)
        if (changeSize === 1) {
            return {
                isAI: false,
                confidence: 100,
                reason: 'Single character (Rule 1)',
                changeSize,
                speed
            };
        }
        
        // Rule 2: Deletions = ALWAYS HUMAN (100% confidence)
        if (changes.every(c => c.text === '')) {
            return {
                isAI: false,
                confidence: 100,
                reason: 'Deletion operation (Rule 2)',
                changeSize,
                speed
            };
        }
        
        // Rule 3: AI Pattern Detection = ALWAYS AI (Check FIRST before paste detection)
        const text = changes.map(c => c.text).join('');
        if (this.hasStrongAIIndicators(text, changeSize, timeDelta)) {
            console.log(`[Vibecoder.AIDetector] 🤖 STRONG AI INDICATORS: Size=${changeSize}, TimeDelta=${timeDelta}ms - CLASSIFIED AS AI`);
            return {
                isAI: true,
                confidence: 95,
                reason: 'Strong AI indicators detected (Rule 3)',
                changeSize,
                speed
            };
        }

        // Rule 4: REMOVED - No more heuristic paste detection
        // We now rely ONLY on clipboard verification for paste detection
        
        // Rule 5: VERY small text (≤15 chars) with significant pauses = HUMAN (75% confidence)
        // MADE MORE RESTRICTIVE: Smaller size threshold and lower confidence to avoid overriding AI detection
        // This rule should only catch true human typing like single words or short phrases
        if (changeSize <= 15 && timeDelta > 200 && speed <= (this.HUMAN_TYPING_SPEED * 0.5)) {
            // Additional checks to avoid misclassifying AI streaming
            
            // Skip if this looks like AI code patterns
            if (this.hasAnyAICodePatterns(text)) {
                console.log(`[Vibecoder.AIDetector] 🤖 AI PATTERNS IN SMALL TEXT: "${text}" - Skipping Rule 5`);
                // Continue to other rules rather than returning human
            } else if (this.hasIncrementalAICommentPatterns(text)) {
                console.log(`[Vibecoder.AIDetector] 📝 INCREMENTAL AI COMMENT DETECTED: "${text}" - Overriding Rule 5`);
                return {
                    isAI: true,
                    confidence: 85,
                    reason: 'Incremental AI comment pattern detected (Rule 5 override)',
                    changeSize,
                    speed
                };
            } else if (this.isLikelyAIStreamingChunk(text, changeSize)) {
                console.log(`[Vibecoder.AIDetector] 🌊 AI STREAMING CHUNK DETECTED: "${text}" - Skipping Rule 5`);
                // Continue to other rules rather than returning human
            } else {
                // Only apply Rule 5 for very simple, clearly human text
                console.log(`[Vibecoder.AIDetector] 👤 VERY SMALL HUMAN TEXT: "${text}" - Applying Rule 5`);
                return {
                    isAI: false,
                    confidence: 75, // Reduced confidence to allow other rules to override
                    reason: 'Very small text with long pause (Rule 5)',
                    changeSize,
                    speed
                };
            }
        }
        
        // Rule 6: Extremely fast small text = AI (90% confidence)
        // BUT only if it's not a paste operation (already handled above)
        if (changeSize <= 30 && timeDelta < 10) {
            return {
                isAI: true,
                confidence: 90,
                reason: 'Fast small text (Rule 6)',
                changeSize,
                speed
            };
        }
        
        // Core speed-based rule: >3 chars/sec = AI (VERY AGGRESSIVE)
        console.log(`[Vibecoder.AIDetector] 🏁 SPEED CHECK: ${speed.toFixed(2)} chars/sec (threshold: ${this.HUMAN_TYPING_SPEED})`);
        if (speed > this.HUMAN_TYPING_SPEED) {
            console.log(`[Vibecoder.AIDetector] 🚀 HIGH SPEED DETECTED: ${speed.toFixed(1)} chars/sec > ${this.HUMAN_TYPING_SPEED} = AI`);
            return {
                isAI: true,
                confidence: 95,
                reason: `High speed: ${speed.toFixed(1)} chars/sec`,
                changeSize,
                speed
            };
        }
        
        // Multi-line detection
        const newlineCount = this.countNewlines(change);
        if (newlineCount >= 2) {
            return {
                isAI: true,
                confidence: 95,
                reason: `Multi-line insertion: ${newlineCount} lines`,
                changeSize,
                speed
            };
        }
        
        // Large single insertion - MADE VERY AGGRESSIVE
        console.log(`[Vibecoder.AIDetector] 📏 SIZE CHECK: ${changeSize} chars (threshold: 15)`);
        if (changeSize > 15) { // Reduced from 25 to 15 - even more aggressive
            console.log(`[Vibecoder.AIDetector] 📦 LARGE INSERTION DETECTED: ${changeSize} chars > 15 = AI`);
            return {
                isAI: true,
                confidence: 90,
                reason: `Large insertion: ${changeSize} chars`,
                changeSize,
                speed
            };
        }
        
        // Pattern detection
        console.log(`[Vibecoder.AIDetector] 🔍 PATTERN CHECK: Analyzing text for AI patterns...`);
        if (this.detectAIPatterns(change)) {
            console.log(`[Vibecoder.AIDetector] 🎯 AI PATTERNS DETECTED: Code patterns indicate AI generation`);
            return {
                isAI: true,
                confidence: 85,
                reason: 'AI code patterns detected',
                changeSize,
                speed
            };
        } else {
            console.log(`[Vibecoder.AIDetector] ❌ NO AI PATTERNS: No obvious AI patterns found`);
        }
        
        // ENHANCED: Better default classification with additional AI pattern checks
        console.log(`[Vibecoder.AIDetector] 🎲 DEFAULT CHECK: size=${changeSize}, timeDelta=${timeDelta}ms`);
        
        // Check for any AI patterns in the text before defaulting
        if (this.hasAnyAICodePatterns(text)) {
            console.log(`[Vibecoder.AIDetector] 🤖 DEFAULT AI PATTERNS: Found AI code patterns in unclassified text`);
            return {
                isAI: true,
                confidence: 70,
                reason: 'AI patterns detected in default classification',
                changeSize,
                speed
            };
        }
        
        // More conservative default - if we can't classify clearly, lean towards AI for safety
        // This prevents AI code from slipping through as "default human"
        if (changeSize > 5 || timeDelta < 100) {
            console.log(`[Vibecoder.AIDetector] ⚠️ DEFAULTING TO AI: size=${changeSize} > 5 OR timeDelta=${timeDelta} < 100`);
            return {
                isAI: true,
                confidence: 60,
                reason: 'Uncertain classification - defaulting to AI for safety',
                changeSize,
                speed
            };
        }
        
        // Only very small, slow changes without any code patterns default to human
        console.log(`[Vibecoder.AIDetector] 👤 DEFAULTING TO HUMAN: Very small (${changeSize}≤5) and slow (${timeDelta}≥100ms) change with no AI patterns`);
        return {
            isAI: false,
            confidence: 60,
            reason: 'Small slow change with no AI patterns - likely human',
            changeSize,
            speed
        };
    }

    private calculateChangeSize(change: vscode.TextDocumentChangeEvent): number {
        return change.contentChanges.reduce((sum, c) => {
            // For insertions, count the inserted text length
            // For deletions, count the deleted content length (rangeLength)
            // For replacements, count the larger of inserted vs deleted
            const insertedLength = c.text.length;
            const deletedLength = c.rangeLength || 0;
            
            // Return the larger change - this represents the "size" of the change
            return sum + Math.max(insertedLength, deletedLength);
        }, 0);
    }

    private countNewlines(change: vscode.TextDocumentChangeEvent): number {
        return change.contentChanges.reduce((sum, c) => {
            return sum + (c.text.match(/\n/g) || []).length;
        }, 0);
    }





    /**
     * Update tracking with learning capabilities
     */
    private updateTrackingWithLearning(time: number, size: number, result: AIDetectionResult): void {
        // Add to recent changes with AI classification
        this.recentChanges.push({ time, size, wasAI: result.isAI });
        
        // Remove old changes outside window
        const cutoff = time - this.SPEED_WINDOW_MS;
        this.recentChanges = this.recentChanges.filter(c => c.time > cutoff);
        
        // Add to context history
        const pattern = this.extractPattern(result);
        this.contextHistory.push({
            pattern,
            wasAI: result.isAI,
            confidence: result.confidence,
            timestamp: time
        });
        
        // Maintain history size
        if (this.contextHistory.length > this.CONTEXT_HISTORY_SIZE) {
            this.contextHistory.shift();
        }
        
        this.lastChangeTime = time;
    }

    /**
     * Update adaptive thresholds based on learning
     */
    private updateAdaptiveThresholds(_result: AIDetectionResult): void {
        // Simple learning: adjust thresholds based on confidence patterns
        const recentAIConfidences = this.contextHistory
            .slice(-20)
            .filter(h => h.wasAI)
            .map(h => h.confidence / 100);
        
        if (recentAIConfidences.length >= 5) {
            const avgConfidence = recentAIConfidences.reduce((a, b) => a + b, 0) / recentAIConfidences.length;
            this.adaptiveThresholds.aiConfidenceMin = Math.max(0.6, Math.min(0.8, avgConfidence - 0.1));
        }
    }

    /**
     * Calculate confidence scores for different factors
     */
    private calculateSpeedConfidence(speed: number, timeDelta: number): number {
        if (speed > this.adaptiveThresholds.typingSpeed * 3) return 0.9; // Very likely AI
        if (speed > this.adaptiveThresholds.typingSpeed * 1.5) return 0.7; // Probably AI
        if (timeDelta > 100) return 0.1; // Slow typing, likely human
        return 0.3; // Normal speed
    }

    private calculatePatternConfidence(text: string): number {
        const aiPatternCount = this.countAIPatterns(text);
        const humanPatternCount = this.countHumanPatterns(text);
        
        if (aiPatternCount > humanPatternCount) return 0.8;
        if (humanPatternCount > aiPatternCount) return 0.2;
        return 0.5;
    }

    private calculateContextConfidence(text: string): number {
        // Check against historical patterns
        const similarPatterns = this.contextHistory.filter(h => 
            this.patternSimilarity(h.pattern, text) > 0.7
        );
        
        if (similarPatterns.length === 0) return 0.5;
        
        const aiCount = similarPatterns.filter(p => p.wasAI).length;
        return aiCount / similarPatterns.length;
    }

    private calculateTimingConfidence(timeDelta: number, changeSize: number): number {
        // Extremely fast large changes are likely AI
        if (timeDelta < 10 && changeSize > 30) return 0.9;
        if (timeDelta < 50 && changeSize > 100) return 0.8;
        if (timeDelta > 500) return 0.2; // Slow changes likely human
        return 0.5;
    }



    /**
     * Helper methods for pattern analysis
     */
    private countAIPatterns(text: string): number {
        const aiPatterns = [
            /function\s+\w+\s*\([^)]*\)\s*{[\s\S]*}/,
            /interface\s+\w+\s*{[\s\S]*}/,
            /class\s+\w+\s*{[\s\S]*}/,
            /import\s+.*from\s+['"].+['"];?/,
            /(async|await)\s+/,
            /=>\s*{[\s\S]*}/
        ];
        return aiPatterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
    }

    private countHumanPatterns(text: string): number {
        const humanPatterns = [
            /console\.log/,
            /\/\/\s*.+/,  // Comments
            /\btodo\b/i,  // TODO comments
            /\bfixme\b/i, // FIXME comments
            /\bdebug\b/i  // Debug statements
        ];
        return humanPatterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
    }

    private extractPattern(result: AIDetectionResult): string {
        return `${result.reason}-${result.changeSize}-${result.speed.toFixed(1)}`;
    }

    private patternSimilarity(pattern1: string, text: string): number {
        // Simple similarity based on common words
        const words1 = pattern1.toLowerCase().split(/\W+/);
        const words2 = text.toLowerCase().split(/\W+/);
        const common = words1.filter(w => words2.includes(w)).length;
        return common / Math.max(words1.length, words2.length);
    }

    private getContextSummary(): string {
        const recent = this.contextHistory.slice(-10);
        const aiCount = recent.filter(h => h.wasAI).length;
        return `${aiCount}/${recent.length} AI`;
    }

    // REMOVED: Complex clipboard confidence methods - now using only exact match verification

    // REMOVED: calculateTextSimilarity - no longer needed with simple clipboard logic

    // REMOVED: updateClipboardHistory - no longer needed with simple logic

    // REMOVED: isLikelyManualPaste method - now using only exact clipboard matching

    // REMOVED: hasRecentClipboardActivity method - no longer needed with exact matching

    // REMOVED: simpleHash - no longer needed with simple clipboard logic

    /**
     * STRICT clipboard verification: Only exact matches to prevent false positives
     */
    private async hasExactClipboardMatch(text: string): Promise<boolean> {
        try {
            // Read current clipboard with retry for timing issues
            let clipboardText = await vscode.env.clipboard.readText();
            
            // If clipboard seems stale (same as before), try again after small delay
            if (clipboardText && clipboardText.length > 20) {
                const sanitizedClip = clipboardText.replace(/[\s\r\n\t]/g, '').toLowerCase();
                // Check if it looks like old/stale content
                if (sanitizedClip.startsWith('generatesampleextensioncod')) {
                    console.log(`[VibecoderInfo.AIDetector] 📋 RETRYING clipboard read - detected stale content`);
                    await new Promise(resolve => setTimeout(resolve, 50)); // 50ms delay
                    clipboardText = await vscode.env.clipboard.readText();
                }
            }
            
            if (!clipboardText || !text) {
                console.log(`[VibecoderInfo.AIDetector] 📋 NO CLIPBOARD DATA: clipboard="${!!clipboardText}", text="${!!text}"`);
                return false;
            }
            
            // Sanitize both texts: remove spaces, \r, \n, \t
            const sanitizeText = (str: string): string => {
                return str.replace(/[\s\r\n\t]/g, '').toLowerCase();
            };
            
            const sanitizedClipboard = sanitizeText(clipboardText);
            const sanitizedPasted = sanitizeText(text);
            
            // STRICT MATCHING: Only exact full matches to prevent false positives
            let isMatch = false;
            let matchStrategy = '';
            
            // Strategy 1: Exact full match (minimum 10 characters to be meaningful)
            if (sanitizedClipboard === sanitizedPasted && sanitizedClipboard.length >= 10) {
                isMatch = true;
                matchStrategy = 'Exact full match';
            }
            
            // Strategy 2: ONLY if clipboard and pasted are very similar and substantial
            // Only allow partial matches if both are substantial (>50 chars) and similarity is very high (>95%)
            else if (sanitizedClipboard.length >= 50 && sanitizedPasted.length >= 50) {
                const similarity = this.calculateStringSimilarity(sanitizedClipboard, sanitizedPasted);
                if (similarity > 0.95) {
                    isMatch = true;
                    matchStrategy = `High similarity match (${(similarity * 100).toFixed(1)}%)`;
                }
            }
            
            console.log(`[VibecoderInfo.AIDetector] 📋 CLIPBOARD COMPARISON:
            📎 Clipboard (sanitized, ${sanitizedClipboard.length} chars): "${sanitizedClipboard.substring(0, 30)}..."
            📝 Pasted (sanitized, ${sanitizedPasted.length} chars): "${sanitizedPasted.substring(0, 30)}..."
            🔍 Match: ${isMatch} (${matchStrategy || 'No match'})`);
            
            if (isMatch) {
                console.log(`[VibecoderInfo.AIDetector] 📋 ✅ CLIPBOARD MATCH: ${matchStrategy} - MANUAL PASTE`);
                return true;
            } else {
                console.log(`[VibecoderInfo.AIDetector] 📋 ❌ NO CLIPBOARD MATCH: Not a manual paste operation`);
                return false;
            }
            
        } catch (error) {
            console.warn('[Vibecoder.AIDetector] Clipboard access failed:', error);
            return false;
        }
    }

    /**
     * Initialize clipboard monitoring (simplified - no history tracking needed)
     */
    async initializeClipboardMonitoring(): Promise<void> {
        try {
            // Just test clipboard access
            await vscode.env.clipboard.readText();
            console.log('[Vibecoder.AIDetector] Clipboard monitoring initialized - ready for simple paste detection');
        } catch (error) {
            console.warn('[Vibecoder.AIDetector] Could not initialize clipboard monitoring:', error);
        }
    }



    private detectAIPatterns(change: vscode.TextDocumentChangeEvent): boolean {
        const text = change.contentChanges.map(c => c.text).join('');
        
        // SIGNIFICANTLY EXPANDED AI patterns - catch more AI-generated code
        const aiPatterns = [
            // Original patterns
            /\basync\s+function/,
            /\binterface\s+\w+\s*{/,
            /\bexport\s+(default\s+)?class/,
            /\btry\s*{\s*[\s\S]+}\s*catch/,
            /\bconst\s+\[\w+,\s*set\w+\]\s*=\s*useState/,
            /\b(describe|it|test)\s*\(/,
            /\bimport\s+.*\s+from\s+['"].*['"]/,
            /{[\s\n]*\/\*\*[\s\S]*?\*\/[\s\n]*}/,
            
            // NEW: More comprehensive AI patterns
            
            // Complete functions with perfect formatting
            /function\s+\w+\s*\([^)]*\)\s*:\s*\w+\s*{[\s\S]*return[\s\S]*}/,
            /const\s+\w+\s*=\s*\([^)]*\)\s*=>\s*{[\s\S]*}/,
            
            // Arrow functions with type annotations (AI loves these)
            /\(\w+:\s*\w+\)\s*=>\s*\w+/,
            /:\s*(string|number|boolean|object|any)\[\]/,
            
            // Complex method chaining (AI tendency)
            /\.\w+\(\)\.\w+\(\)\.\w+\(/,
            /\w+\.\w+\.\w+\.\w+/,
            
            // Perfect error handling (AI pattern)
            /catch\s*\(\s*error?\s*\)\s*{\s*console\.(error|log)/,
            /throw new Error\(/,
            
            // AI-style comments and documentation
            /\/\*\*\s*\*\s*@param/,
            /\/\*\*\s*\*\s*@returns/,
            /\/\/\s*TODO:/,
            /\/\/\s*NOTE:/,
            
            // Multiple complete statements at once
            /const\s+\w+[\s\S]*;\s*const\s+\w+[\s\S]*;/,
            /let\s+\w+[\s\S]*;\s*let\s+\w+[\s\S]*;/,
            
            // Perfect TypeScript patterns
            /:\s*Promise<\w+>/,
            /as\s+\w+(\[\])?/,
            /<\w+(\[\])?>$/,
            
            // AI template literals and complex strings
            /`\${[\s\S]*}\${\w+}/,
            /\${[\w\.\[\]]+}/,
            
            // Complex conditionals (AI loves these)
            /\?\s*\w+\.\w+\s*:\s*\w+\.\w+/,
            /&&\s*\w+\.\w+/,
            
            // Multiple imports/exports at once
            /import\s*{[\s\S]*,[\s\S]*}\s*from/,
            /export\s*{[\s\S]*,[\s\S]*}/,
            
            // Perfect object destructuring
            /const\s*{\s*\w+,\s*\w+[\s\S]*}\s*=/,
            
            // AI-style array methods
            /\.map\(\w+\s*=>\s*\w+\.\w+\)/,
            /\.filter\(\w+\s*=>\s*\w+\.\w+\)/,
            /\.reduce\(\(\w+,\s*\w+\)\s*=>/,
            
            // Complex regex (AI tends to generate these)
            /\/\^[\[\]\\w\-\+\*\?\.\(\)\|\$\{\}]{10,}\$\//,
            
            // Perfect class methods
            /(public|private|protected)\s+\w+\s*\([^)]*\)\s*:\s*\w+/
        ];
        
        const matches = aiPatterns.filter(pattern => pattern.test(text));
        
        if (matches.length > 0) {
            console.log(`[Vibecoder.AIDetector] 🔍 DETECTED ${matches.length} AI PATTERN(S) in text: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`);
            return true;
        }
        
        return false;
    }

    // REMOVED: isPasteOperation method - we now rely ONLY on clipboard verification



    /**
     * Check for strong AI indicators (comprehensive detection)
     */
    private hasStrongAIIndicators(text: string, changeSize: number, timeDelta: number): boolean {
        // Combine multiple factors for stronger AI detection
        let aiScore = 0;
        let indicators: string[] = [];
        
        // Factor 1: Speed indicators (40% weight)
        if (timeDelta < 20 && changeSize > 100) {
            aiScore += 4;
            indicators.push(`extremely fast large content (${changeSize} chars in ${timeDelta}ms)`);
        } else if (timeDelta < 50 && changeSize > 200) {
            aiScore += 3;
            indicators.push(`fast very large content (${changeSize} chars in ${timeDelta}ms)`);
        }
        
        // Factor 2: AI pattern indicators (30% weight)
        if (this.hasObviousAIPatterns(text)) {
            aiScore += 3;
            indicators.push('obvious AI code patterns');
        }
        
        // Factor 3: Content structure indicators (20% weight)
        if (this.hasAIStructurePatterns(text)) {
            aiScore += 2;
            indicators.push('AI-like code structure');
        }
        
        // Factor 4: Completion patterns (10% weight)
        if (this.hasAICompletionPatterns(text, changeSize)) {
            aiScore += 1;
            indicators.push('AI completion patterns');
        }
        
        const isAI = aiScore >= 5; // Threshold for strong AI indicators
        
        if (isAI) {
            console.log(`[Vibecoder.AIDetector] 🚨 STRONG AI DETECTION: Score=${aiScore}/10, Indicators: ${indicators.join(', ')}`);
        }
        
        return isAI;
    }

    /**
     * Check for obvious AI-generated patterns that should never be considered paste
     */
    private hasObviousAIPatterns(text: string): boolean {
        const aiOnlyPatterns = [
            // Copilot-style comments followed by generated code
            /\/\*\*[\s\S]*?\*\/\s*\n\s*(function|const|class)/,
            // Multiple similar functions with slight variations (AI pattern)
            /function\s+\w+\d+\s*\(/,
            // AI-style boilerplate with consistent formatting
            /^(async\s+)?function\s+\w+\s*\([^)]*\)\s*{\s*\/\/ TODO:/,
            // Sequential similar exports (AI pattern)
            /export\s+(const|function)\s+\w+\d+/,
            // AI-generated test patterns
            /(describe|it|test)\s*\(\s*['"]should\s+/,
            // AI-generated type definitions with specific patterns
            /interface\s+I\w+\s*{\s*\/\*\*/,
            // AI placeholder comments
            /\/\/ (Generated by|Created by|Auto-generated)/i,
            // AI-specific completion patterns
            /\/\/ TODO: implement/i,
            /\/\/ Add your .* here/i,
            /console\.log\(['"].*placeholder.*['"]\)/i,
            // Perfect formatting that's too consistent (AI trait)
            /^(  |\t)+(function|const|let|var)\s+\w+.*{\s*\n(  |\t)+.*\n(  |\t)+}/m
        ];
        
        return aiOnlyPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Check if text has any AI code patterns (simplified version of main pattern detection)
     */
    private hasAnyAICodePatterns(text: string): boolean {
        const simpleAIPatterns = [
            // Common AI code snippets
            /function\s*\w*\s*\(/,
            /const\s+\w+\s*=/,
            /=>\s*{?/,
            /interface\s+\w+/,
            /class\s+\w+/,
            /import\s+.*from/,
            /export\s+(const|function|class)/,
            // Common AI formatting patterns
            /{\s*$/,  // Opening brace at end of line
            /^\s*}/,  // Closing brace at start of line
            /;\s*$/,  // Semicolon at end of line
            // Common AI TypeScript patterns
            /:\s*(string|number|boolean|any)/,
            /<\w+>/,  // Generic types
            // AI method calls
            /\.\w+\(/,
            // AI variable declarations
            /(let|var|const)\s+\w+/
        ];
        
        return simpleAIPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Check if this is likely an AI streaming chunk
     */
    private isLikelyAIStreamingChunk(text: string, changeSize: number): boolean {
        // Check for partial code constructs that suggest AI streaming
        const streamingPatterns = [
            // Partial function definitions
            /^function\s*$/,
            /^const\s+\w*$/,
            // Partial import statements
            /^import\s*$/,
            /^from\s+['"]$/,
            // Partial code blocks
            /{\s*$/,
            /}\s*$/,
            // Partial TypeScript annotations
            /:\s*$/,
            // Code completion fragments
            /\.\w*$/,
            // Partial comments that AI generates
            /^\/\*\*?$/,
            /^\s*\*\s*$/,
            /^\s*\*\/$/,
            // Single tokens that are often AI streaming
            /^(async|await|function|const|let|var|class|interface|type|export|import)$/,
            // Partial operators
            /^(=>|&&|\|\|)$/
        ];
        
        // Also check if it's a continuation of code (starts with common continuation patterns)
        const continuationPatterns = [
            /^\s+/,  // Starts with indentation
            /^[.;,]/,  // Starts with punctuation
            /^(&&|\|\||=>)/  // Starts with operators
        ];
        
        const isStreamingPattern = streamingPatterns.some(pattern => pattern.test(text));
        const isContinuation = continuationPatterns.some(pattern => pattern.test(text));
        
        // Small chunks with these patterns are likely AI streaming
        return (isStreamingPattern || isContinuation) && changeSize > 1 && changeSize <= 20;
    }

    /**
     * Check for incremental AI comment generation patterns
     * These are small pieces that are part of AI-generated comments/documentation
     */
    private hasIncrementalAICommentPatterns(text: string): boolean {
        const incrementalAIPatterns = [
            // JSDoc comment start
            /^\/\*\*\s*$/,
            // JSDoc comment lines with common AI patterns
            /^\s*\*\s+(Shared|Common|Utility|Helper|Configuration|Interface|Type|Model|Service|Component|Function|Method|Class|Module)\s/i,
            // JSDoc comment lines with typical AI descriptions
            /^\s*\*\s+(This|These|A|An)\s+(interface|type|function|method|class|component|service|utility|helper|configuration)\s/i,
            // JSDoc comment end after description
            /^\s*\*\/\s*$/,
            // Single line comments with AI-like descriptions
            /^\/\/\s+(TODO:|FIXME:|NOTE:|Helper|Utility|Configuration|Interface|Type|Model)\s/i,
            // Interface/type keyword lines (common AI pattern for TypeScript)
            /^(export\s+)?(interface|type|enum)\s+\w+/,
            // Import statements with common AI patterns
            /^import\s+.*\s+from\s+['"][@\w\-\.\/]+['"];?\s*$/,
            // Export statements
            /^export\s+\{[^}]*\}\s*;?\s*$/,
        ];
        
        return incrementalAIPatterns.some(pattern => pattern.test(text));
    }

    /**
     * Check for AI-like code structure patterns
     */
    private hasAIStructurePatterns(text: string): boolean {
        let structureScore = 0;
        
        // Very consistent indentation (AI trait)
        const lines = text.split('\n');
        if (lines.length > 3) {
            const indentPattern = /^(\s*)/;
            const indents = lines.map(line => {
                const match = line.match(indentPattern);
                return match ? match[1].length : 0;
            });
            
            // Check for perfect indentation consistency
            const indentLevels = [...new Set(indents)].sort();
            if (indentLevels.length > 1) {
                const isConsistent = indentLevels.every((level, i) => 
                    i === 0 || level === indentLevels[i-1] + 2 || level === indentLevels[i-1] + 4
                );
                if (isConsistent && text.length > 100) {
                    structureScore += 2;
                }
            }
        }
        
        // Complete functions with perfect syntax (AI trait)
        const functionMatches = text.match(/function\s+\w+\s*\([^)]*\)\s*{[^}]*}/g);
        if (functionMatches && functionMatches.length > 0) {
            const hasCompleteBlocks = functionMatches.every(fn => 
                fn.includes('{') && fn.includes('}') && fn.split('{').length === fn.split('}').length
            );
            if (hasCompleteBlocks) {
                structureScore += 1;
            }
        }
        
        // Multiple import statements at once (AI trait)
        const importCount = (text.match(/^import\s+.*from/gm) || []).length;
        if (importCount >= 3) {
            structureScore += 1;
        }
        
        return structureScore >= 2;
    }

    /**
     * Check for AI completion-specific patterns
     */
    private hasAICompletionPatterns(text: string, changeSize: number): boolean {
        // Very long single-line expressions (AI tends to generate these)
        const longLines = text.split('\n').filter(line => line.trim().length > 120);
        if (longLines.length > 0 && changeSize > 150) {
            return true;
        }
        
        // Complex nested expressions generated at once
        const hasComplexNesting = /\w+\.\w+\.\w+\.\w+/.test(text) && changeSize > 80;
        if (hasComplexNesting) {
            return true;
        }
        
        // Multiple complete statements in one insertion
        const statements = text.split(';').filter(s => s.trim().length > 0);
        if (statements.length >= 3 && changeSize > 100) {
            return true;
        }
        
        return false;
    }

    // REMOVED: hasMixedContentTypes and hasPasteSpecificPatterns methods
    // We now rely ONLY on clipboard verification for paste detection

    /**
     * Detect if a change is likely an undo operation
     * Undo operations have specific characteristics that we can identify
     */
    private detectUndoOperation(change: vscode.TextDocumentChangeEvent, timeDelta: number, changeSize: number, previousContent?: string, currentContent?: string): boolean {
        try {
            console.log(`[Vibecoder.AIDetector.Debug] 🔍 UNDO DETECTION START: timeDelta=${timeDelta}ms, changeSize=${changeSize}`);
            
            // Get the first content change (undo operations usually have one large change)
            const contentChanges = change.contentChanges;
            if (contentChanges.length !== 1) {
                return false; // Undo typically results in single content change
            }
            
            const contentChange = contentChanges[0];
            const newText = contentChange.text;
            const rangeLength = contentChange.rangeLength;
            
            // ENHANCED PATTERN 1: Document size reduction analysis
            // Check if the total document is getting significantly smaller (common with undos)
            if (previousContent && currentContent && rangeLength > 0) {
                const sizeBefore = previousContent.length;
                const sizeAfter = currentContent.length;
                const sizeReduction = sizeBefore - sizeAfter;
                const reductionPercentage = sizeBefore > 0 ? (sizeReduction / sizeBefore) * 100 : 0;
                
                console.log(`[Vibecoder.AIDetector.Debug] 📏 SIZE ANALYSIS: ${sizeBefore} → ${sizeAfter} chars (${sizeReduction > 0 ? '-' : '+'}${Math.abs(sizeReduction)}, ${reductionPercentage.toFixed(1)}% reduction)`);
                
                // If document is getting significantly smaller, it's likely an undo
                if (sizeReduction > 500 && reductionPercentage > 5) {
                    console.log(`[Vibecoder.AIDetector] 🔍 UNDO INDICATOR: Significant document size reduction detected`);
                    return true;
                }
            }
            
            // ENHANCED PATTERN 2: Fast large deletions are often undos
            // VS Code undo operations are typically instantaneous and delete large amounts
            if (timeDelta < 100 && rangeLength > 1000 && newText.length < rangeLength * 0.1) {
                console.log(`[Vibecoder.AIDetector] 🔍 UNDO TIMING: Fast large deletion (${timeDelta}ms, deleted ${rangeLength} chars, added ${newText.length}) suggests undo`);
                return true;
            }
            
            // ENHANCED PATTERN 3: Content restoration pattern
            // Check if we're replacing complex code with simpler/older-looking code
            if (rangeLength > 200 && newText.length > 50) {
                const deletedLinesCount = (previousContent?.substring(
                    this.getOffsetFromPosition(previousContent, contentChange.range.start),
                    this.getOffsetFromPosition(previousContent, contentChange.range.end)
                ) || '').split('\n').length;
                
                const addedLinesCount = newText.split('\n').length;
                
                console.log(`[Vibecoder.AIDetector.Debug] 📊 LINE ANALYSIS: Deleted ${deletedLinesCount} lines, added ${addedLinesCount} lines`);
                
                // If we're replacing many lines with fewer lines, it's often an undo
                if (deletedLinesCount > addedLinesCount * 2 && deletedLinesCount > 10) {
                    console.log(`[Vibecoder.AIDetector] 🔍 UNDO PATTERN: Major line reduction (${deletedLinesCount} → ${addedLinesCount}) suggests undo`);
                    return true;
                }
            }
            
            // ENHANCED PATTERN 4: Check against recent operations with improved similarity
            console.log(`[Vibecoder.AIDetector.Debug] 🔍 PATTERN 4: Checking recent operations (${this.recentOperations.length} tracked)`);
            
            const recentInsertions = this.recentOperations.filter(op => 
                op.type === 'insert' && 
                Date.now() - op.timestamp < 60000 && // Within 60 seconds
                op.size > 20
            );
            
            console.log(`[Vibecoder.AIDetector.Debug] 📋 RECENT INSERTIONS: Found ${recentInsertions.length} candidates`);
            
            if (recentInsertions.length > 0 && rangeLength > 0 && previousContent && currentContent) {
                // Get the actual deleted content
                const deletedContent = this.extractDeletedContent(previousContent, currentContent, contentChange);
                console.log(`[Vibecoder.AIDetector.Debug] 🗑️ DELETED CONTENT (${deletedContent.length} chars): "${deletedContent.substring(0, 100)}${deletedContent.length > 100 ? '...' : ''}"`);
                
                // Check if the deleted content contains substantial parts of recent insertions
                for (const insertion of recentInsertions) {
                    const similarity = this.calculateImprovedContentSimilarity(deletedContent, insertion.content);
                    console.log(`[Vibecoder.AIDetector.Debug] 🔍 IMPROVED SIMILARITY CHECK: ${(similarity * 100).toFixed(1)}% with recent insertion`);
                    
                    // Lower threshold but also check for substring containment
                    if (similarity > 0.3 || this.containsSignificantPortion(deletedContent, insertion.content)) {
                        console.log(`[Vibecoder.AIDetector.Debug] ✅ CONTENT REVERSAL: Found ${(similarity * 100).toFixed(1)}% match or significant portion of recent insertion`);
                        return true;
                    }
                }
                
                // PATTERN 4b: Check if we're reverting to a state similar to what we had before recent insertions
                // This catches cases where undo restores older content that doesn't match recent insertions exactly
                const totalRecentInsertionSize = recentInsertions.reduce((sum, op) => sum + op.size, 0);
                if (totalRecentInsertionSize > 500 && rangeLength > totalRecentInsertionSize * 0.5) {
                    console.log(`[Vibecoder.AIDetector] 🔍 UNDO PATTERN: Large deletion (${rangeLength}) after recent large insertions (${totalRecentInsertionSize}) suggests undo`);
                    return true;
                }
            }
            
            // PATTERN 5: Large content replacement with existing code patterns
            if (rangeLength > 1000 && newText.length > 100) {
                // Check if the new content looks like pre-existing, well-structured code
                const hasImportStatements = /^import\s+.*from\s+['"]/m.test(newText);
                const hasClassDefinitions = /^(export\s+)?(class|interface|type)\s+\w+/m.test(newText);
                const hasWellStructuredCode = /^(function|const|let|var)\s+\w+/m.test(newText);
                const hasComments = /^\s*\/\/|^\s*\/\*|\*\//m.test(newText);
                
                if (hasImportStatements || hasClassDefinitions || hasWellStructuredCode || hasComments) {
                    console.log(`[Vibecoder.AIDetector] 🔍 UNDO INDICATORS: Large replacement with structured/commented code detected`);
                    return true;
                }
            }
            
            return false;
            
        } catch (error) {
            console.warn('[Vibecoder.AIDetector] Error in undo detection:', error);
            return false;
        }
    }
    
    /**
     * Detect if a change is a redo operation (bringing back previously undone content)
     */
    private detectRedoOperation(change: vscode.TextDocumentChangeEvent, timeDelta: number, changeSize: number, previousContent?: string, currentContent?: string): boolean {
        try {
            console.log(`[Vibecoder.AIDetector.Debug] 🔍 REDO DETECTION START: timeDelta=${timeDelta}ms, changeSize=${changeSize}, recentUndos=${this.recentUndos.length}`);
            
            // Must have recent undos to be a redo
            if (this.recentUndos.length === 0) {
                return false;
            }
            
            // Get the first content change (redo operations usually have one large change)
            const contentChanges = change.contentChanges;
            if (contentChanges.length !== 1) {
                return false; // Redo typically results in single content change
            }
            
            const contentChange = contentChanges[0];
            const newText = contentChange.text;
            const rangeLength = contentChange.rangeLength;
            
            // Redo Pattern 1: Fast operation that increases document size
            if (timeDelta < 100 && newText.length > rangeLength && newText.length > 100) {
                console.log(`[Vibecoder.AIDetector.Debug] 🔍 REDO PATTERN 1: Fast large addition (${timeDelta}ms, added ${newText.length} chars, removed ${rangeLength})`);
                
                // Check if this restores content to a state similar to before a recent undo
                if (previousContent && currentContent) {
                    for (const undo of this.recentUndos) {
                        // Check if current content after this change is similar to content before the undo
                        const similarity = this.calculateBasicSimilarity(currentContent, undo.contentBefore);
                        console.log(`[Vibecoder.AIDetector.Debug] 🔍 REDO SIMILARITY: ${(similarity * 100).toFixed(1)}% with pre-undo state`);
                        
                        if (similarity > 0.8) {
                            console.log(`[Vibecoder.AIDetector] ↪️ REDO DETECTED: High similarity to pre-undo state`);
                            return true;
                        }
                    }
                }
            }
            
            // Redo Pattern 2: Document size restoration
            if (previousContent && currentContent) {
                const sizeBefore = previousContent.length;
                const sizeAfter = currentContent.length;
                const sizeIncrease = sizeAfter - sizeBefore;
                
                console.log(`[Vibecoder.AIDetector.Debug] 📏 REDO SIZE ANALYSIS: ${sizeBefore} → ${sizeAfter} chars (+${sizeIncrease})`);
                
                // Check if this size increase matches a recent undo's size decrease
                for (const undo of this.recentUndos) {
                    const undoSizeChange = undo.contentBefore.length - undo.contentAfter.length;
                    const sizeDifference = Math.abs(sizeIncrease - undoSizeChange);
                    const sizeMatchPercentage = undoSizeChange > 0 ? (1 - sizeDifference / undoSizeChange) : 0;
                    
                    console.log(`[Vibecoder.AIDetector.Debug] 📐 SIZE MATCH: Current increase ${sizeIncrease} vs undo decrease ${undoSizeChange} (${(sizeMatchPercentage * 100).toFixed(1)}% match)`);
                    
                    if (sizeMatchPercentage > 0.8 && sizeIncrease > 100) {
                        console.log(`[Vibecoder.AIDetector] ↪️ REDO DETECTED: Size restoration pattern matches recent undo`);
                        return true;
                    }
                }
            }
            
            // Redo Pattern 3: Content restoration within time window
            if (previousContent && currentContent && newText.length > 50) {
                for (const undo of this.recentUndos) {
                    const timeSinceUndo = Date.now() - undo.timestamp;
                    if (timeSinceUndo <= this.REDO_DETECTION_WINDOW) {
                        // Check if the added content contains significant portions of what was undone
                        const undoContentBefore = undo.contentBefore;
                        const similarity = this.calculateBasicSimilarity(newText, undoContentBefore);
                        
                        console.log(`[Vibecoder.AIDetector.Debug] 🔄 CONTENT RESTORATION: ${(similarity * 100).toFixed(1)}% similarity, ${timeSinceUndo}ms since undo`);
                        
                        if (similarity > 0.4 && timeSinceUndo < 5000) { // Within 5 seconds
                            console.log(`[Vibecoder.AIDetector] ↪️ REDO DETECTED: Content restoration within time window`);
                            return true;
                        }
                    }
                }
            }
            
            return false;
            
        } catch (error) {
            console.warn('[Vibecoder.AIDetector] Error in redo detection:', error);
            return false;
        }
    }
    
    /**
     * Calculate basic string similarity using simple character overlap
     */
    private calculateBasicSimilarity(str1: string, str2: string): number {
        if (!str1 || !str2) return 0;
        if (str1 === str2) return 1;
        
        const shorter = str1.length < str2.length ? str1 : str2;
        const longer = str1.length >= str2.length ? str1 : str2;
        
        if (shorter.length === 0) return 0;
        
        // Simple substring containment check
        const containmentRatio = longer.includes(shorter) ? shorter.length / longer.length : 0;
        
        // Character overlap approach for more nuanced similarity
        const chars1 = new Set(str1.toLowerCase().split(''));
        const chars2 = new Set(str2.toLowerCase().split(''));
        const intersection = new Set([...chars1].filter(x => chars2.has(x)));
        const union = new Set([...chars1, ...chars2]);
        const jaccardSimilarity = intersection.size / union.size;
        
        // Return the maximum of containment and Jaccard similarity
        return Math.max(containmentRatio, jaccardSimilarity);
    }
    
    /**
     * Extract the actual deleted content by comparing previous and current content
     */
    private extractDeletedContent(previousContent: string, _currentContent: string, contentChange: vscode.TextDocumentContentChangeEvent): string {
        const startPos = contentChange.range.start;
        const endPos = contentChange.range.end;
        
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
     * Calculate string similarity using a simple ratio method
     */
    private calculateStringSimilarity(str1: string, str2: string): number {
        if (!str1 || !str2) return 0;
        if (str1 === str2) return 1;
        
        const longer = str1.length > str2.length ? str1 : str2;
        const shorter = str1.length > str2.length ? str2 : str1;
        
        if (longer.length === 0) return 1;
        
        // Simple character overlap ratio
        let matches = 0;
        const shortLen = shorter.length;
        
        for (let i = 0; i < shortLen; i++) {
            if (longer.charAt(i) === shorter.charAt(i)) {
                matches++;
            }
        }
        
        return matches / longer.length;
    }
    


    /**
     * Improved content similarity calculation for better undo detection
     */
    private calculateImprovedContentSimilarity(content1: string, content2: string): number {
        if (!content1 || !content2) return 0;
        
        // Normalize content (preserve structure but normalize whitespace)
        const normalize = (str: string) => str.replace(/\s+/g, ' ').trim().toLowerCase();
        const norm1 = normalize(content1);
        const norm2 = normalize(content2);
        
        if (norm1 === norm2) return 1.0;
        
        // Check for exact substring containment
        if (norm1.length > 50 && norm2.length > 50) {
            if (norm1.includes(norm2) || norm2.includes(norm1)) {
                const shorter = norm1.length < norm2.length ? norm1 : norm2;
                const longer = norm1.length < norm2.length ? norm2 : norm1;
                return shorter.length / longer.length;
            }
        }
        
        // Token-based similarity (split by meaningful separators)
        const tokenize = (str: string) => str.split(/[\s\n\r\t;,{}()[\]]+/).filter(token => token.length > 2);
        const tokens1 = new Set(tokenize(norm1));
        const tokens2 = new Set(tokenize(norm2));
        
        const intersection = new Set([...tokens1].filter(x => tokens2.has(x)));
        const union = new Set([...tokens1, ...tokens2]);
        
        if (union.size === 0) return 0;
        
        // Jaccard similarity for tokens
        return intersection.size / union.size;
    }

    /**
     * Check if deleted content contains a significant portion of inserted content
     */
    private containsSignificantPortion(deletedContent: string, insertedContent: string): boolean {
        if (!deletedContent || !insertedContent) return false;
        
        const normalize = (str: string) => str.replace(/\s+/g, ' ').trim().toLowerCase();
        const normDeleted = normalize(deletedContent);
        const normInserted = normalize(insertedContent);
        
        // If inserted content is short, require higher containment
        if (normInserted.length < 50) {
            return normDeleted.includes(normInserted);
        }
        
        // For longer content, check if significant chunks are contained
        const chunkSize = Math.min(50, Math.floor(normInserted.length / 4));
        const chunks = [];
        
        for (let i = 0; i <= normInserted.length - chunkSize; i += chunkSize) {
            chunks.push(normInserted.substring(i, i + chunkSize));
        }
        
        const containedChunks = chunks.filter(chunk => normDeleted.includes(chunk));
        const containmentRatio = containedChunks.length / chunks.length;
        
        // If at least 40% of chunks are contained, consider it significant
        return containmentRatio >= 0.4;
    }

    /**
     * Helper method to convert position to offset
     */
    private getOffsetFromPosition(content: string, position: vscode.Position): number {
        const lines = content.split('\n');
        let offset = 0;
        
        for (let i = 0; i < position.line && i < lines.length; i++) {
            offset += lines[i].length + 1; // +1 for newline
        }
        
        offset += Math.min(position.character, lines[position.line]?.length || 0);
        return offset;
    }
    
    /**
     * Track an operation for undo detection
     */
    private trackOperation(change: vscode.TextDocumentChangeEvent, operationType: 'insert' | 'delete' | 'replace', previousContent?: string, currentContent?: string) {
        const now = Date.now();
        const contentChange = change.contentChanges[0];
        
        if (contentChange) {
            let contentToStore = '';
            let operationSize = 0;
            
            if (operationType === 'insert') {
                // For insertions, store more content for better undo detection
                // Store up to 1000 chars for large AI insertions to improve undo matching
                contentToStore = contentChange.text.substring(0, 1000);
                operationSize = contentChange.text.length;
            } else if (operationType === 'delete' && previousContent && currentContent) {
                // For deletions, extract and store the deleted content
                const deletedContent = this.extractDeletedContent(previousContent, currentContent, contentChange);
                contentToStore = deletedContent.substring(0, 1000);
                operationSize = deletedContent.length;
            } else {
                // Fallback for other operations
                contentToStore = contentChange.text.substring(0, 100);
                operationSize = contentChange.text.length;
            }
            
            this.recentOperations.push({
                timestamp: now,
                type: operationType,
                size: operationSize,
                location: {
                    line: contentChange.range.start.line,
                    character: contentChange.range.start.character
                },
                content: contentToStore // Store first 100 chars for pattern matching
            });
            
            // Clean up old operations
            this.recentOperations = this.recentOperations.filter(op => 
                now - op.timestamp < this.UNDO_DETECTION_WINDOW
            );
        }
    }

    reset(): void {
        this.lastChangeTime = Date.now();
        this.recentChanges = [];
        this.recentOperations = [];
    }
}