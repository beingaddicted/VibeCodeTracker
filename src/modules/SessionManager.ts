import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Safe JSON operations to prevent memory issues
 */
class SafeJSON {
    static stringify(obj: any, maxSize: number = 50 * 1024 * 1024): string { // 50MB limit
        try {
            const result = JSON.stringify(obj, null, 2);
            if (result.length > maxSize) {
                throw new Error(`JSON size ${result.length} exceeds limit ${maxSize}`);
            }
            return result;
        } catch (error) {
            throw new Error(`JSON serialization failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    
    static parse(str: string): any {
        try {
            return JSON.parse(str);
        } catch (error) {
            throw new Error(`JSON parsing failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

export interface Session {
    id: string;
    startTime: string;
    endTime?: string;
    humanWrittenLines: number;
    agentGeneratedLines: number;
    totalLines: number;
    filesModified: Set<string>;
    events: ChangeEvent[];
}

export interface ChangeEvent {
    timestamp: string;
    fileUri: string;
    changeType: 'manual' | 'ai';
    linesAdded: number;
    linesDeleted: number;
    ownership?: 'transferred' | 'new' | 'manual_edit' | 'ai_edit';
}

export class SessionManager {
    private currentSession: Session;
    // private context: vscode.ExtensionContext;
    private dataPath: string = '';
    private readonly CLEANUP_AGE_DAYS = 30;
    private saveInProgress = false;
    private pendingSave = false;
    
    constructor(context: vscode.ExtensionContext) {
        try {
            this.dataPath = path.join(context.globalStorageUri.fsPath, 'sessions.json');
            
            // Ensure storage directory exists
            this.ensureStorageDirectory();
            
            // Auto-cleanup old sessions (30+ days old) - async call
            this.cleanupOldSessions().catch(error => {
                console.error('[Vibecoder.SessionManager] Auto-cleanup failed:', error);
            });
            
            // Initialize current session
            this.currentSession = this.createNewSession();
        } catch (error) {
            console.error('[Vibecoder.SessionManager] Error in constructor:', error);
            // Fallback initialization
            this.currentSession = this.createNewSession();
        }
    }

    /**
     * Load existing session or create new one
     * Note: Always resets counters to 0 on VS Code restart
     */
    loadOrCreateSession(): void {
        try {
            const sessions = this.loadAllSessions();
            const workspaceKey = this.getWorkspaceKey();
            const workspaceSessions = sessions[workspaceKey] || [];
            
            // Find most recent incomplete session
            const incompleteSessions = workspaceSessions.filter(s => !s.endTime);
            if (incompleteSessions.length > 0) {
                const recent = incompleteSessions[incompleteSessions.length - 1];
                this.currentSession = {
                    ...recent,
                    // RESET COUNTERS TO 0 ON VS CODE RESTART
                    humanWrittenLines: 0,
                    agentGeneratedLines: 0,
                    totalLines: 0,
                    filesModified: new Set(recent.filesModified),
                    events: recent.events || []
                };
                console.log('[Vibecoder.SessionManager] Loaded existing session with reset counters:', this.currentSession.id);
                console.log('[Vibecoder.SessionManager] 🔄 Counters reset to 0 on VS Code restart');
            } else {
                this.startNewSession();
            }
        } catch (error) {
            console.error('[Vibecoder.SessionManager] Error loading session:', error);
            this.startNewSession();
        }
    }

    /**
     * Get current session
     */
    getCurrentSession(): Session {
        return this.currentSession;
    }

    /**
     * Update current session
     */
    updateCurrentSession(updates: Partial<Session>): void {
        this.currentSession = {
            ...this.currentSession,
            ...updates
        };
    }

    /**
     * Add change event to session
     */
    addChangeEvent(event: Omit<ChangeEvent, 'timestamp'>): void {
        this.currentSession.events.push({
            ...event,
            timestamp: new Date().toISOString()
        });
        
        // Track modified file
        this.currentSession.filesModified.add(event.fileUri);
    }

    /**
     * Save current session with improved performance and error handling
     */
    async saveSession(): Promise<void> {
        // Prevent concurrent save operations
        if (this.saveInProgress) {
            this.pendingSave = true;
            return;
        }
        
        this.saveInProgress = true;
        
        try {
            if (!this.dataPath) {
                throw new Error('Data path not initialized');
            }
            
            const sessions = this.loadAllSessions();
            const workspaceKey = this.getWorkspaceKey();
            
            if (!sessions[workspaceKey]) {
                sessions[workspaceKey] = [];
            }
            
            // Convert Set to Array for JSON serialization
            const sessionToSave = {
                ...this.currentSession,
                filesModified: Array.from(this.currentSession.filesModified)
            };
            
            // Update or add current session
            const index = sessions[workspaceKey].findIndex(s => s.id === this.currentSession.id);
            if (index >= 0) {
                sessions[workspaceKey][index] = sessionToSave;
            } else {
                sessions[workspaceKey].push(sessionToSave);
            }
            
            // Auto-delete sessions older than 30 days before saving
            const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
            const now = Date.now();
            Object.keys(sessions).forEach(wsKey => {
                sessions[wsKey] = sessions[wsKey].filter(session => {
                    const start = new Date(session.startTime).getTime();
                    return now - start <= THIRTY_DAYS_MS;
                });
            });
            
            // Save to file with atomic write and size checking
            const tempPath = this.dataPath + '.tmp';
            const jsonData = SafeJSON.stringify(sessions, 10 * 1024 * 1024); // 10MB limit for session files
            await fs.promises.writeFile(tempPath, jsonData);
            await fs.promises.rename(tempPath, this.dataPath);
            
            console.log('[Vibecoder.SessionManager] Session saved successfully');
        } catch (error) {
            console.error('[Vibecoder.SessionManager] Error saving session:', error);
            // Try non-blocking fallback save using worker thread simulation
            try {
                setTimeout(async () => {
                    try {
                        const sessions = this.loadAllSessions();
                        const workspaceKey = this.getWorkspaceKey();
                        
                        if (!sessions[workspaceKey]) {
                            sessions[workspaceKey] = [];
                        }
                        
                        const sessionToSave = {
                            ...this.currentSession,
                            filesModified: Array.from(this.currentSession.filesModified)
                        };
                        
                        const index = sessions[workspaceKey].findIndex(s => s.id === this.currentSession.id);
                        if (index >= 0) {
                            sessions[workspaceKey][index] = sessionToSave;
                        } else {
                            sessions[workspaceKey].push(sessionToSave);
                        }
                        
                        const fallbackJsonData = SafeJSON.stringify(sessions, 5 * 1024 * 1024); // 5MB limit for fallback
                        await fs.promises.writeFile(this.dataPath, fallbackJsonData);
                        console.log('[Vibecoder.SessionManager] Fallback async save successful');
                    } catch (fallbackError) {
                        console.error('[Vibecoder.SessionManager] Fallback save failed:', fallbackError);
                        // Last resort: Fire and forget write
                        this.fireAndForgetSave();
                    }
                }, 100);
            } catch (fallbackError) {
                console.error('[Vibecoder.SessionManager] Could not schedule fallback save:', fallbackError);
            }
        } finally {
            this.saveInProgress = false;
            
            // Handle pending save
            if (this.pendingSave) {
                this.pendingSave = false;
                setTimeout(() => this.saveSession(), 100); // Retry after 100ms
            }
        }
    }

    /**
     * Start a new session
     */
    startNewSession(): void {
        // End current session
        if (this.currentSession && !this.currentSession.endTime) {
            this.currentSession.endTime = new Date().toISOString();
            this.saveSession();
        }
        
        // Create new session
        this.currentSession = this.createNewSession();
        console.log('[Vibecoder.SessionManager] Started new session:', this.currentSession.id);
    }

    /**
     * Clean up sessions older than threshold
     */
    async cleanupOldSessions(): Promise<number> {
        try {
            const sessions = this.loadAllSessions();
            const before = this.countTotalSessions(sessions);
            
            this.cleanupOldSessionsInternal(sessions);
            
            fs.writeFileSync(this.dataPath, JSON.stringify(sessions, null, 2));
            
            const after = this.countTotalSessions(sessions);
            const removed = before - after;
            
            console.log(`[SessionManager] Cleanup complete: removed ${removed} old sessions`);
            return removed;
        } catch (error) {
            console.error('[Vibecoder.SessionManager] Error during cleanup:', error);
            return 0;
        }
    }

    /**
     * Get all sessions for reporting
     */
    getAllSessions(): { [workspace: string]: Session[] } {
        return this.loadAllSessions();
    }

    /**
     * Export session data
     */
    exportSessionData(
        startDate?: Date,
        endDate?: Date,
        workspace?: string
    ): { [workspace: string]: Session[] } {
        const allSessions = this.loadAllSessions();
        const result: { [workspace: string]: Session[] } = {};
        
        const workspaces = workspace ? [workspace] : Object.keys(allSessions);
        
        workspaces.forEach(ws => {
            if (allSessions[ws]) {
                result[ws] = allSessions[ws].filter(session => {
                    const sessionDate = new Date(session.startTime);
                    if (startDate && sessionDate < startDate) return false;
                    if (endDate && sessionDate > endDate) return false;
                    return true;
                });
            }
        });
        
        return result;
    }

    private createNewSession(): Session {
        return {
            id: `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            startTime: new Date().toISOString(),
            humanWrittenLines: 0,  // Always start with 0 manual lines
            agentGeneratedLines: 0, // Always start with 0 AI lines
            totalLines: 0,
            filesModified: new Set(),
            events: []
        };
    }

    private getWorkspaceKey(): string {
        const workspace = vscode.workspace.workspaceFolders?.[0];
        return workspace ? workspace.uri.fsPath : 'no-workspace';
    }

    private ensureStorageDirectory(): void {
        const dir = path.dirname(this.dataPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }



    private loadAllSessions(): { [workspace: string]: any[] } {
        try {
            if (fs.existsSync(this.dataPath)) {
                const data = fs.readFileSync(this.dataPath, 'utf8');
                
                // Check file size before parsing
                if (data.length > 20 * 1024 * 1024) { // 20MB limit
                    console.warn(`[Vibecoder.SessionManager] Session file too large (${data.length} bytes), truncating`);
                    // Backup the file and start fresh
                    fs.renameSync(this.dataPath, this.dataPath + '.backup');
                    return {};
                }
                
                return SafeJSON.parse(data);
            }
        } catch (error) {
            console.error('[Vibecoder.SessionManager] Error loading sessions:', error);
            // Backup corrupted file
            if (fs.existsSync(this.dataPath)) {
                try {
                    fs.renameSync(this.dataPath, this.dataPath + '.corrupted');
                    console.log('[Vibecoder.SessionManager] Corrupted session file backed up');
                } catch (backupError) {
                    console.error('[Vibecoder.SessionManager] Failed to backup corrupted file:', backupError);
                }
            }
        }
        return {};
    }

    /**
     * Last resort save method that doesn't block UI
     */
    private fireAndForgetSave(): void {
        try {
            const basicData = {
                id: this.currentSession.id,
                startTime: this.currentSession.startTime,
                humanWrittenLines: this.currentSession.humanWrittenLines,
                agentGeneratedLines: this.currentSession.agentGeneratedLines,
                totalLines: this.currentSession.totalLines
            };
            
            // Write minimal data without blocking
            const minimalJson = JSON.stringify(basicData);
            const backupPath = this.dataPath + '.emergency';
            
            setTimeout(() => {
                fs.promises.writeFile(backupPath, minimalJson).catch(() => {
                    // Silent fail for emergency save
                });
            }, 0);
            
        } catch (error) {
            // Silent fail for fire-and-forget
        }
    }

    private cleanupOldSessionsInternal(sessions: { [workspace: string]: any[] }): void {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - this.CLEANUP_AGE_DAYS);
        
        Object.keys(sessions).forEach(workspace => {
            sessions[workspace] = sessions[workspace].filter(session => {
                const sessionDate = new Date(session.startTime);
                const keep = sessionDate > cutoffDate;
                
                if (!keep) {
                    console.log(`[SessionManager] Removing old session: ${session.id} from ${session.startTime}`);
                }
                
                return keep;
            });
            
            // Remove empty workspace entries
            if (sessions[workspace].length === 0) {
                delete sessions[workspace];
            }
        });
    }

    private countTotalSessions(sessions: { [workspace: string]: any[] }): number {
        return Object.values(sessions).reduce((sum, ws) => sum + ws.length, 0);
    }
}