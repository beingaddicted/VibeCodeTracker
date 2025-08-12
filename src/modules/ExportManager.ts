import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { SessionManager } from './SessionManager';

interface ExportData {
    summary: {
        workspace: string;
        dateRange: {
            from: string;
            to: string;
        };
        humanWrittenCode: number;
        agentGeneratedCode: number;
        totalSessions: number;
        aiAssistancePercentage: number;
    };
    sessions: any[];
    metadata: {
        exportDate: string;
        exportVersion: string;
        tool: string;
    };
    security: {
        signature: string;
        publicKey: string;
        algorithm: string;
    };
}

export class ExportManager {
    private keyPair: crypto.KeyPairSyncResult<string, string>;
    
    constructor(private sessionManager: SessionManager) {
        // Generate RSA key pair for signing
        this.keyPair = crypto.generateKeyPairSync('rsa', {
            modulusLength: 2048,
            publicKeyEncoding: {
                type: 'spki',
                format: 'pem'
            },
            privateKeyEncoding: {
                type: 'pkcs8',
                format: 'pem'
            }
        });
    }

    /**
     * Export counts with digital signature
     */
    async exportCounts(): Promise<string | undefined> {
        try {
            // Get available workspaces
            const availableWorkspaces = await this.getAvailableWorkspaces();
            if (availableWorkspaces.length === 0) {
                vscode.window.showWarningMessage('No session data found for any workspace.');
                return;
            }

            // Prompt user to select workspace
            const selectedWorkspace = await this.promptWorkspaceSelection(availableWorkspaces);
            if (!selectedWorkspace) return;

            // Get date range from user (defaults to last 30 days)
            const dateRange = await this.getDateRangeFromUser();
            if (!dateRange) return;

            // Get export location
            const saveUri = await vscode.window.showSaveDialog({
                defaultUri: vscode.Uri.file(`vibecodetracker_export_${selectedWorkspace}_${Date.now()}.json`),
                filters: { 'JSON files': ['json'] }
            });

            if (!saveUri) return;

            // Get sessions for export (selected workspace only)
            const allSessions = this.sessionManager.exportSessionData(
                dateRange.start ? new Date(dateRange.start) : undefined,
                dateRange.end ? new Date(dateRange.end) : undefined,
                selectedWorkspace
            );

            // Flatten all sessions for the selected workspace
            let workspaceSessions: any[] = [];
            if (selectedWorkspace && allSessions[selectedWorkspace]) {
                workspaceSessions = allSessions[selectedWorkspace];
            } else {
                // If workspace not found, use empty array
                workspaceSessions = [];
            }

            // Calculate summary
            const summary = this.calculateSummary({ [selectedWorkspace]: workspaceSessions }, selectedWorkspace, dateRange);

            // Create export data
            const exportData: Omit<ExportData, 'security'> = {
                summary,
                sessions: workspaceSessions,
                metadata: {
                    exportDate: new Date().toISOString(),
                    exportVersion: '1.0.0',
                    tool: 'VibeCodeTracker'
                }
            };

            // Create signature
            const dataString = JSON.stringify(exportData);
            const sign = crypto.createSign('RSA-SHA256');
            sign.update(dataString);
            const signature = sign.sign(this.keyPair.privateKey, 'base64');

            // Create final export with signature
            const finalExport: ExportData = {
                ...exportData,
                security: {
                    signature,
                    publicKey: this.keyPair.publicKey,
                    algorithm: 'RSA-SHA256'
                }
            };

            // Write to file
            fs.writeFileSync(saveUri.fsPath, JSON.stringify(finalExport, null, 2));

            return saveUri.fsPath;
        } catch (error) {
            console.error('[Vibecoder.ExportManager] Export error:', error);
            throw error;
        }
    }

