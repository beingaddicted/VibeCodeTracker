 import { LineOwnership } from '../types';
import { LineCounter } from './LineCounter';

export class OwnershipManager {
    constructor(private lineCounter: LineCounter) {
    }

    // setOwnership method removed - ownership is now managed centrally by LineCounter.markLineCounted

    /**
     * Get ownership of a specific line
     */
    getOwnership(documentUri: string, lineNumber: number): LineOwnership | undefined {
        return this.lineCounter.getLineOwnership(documentUri, lineNumber);
    }

    /**
     * Transfer ownership from one owner to another (full transfer: old decrements, new increments)
     * Use this for complete line deletion/rewrite scenarios
     */
    transferOwnership(
        documentUri: string,
        lineNumber: number,
        newOwner: 'manual' | 'ai'
    ): boolean {
        const oldOwnership = this.lineCounter.getLineOwnership(documentUri, lineNumber);
        if (oldOwnership && oldOwnership.owner !== newOwner) {
            const updatedOwnership: LineOwnership = {
                ...oldOwnership,
                owner: newOwner,
                lastModified: Date.now()
            };
            this.lineCounter.setLineOwnership(documentUri, lineNumber, updatedOwnership);

            // Update counts via LineCounter (full transfer)
            if (oldOwnership.owner === 'ai' && newOwner === 'manual') {
                this.lineCounter.decrementAILines(documentUri, 1);
                this.lineCounter.incrementManualLines(1);
            } else if (oldOwnership.owner === 'manual' && newOwner === 'ai') {
                this.lineCounter.decrementManualLines(documentUri, 1);
                this.lineCounter.incrementAILines(1);
            }
            
            console.log(`[Vibecoder.OwnershipManager] Transferred line ${lineNumber} from ${oldOwnership.owner} to ${newOwner} (full transfer)`);
            return true;
        }
        
        return false;
    }

    /**
     * Mark manual edit of an AI line (AI stays, Manual increments)
     * Use this when manually editing existing AI code without completely replacing it
     */
    markManualEdit(
        documentUri: string,
        lineNumber: number
    ): boolean {
        const existingOwnership = this.lineCounter.getLineOwnership(documentUri, lineNumber);
        if (existingOwnership?.owner === 'ai') {
            // Keep the AI line ownership but increment manual counter
            // This represents that the line has been manually touched
            this.lineCounter.incrementManualLines(1);
            
            console.log(`[Vibecoder.OwnershipManager] Manual edit of AI line ${lineNumber} - AI preserved, Manual +1`);
            return true;
        }
        
        return false;
    }

    /**
     * Mark AI edit of a manual line (Manual stays, AI increments)
     * Use this when AI modifies existing manual code without completely replacing it
     */
    markAIEdit(
        documentUri: string,
        lineNumber: number
    ): boolean {
        const existingOwnership = this.lineCounter.getLineOwnership(documentUri, lineNumber);
        if (existingOwnership?.owner === 'manual') {
            // Keep the manual line ownership but increment AI counter
            // This represents that the line has been AI-touched
            this.lineCounter.incrementAILines(1);
            
            console.log(`[Vibecoder.OwnershipManager] AI edit of manual line ${lineNumber} - Manual preserved, AI +1`);
            return true;
        }
        
        return false;
    }

    /**
     * Remove ownership record for a specific line
     */
    removeOwnership(documentUri: string, lineNumber: number): void {
        this.lineCounter.removeLineFromCounting(documentUri, lineNumber);
        console.log(`[Vibecoder.OwnershipManager] Removed ownership for line ${lineNumber} in ${this.getFileName(documentUri)}`);
    }

    /**
     * Check if lines are owned by AI in current session
     */
    isAIOwned(documentUri: string, startLine: number, endLine: number): boolean {
        for (let line = startLine; line <= endLine; line++) {
            const ownership = this.lineCounter.getLineOwnership(documentUri, line);
            if (ownership?.owner === 'ai') {
                return true;
            }
        }
        
        return false;
    }

    /**
     * Check if lines are owned by manual in current session
     */
    isManualOwned(documentUri: string, startLine: number, endLine: number): boolean {
        for (let line = startLine; line <= endLine; line++) {
            const ownership = this.lineCounter.getLineOwnership(documentUri, line);
            if (ownership?.owner === 'manual') {
                return true;
            }
        }
        
        return false;
    }

    // handleLineDeletion method removed - line deletion is now handled centrally by LineCounter.handleLineDeletion

    /**
     * Handle line insertions and adjust ownership map
     */
    handleLineInsertion(
        documentUri: string,
        startLine: number,
        insertedCount: number
    ): void {
        // Line shifting is now handled by LineCounter.shiftLinesDown
        // FIXED: Use startLine directly since shiftLinesDown now correctly handles "after" logic
        this.lineCounter.shiftLinesDown(documentUri, startLine, insertedCount);
    }

    /**
     * Get session ownership stats
     */
    getSessionStats(_documentUri?: string): {
        manualLines: number;
        aiLines: number;
        totalLines: number;
    } {
        // Delegate to LineCounter for current counts
        const counts = this.lineCounter.getCounts();
        return {
            manualLines: counts.manual,
            aiLines: counts.ai,
            totalLines: counts.total
        };
    }

    /**
     * Start a new session
     */
    startNewSession(): void {
        // Session management is now handled by SessionManager and passed to LineCounter
        console.log(`[Vibecoder.OwnershipManager] New session started (managed by SessionManager)`);
    }

    /**
     * Reset ownership data
     */
    reset(): void {
        this.lineCounter.reset();
        console.log('[Vibecoder.OwnershipManager] Reset all ownership data (delegated to LineCounter)');
    }

    /**
     * Clean up ownership for a document
     */
    cleanupDocument(documentUri: string): void {
        this.lineCounter.cleanupDocument(documentUri);
    }

    // generateSessionId removed - session management handled by SessionManager

    private getFileName(uri: string): string {
        const parts = uri.split('/');
        return parts[parts.length - 1] || uri;
    }
}