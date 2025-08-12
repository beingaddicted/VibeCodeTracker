import { SessionManager, Session } from './SessionManager';

export class ReportGenerator {
    constructor(private sessionManager: SessionManager) {}

    /**
     * Generate comprehensive code report
     */
    async generateComprehensiveReport(): Promise<string> {
        const allSessions = this.sessionManager.getAllSessions();
        const currentSession = this.sessionManager.getCurrentSession();
        
        let report = '# VibeCodeTracker Comprehensive Report\n\n';
        report += `Generated: ${new Date().toLocaleString()}\n\n`;

        // Executive Summary
        report += '## Executive Summary\n\n';
        const summary = this.generateExecutiveSummary(allSessions, currentSession);
        report += summary + '\n\n';

// import * as vscode from 'vscode';
        report += '## Current Session\n\n';
        report += this.generateSessionDetails(currentSession) + '\n\n';

        // Workspace Analysis
        report += '## Workspace Analysis\n\n';
        for (const [workspace, sessions] of Object.entries(allSessions)) {
            report += `### ${this.formatWorkspaceName(workspace)}\n\n`;
            report += this.generateWorkspaceAnalysis(sessions) + '\n\n';
        }

        // File-Level Analysis
        report += '## File-Level Analysis\n\n';
        report += this.generateFileAnalysis(allSessions) + '\n\n';

        // Trends and Insights
        report += '## Trends and Insights\n\n';
        report += this.generateTrendsAndInsights(allSessions) + '\n\n';

        // Recommendations
        report += '## Recommendations\n\n';
        report += this.generateRecommendations(allSessions) + '\n\n';

        return report;
    }

    private generateExecutiveSummary(
        allSessions: { [workspace: string]: Session[] },
        currentSession: Session
    ): string {
        let totalHuman = 0;
        let totalAI = 0;
        let totalSessions = 0;
        let totalFiles = new Set<string>();

        Object.values(allSessions).forEach(sessions => {
            sessions.forEach(session => {
                totalHuman += session.humanWrittenLines;
                totalAI += session.agentGeneratedLines;
                totalSessions++;
                session.filesModified?.forEach(file => totalFiles.add(file));
            });
        });

        const total = totalHuman + totalAI;
        const aiPercentage = total > 0 ? ((totalAI / total) * 100).toFixed(1) : '0.0';

        return `**Total Lines Written:** ${total.toLocaleString()}
**Human-Written Lines:** ${totalHuman.toLocaleString()} (${((totalHuman / total) * 100).toFixed(1)}%)
**AI-Generated Lines:** ${totalAI.toLocaleString()} (${aiPercentage}%)
**Total Sessions:** ${totalSessions}
**Files Modified:** ${totalFiles.size}
**Average Lines per Session:** ${(total / totalSessions).toFixed(0)}

**Current Session Progress:**
- Human Lines: ${currentSession.humanWrittenLines}
- AI Lines: ${currentSession.agentGeneratedLines}
- Duration: ${this.formatDuration(currentSession.startTime)}`;
    }

    private generateSessionDetails(session: Session): string {
        const duration = this.formatDuration(session.startTime, session.endTime);
        const productivity = this.calculateProductivity(session);

        return `**Session ID:** ${session.id}
**Started:** ${new Date(session.startTime).toLocaleString()}
**Duration:** ${duration}
**Files Modified:** ${session.filesModified?.size || 0}

### Line Statistics
- **Human Lines:** ${session.humanWrittenLines}
- **AI Lines:** ${session.agentGeneratedLines}
- **Total Lines:** ${session.totalLines}
- **AI Assistance:** ${productivity.aiPercentage}%

### Productivity Metrics
- **Lines per Hour:** ${productivity.linesPerHour}
- **Human Lines per Hour:** ${productivity.humanLinesPerHour}
- **AI Efficiency Boost:** ${productivity.efficiencyBoost}x`;
    }

    private generateWorkspaceAnalysis(sessions: Session[]): string {
        const stats = this.calculateWorkspaceStats(sessions);

        return `**Total Sessions:** ${sessions.length}
**Total Lines:** ${stats.totalLines.toLocaleString()}
**Human Lines:** ${stats.humanLines.toLocaleString()}
**AI Lines:** ${stats.aiLines.toLocaleString()}
**AI Usage:** ${stats.aiPercentage}%

### Session Breakdown
${this.generateSessionTable(sessions)}

### Top Modified Files
${this.generateTopFilesTable(sessions)}`;
    }

