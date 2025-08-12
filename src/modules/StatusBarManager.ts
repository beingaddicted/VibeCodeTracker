import * as vscode from 'vscode';

export class StatusBarManager {
    private statusBarItem: vscode.StatusBarItem;
    
    constructor() {
        // Create status bar item
        this.statusBarItem = vscode.window.createStatusBarItem(
            vscode.StatusBarAlignment.Right,
            100
        );
        
        // Set command
        this.statusBarItem.command = 'vibecodetracker.showCounts';
        
        // Set tooltip
        this.statusBarItem.tooltip = 'Click to see detailed VibeCodeTracker statistics';
        
        // Show the status bar item
        this.statusBarItem.show();
    }

    /**
     * Update status bar display
     */
    updateStatusBar(humanLines: number, aiLines: number): void {
        console.log(`[Vibecoder.StatusBarManager.Debug] 📊 RECEIVED values for status bar:`, {
            humanLines,
            aiLines
        });
        
        const total = humanLines + aiLines;
        const aiPercentage = total > 0 ? ((aiLines / total) * 100).toFixed(0) : '0';
        
        // Use icons for visual appeal
        const humanIcon = '$(person)';
        const aiIcon = '$(sparkle)';
        
        const statusText = `${humanIcon} ${humanLines} | ${aiIcon} ${aiLines} (${aiPercentage}%)`;
        console.log(`[Vibecoder.StatusBarManager.Debug] 📊 SETTING status bar text:`, statusText);
        
        this.statusBarItem.text = statusText;
        
        // Update color based on AI percentage
        if (parseInt(aiPercentage) > 70) {
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        } else if (parseInt(aiPercentage) > 50) {
            this.statusBarItem.backgroundColor = undefined;
            this.statusBarItem.color = new vscode.ThemeColor('charts.yellow');
        } else {
            this.statusBarItem.backgroundColor = undefined;
            this.statusBarItem.color = undefined;
        }
    }

    /**
     * Get the status bar item
     */
    getStatusBarItem(): vscode.StatusBarItem {
        return this.statusBarItem;
    }

    /**
     * Dispose of the status bar item
     */
    dispose(): void {
        this.statusBarItem.dispose();
    }
}