    /**
     * Verify exported file authenticity
     */
    async verifyExport(filePath: string): Promise<boolean> {
        try {
            const fileContent = fs.readFileSync(filePath, 'utf8');
            const exportData: ExportData = JSON.parse(fileContent);

            // Extract signature and data
            const { security, ...dataWithoutSecurity } = exportData;
            
            // Recreate the data string that was signed
            const dataString = JSON.stringify(dataWithoutSecurity);

            // Verify signature
            const verify = crypto.createVerify('RSA-SHA256');
            verify.update(dataString);
            
            const isValid = verify.verify(
                security.publicKey,
                security.signature,
                'base64'
            );

            if (isValid) {
                // Show file contents
                const doc = await vscode.workspace.openTextDocument({
                    content: JSON.stringify(exportData, null, 2),
                    language: 'json'
                });
                await vscode.window.showTextDocument(doc);
            }

            return isValid;
        } catch (error) {
            console.error('[Vibecoder.ExportManager] Verification error:', error);
            return false;
        }
    }

    /**
     * Get all available workspaces from session data
     */
    private async getAvailableWorkspaces(): Promise<string[]> {
        const allSessions = this.sessionManager.getAllSessions();
        const workspaces = Object.keys(allSessions).filter(workspace => {
            const sessions = allSessions[workspace];
            // Only include workspaces that have sessions in the last 30 days
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            
            return sessions.some(session => {
                const sessionDate = new Date(session.startTime);
                return sessionDate >= thirtyDaysAgo;
            });
        });
        
        return workspaces;
    }

    /**
     * Prompt user to select workspace for export
     */
    private async promptWorkspaceSelection(workspaces: string[]): Promise<string | undefined> {
        if (workspaces.length === 1) {
            // If only one workspace, auto-select it
            return workspaces[0];
        }

        const workspaceItems = workspaces.map(workspace => {
            const displayName = workspace === 'no-workspace' ? 'No Workspace' : this.getWorkspaceDisplayName(workspace);
            return {
                label: displayName,
                description: workspace,
                detail: `Export data for ${displayName}`,
                workspace: workspace
            };
        });

        const selected = await vscode.window.showQuickPick(workspaceItems, {
            placeHolder: 'Select workspace to export',
            title: 'Workspace Selection',
            ignoreFocusOut: true
        });

        return selected?.workspace;
    }

    private getWorkspaceDisplayName(workspacePath: string): string {
        if (workspacePath === 'no-workspace') {
            return 'No Workspace';
        }
        
        // Extract just the folder name from the full path
        return workspacePath.split(/[/\\]/).pop() || workspacePath;
    }

    /**
     * Get date range from user (defaults to last 30 days)
     */
    private async getDateRangeFromUser(): Promise<{ start: Date; end: Date } | undefined> {
        const quickPicks = [
            { label: 'Today', days: 0 },
            { label: 'Last 7 days', days: 7 },
            { label: 'Last 15 days', days: 15 },
            { label: 'Last 30 days', days: 30, picked: true } // Default selection
        ];

        const selected = await vscode.window.showQuickPick(quickPicks, {
            placeHolder: 'Select date range for export (defaults to Last 30 days)',
            title: 'Export Date Range'
        });

        if (!selected) return;

        const end = new Date();
        const start = new Date();

        if (selected.days === -1) {
            start.setFullYear(2000); // Far past date
        } else if (selected.days === 0) {
            start.setHours(0, 0, 0, 0);
        } else {
            start.setDate(start.getDate() - selected.days);
        }

        return { start, end };
    }

    /**
     * Calculate summary statistics
     */
    private calculateSummary(
        sessions: { [workspace: string]: any[] },
        workspace: string,
        dateRange: { start: Date; end: Date }
    ): ExportData['summary'] {
        const workspaceSessions = sessions[workspace] || [];
        
        let humanTotal = 0;
        let aiTotal = 0;

        workspaceSessions.forEach(session => {
            humanTotal += session.humanWrittenLines || 0;
            aiTotal += session.agentGeneratedLines || 0;
        });

        const total = humanTotal + aiTotal;
        const aiPercentage = total > 0 ? (aiTotal / total) * 100 : 0;

        return {
            workspace,
            dateRange: {
                from: dateRange.start.toISOString().split('T')[0],
                to: dateRange.end.toISOString().split('T')[0]
            },
            humanWrittenCode: humanTotal,
            agentGeneratedCode: aiTotal,
            totalSessions: workspaceSessions.length,
            aiAssistancePercentage: parseFloat(aiPercentage.toFixed(2))
        };
    }
}