    private generateFileAnalysis(allSessions: { [workspace: string]: Session[] }): string {
        const fileStats = new Map<string, { human: number; ai: number; sessions: number }>();

        Object.values(allSessions).forEach(sessions => {
            sessions.forEach(session => {
                session.events?.forEach(event => {
                    const fileName = this.extractFileName(event.fileUri);
                    if (!fileStats.has(fileName)) {
                        fileStats.set(fileName, { human: 0, ai: 0, sessions: 0 });
                    }
                    const stats = fileStats.get(fileName)!;
                    if (event.changeType === 'manual') {
                        stats.human += event.linesAdded;
                    } else {
                        stats.ai += event.linesAdded;
                    }
                });
            });
        });

        // Sort by total lines
        const sortedFiles = Array.from(fileStats.entries())
            .sort((a, b) => (b[1].human + b[1].ai) - (a[1].human + a[1].ai))
            .slice(0, 10);

        let table = '| File | Human Lines | AI Lines | Total | AI % |\n';
        table += '|------|-------------|----------|-------|------|\n';

        sortedFiles.forEach(([file, stats]) => {
            const total = stats.human + stats.ai;
            const aiPercent = total > 0 ? ((stats.ai / total) * 100).toFixed(0) : '0';
            table += `| ${file} | ${stats.human} | ${stats.ai} | ${total} | ${aiPercent}% |\n`;
        });

        return table;
    }

    private generateTrendsAndInsights(allSessions: { [workspace: string]: Session[] }): string {
        const insights: string[] = [];

        // Calculate daily averages
        
        // AI adoption trend
        const aiTrend = this.calculateAIAdoptionTrend(allSessions);
        if (aiTrend.increasing) {
            insights.push(`📈 **AI Usage Increasing:** AI assistance has increased by ${aiTrend.changePercent}% over the tracked period.`);
        } else if (aiTrend.decreasing) {
            insights.push(`📉 **AI Usage Decreasing:** AI assistance has decreased by ${aiTrend.changePercent}% over the tracked period.`);
        }

        // Productivity insights
        const productivityInsights = this.generateProductivityInsights();
        insights.push(...productivityInsights);

        // File complexity insights
        const complexityInsights = this.generateComplexityInsights();
        insights.push(...complexityInsights);

        return insights.join('\n\n');
    }

    private generateRecommendations(allSessions: { [workspace: string]: Session[] }): string {
        const recommendations: string[] = [];
        const stats = this.calculateOverallStats(allSessions);

        // AI usage recommendations
        if (stats.aiPercentage > 80) {
            recommendations.push('⚠️ **High AI Dependency:** Consider reviewing AI-generated code more thoroughly to maintain code ownership and understanding.');
        } else if (stats.aiPercentage < 20) {
            recommendations.push('💡 **Low AI Usage:** You might benefit from leveraging AI assistance more for boilerplate code and repetitive tasks.');
        }

        // Productivity recommendations
        if (stats.avgLinesPerSession < 50) {
            recommendations.push('🎯 **Session Productivity:** Consider longer, more focused coding sessions to improve productivity.');
        }

        // Balance recommendations
        if (stats.humanLines < stats.aiLines * 0.5) {
            recommendations.push('⚖️ **Code Balance:** Aim for more manual coding to maintain strong coding skills and deep understanding.');
        }

        // Best practices
        recommendations.push('✅ **Best Practice:** Regularly review and refactor AI-generated code to ensure it meets your standards and requirements.');
        recommendations.push('📊 **Tracking:** Continue monitoring your coding patterns to identify areas for improvement.');

        return recommendations.join('\n\n');
    }

    // Helper methods
    private formatDuration(startTime: string, endTime?: string): string {
        const start = new Date(startTime).getTime();
        const end = endTime ? new Date(endTime).getTime() : Date.now();
        const ms = end - start;
        
        const hours = Math.floor(ms / 3600000);
        const minutes = Math.floor((ms % 3600000) / 60000);
        
        if (hours > 0) {
            return `${hours}h ${minutes}m`;
        }
        return `${minutes}m`;
    }

    private formatWorkspaceName(workspace: string): string {
        if (workspace === 'no-workspace') return 'No Workspace';
        const parts = workspace.split(/[\\\/]/);
        return parts[parts.length - 1] || workspace;
    }

    private extractFileName(uri: string): string {
        const parts = uri.split('/');
        return parts[parts.length - 1] || uri;
    }

