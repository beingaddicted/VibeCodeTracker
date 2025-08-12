export type CodingMode = 'MANUAL' | 'AI';

export class HybridModeDetector {
    private currentMode: CodingMode = 'MANUAL';
    private lastActivityTime: number = Date.now();
    private modeStartTime: number = Date.now();
    private consecutiveAIBehaviors: number = 0;
    
    // Configuration
    private readonly AI_TO_MANUAL_PAUSE_MS = 3000; // 3 seconds pause to switch from AI to Manual
    
    constructor() {
        console.log('[Vibecoder.HybridModeDetector] Initialized in MANUAL mode');
    }

    /**
     * Process a change and determine if mode should switch
     */
    processChange(isAIBehavior: boolean): void {
        const now = Date.now();
        
        // DEBUG: Log exactly what we're receiving
        console.log(`[Vibecoder.HybridModeDetector.Debug] 🔍 processChange called with isAIBehavior=${isAIBehavior}, currentMode=${this.currentMode}`);
        
        if (isAIBehavior) {
            // AI behavior detected
            if (this.currentMode === 'MANUAL') {
                // INSTANT switch to AI mode
                this.switchToAIMode(now);
                console.log(`[HybridMode] INSTANT switch to AI mode (AI behavior detected)`);
            } else {
                // Already in AI mode, reset timer
                this.lastActivityTime = now;
                console.log('[Vibecoder.HybridModeDetector] Staying in AI mode (AI behavior continues)');
            }
            this.consecutiveAIBehaviors++;
        } else {
            // Manual behavior detected - IMMEDIATELY switch to manual mode
            if (this.currentMode === 'AI') {
                // When manual behavior is explicitly detected, switch immediately
                this.switchToManualMode(now);
                console.log(`[HybridMode] INSTANT switch to MANUAL mode (manual behavior detected)`);
            } else {
                // Already in manual mode
                console.log('[Vibecoder.HybridModeDetector] Staying in MANUAL mode');
            }
            this.consecutiveAIBehaviors = 0;
        }
        
        this.lastActivityTime = now;
    }

    /**
     * Get current coding mode
     */
    getCurrentMode(): CodingMode {
        return this.currentMode;
    }

    /**
     * Get time in current mode (ms)
     */
    getTimeInCurrentMode(): number {
        return Date.now() - this.modeStartTime;
    }

    /**
     * Check if we should consider switching from AI to Manual
     */
    checkForModeSwitch(): void {
        const now = Date.now();
        const timeSinceLastActivity = now - this.lastActivityTime;
        
        if (this.currentMode === 'AI' && timeSinceLastActivity >= this.AI_TO_MANUAL_PAUSE_MS) {
            this.switchToManualMode(now);
            console.log(`[HybridMode] Auto-switched to MANUAL mode (${timeSinceLastActivity}ms idle)`);
        }
    }

    /**
     * Force reset to manual mode
     */
    reset(): void {
        this.currentMode = 'MANUAL';
        this.lastActivityTime = Date.now();
        this.modeStartTime = Date.now();
        this.consecutiveAIBehaviors = 0;
        console.log('[Vibecoder.HybridModeDetector] Reset to MANUAL mode');
    }

    /**
     * Get mode statistics
     */
    getModeStats(): {
        currentMode: CodingMode;
        timeInMode: number;
        timeSinceLastActivity: number;
        consecutiveAIBehaviors: number;
    } {
        return {
            currentMode: this.currentMode,
            timeInMode: this.getTimeInCurrentMode(),
            timeSinceLastActivity: Date.now() - this.lastActivityTime,
            consecutiveAIBehaviors: this.consecutiveAIBehaviors
        };
    }

    private switchToAIMode(timestamp: number): void {
        this.currentMode = 'AI';
        this.modeStartTime = timestamp;
        this.lastActivityTime = timestamp;
    }

    private switchToManualMode(timestamp: number): void {
        this.currentMode = 'MANUAL';
        this.modeStartTime = timestamp;
        this.lastActivityTime = timestamp;
        this.consecutiveAIBehaviors = 0;
    }
}