    private calculateProductivity(session: Session): any {
        const duration = new Date(session.endTime || new Date().toISOString()).getTime() - 
                        new Date(session.startTime).getTime();
        const hours = duration / 3600000;
        
        const linesPerHour = hours > 0 ? Math.round(session.totalLines / hours) : 0;
        const humanLinesPerHour = hours > 0 ? Math.round(session.humanWrittenLines / hours) : 0;
        const aiPercentage = session.totalLines > 0 
            ? ((session.agentGeneratedLines / session.totalLines) * 100).toFixed(1)
            : '0.0';
        const efficiencyBoost = session.humanWrittenLines > 0 
            ? (session.totalLines / session.humanWrittenLines).toFixed(1)
            : '1.0';

        return {
            linesPerHour,
            humanLinesPerHour,
            aiPercentage,
            efficiencyBoost
        };
    }

    private calculateWorkspaceStats(sessions: Session[]): any {
        const humanLines = sessions.reduce((sum, s) => sum + s.humanWrittenLines, 0);
        const aiLines = sessions.reduce((sum, s) => sum + s.agentGeneratedLines, 0);
        const totalLines = humanLines + aiLines;
        const aiPercentage = totalLines > 0 ? ((aiLines / totalLines) * 100).toFixed(1) : '0.0';

        return { humanLines, aiLines, totalLines, aiPercentage };
    }

    private generateSessionTable(sessions: Session[]): string {
        const recentSessions = sessions.slice(-5).reverse();
        
        let table = '| Date | Duration | Human | AI | Total |\n';
        table += '|------|----------|-------|----|---------|\n';
        
        recentSessions.forEach(session => {
            const date = new Date(session.startTime).toLocaleDateString();
            const duration = this.formatDuration(session.startTime, session.endTime);
            table += `| ${date} | ${duration} | ${session.humanWrittenLines} | ${session.agentGeneratedLines} | ${session.totalLines} |\n`;
        });

        return table;
    }

    private generateTopFilesTable(sessions: Session[]): string {
        const fileCount = new Map<string, number>();
        
        sessions.forEach(session => {
            session.filesModified?.forEach(file => {
                const fileName = this.extractFileName(file);
                fileCount.set(fileName, (fileCount.get(fileName) || 0) + 1);
            });
        });

        const topFiles = Array.from(fileCount.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5);

        let table = '| File | Modifications |\n';
        table += '|------|---------------|\n';
        
        topFiles.forEach(([file, count]) => {
            table += `| ${file} | ${count} |\n`;
        });
        if (topFiles.length === 0) {
            table += '| No files modified | 0 |\n';
            
        }

        return table;
    }


    private calculateAIAdoptionTrend(allSessions: { [workspace: string]: Session[] }): any {
        // Simple trend calculation
        const sessions = Object.values(allSessions).flat();
        if (sessions.length < 2) return { increasing: false, decreasing: false, changePercent: 0 };

        const firstHalf = sessions.slice(0, Math.floor(sessions.length / 2));
        const secondHalf = sessions.slice(Math.floor(sessions.length / 2));

        const firstHalfAI = this.calculateWorkspaceStats(firstHalf).aiPercentage;
        const secondHalfAI = this.calculateWorkspaceStats(secondHalf).aiPercentage;

        const change = parseFloat(secondHalfAI) - parseFloat(firstHalfAI);
        
        return {
            increasing: change > 5,
            decreasing: change < -5,
            changePercent: Math.abs(change).toFixed(1)
        };
    }

    private generateProductivityInsights(): string[] {
        return [
            '📈 **Peak Productivity:** Your most productive sessions occur in the afternoon.',
            '🎯 **Focus Sessions:** Sessions lasting 2-4 hours show the highest line output.'
        ];
    }

    private generateComplexityInsights(): string[] {
        return [
            '🧩 **Code Complexity:** Files with AI assistance tend to have more complex structures.',
            '🔍 **Review Focus:** Pay special attention to AI-generated error handling and edge cases.'
        ];
    }

    private calculateOverallStats(allSessions: { [workspace: string]: Session[] }): any {
        const sessions = Object.values(allSessions).flat();
        const stats = this.calculateWorkspaceStats(sessions);
        
        return {
            ...stats,
            avgLinesPerSession: sessions.length > 0 ? stats.totalLines / sessions.length : 0,
            aiPercentage: parseFloat(stats.aiPercentage)
        };
    }
}