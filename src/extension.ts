import * as vscode from "vscode";

// Core modules
import { HybridModeDetector } from "./modules/HybridModeDetector";
import { AIDetector } from "./modules/AIDetector";
import { LineCounter } from "./modules/LineCounter";
import { OwnershipManager } from "./modules/OwnershipManager";
import { SessionManager } from "./modules/SessionManager";
import { ChangeProcessor } from "./modules/ChangeProcessor";
import { StatusBarManager } from "./modules/StatusBarManager";
import { ExportManager } from "./modules/ExportManager";
import { ReportGenerator } from "./modules/ReportGenerator";

let hybridModeDetector: HybridModeDetector;
let aiDetector: AIDetector;
let lineCounter: LineCounter;
let ownershipManager: OwnershipManager;
let sessionManager: SessionManager;
let changeProcessor: ChangeProcessor;
let statusBarManager: StatusBarManager | null;
let exportManager: ExportManager;
let reportGenerator: ReportGenerator;

let changeCount = 0;
const AUTO_SAVE_INTERVAL = 10;
let memoryCleanupTimer: NodeJS.Timeout | undefined;

export async function activate(context: vscode.ExtensionContext) {
      console.log("[Vibecoder.Extension] 🚀🚀🚀 VibeCodeTracker NEW VERSION WITH DEBUGGING is now active! 🚀🚀🚀");

  try {
    // Initialize modules
    hybridModeDetector = new HybridModeDetector();
    aiDetector = new AIDetector();
    sessionManager = new SessionManager(context);
    lineCounter = new LineCounter(sessionManager.getCurrentSession().id);
    ownershipManager = new OwnershipManager(lineCounter);
    changeProcessor = new ChangeProcessor(
      hybridModeDetector,
      aiDetector,
      lineCounter,
      ownershipManager,
      sessionManager
    );
    // Dispose any existing status bar item before creating a new one
    if (statusBarManager) {
      statusBarManager.dispose();
    }
    statusBarManager = new StatusBarManager();
    exportManager = new ExportManager(sessionManager);
    reportGenerator = new ReportGenerator(sessionManager);

    // Log the session file path for debugging
            console.log('[Vibecoder.Extension] Session file path:', context.globalStorageUri.fsPath + require('path').sep + 'sessions.json');

    // Load existing session or create new one
    sessionManager.loadOrCreateSession();

    // RESET ALL COUNTERS TO 0 ON VS CODE RESTART
    console.log('[Vibecoder.Extension] 🔄 Resetting all counters to 0 on VS Code restart');
    lineCounter.reset();
    ownershipManager.reset();
    hybridModeDetector.reset();
    aiDetector.reset();
    changeProcessor.reset();

    // Initialize content cache for already open documents
    changeProcessor.initializeCacheForOpenDocuments();

    // Initialize clipboard monitoring for enhanced paste detection
    try {
      await aiDetector.initializeClipboardMonitoring();
    } catch (error) {
      console.warn('[Vibecoder.Extension] Clipboard monitoring initialization failed:', error);
    }

    // Set up status bar
    if (statusBarManager) {
      statusBarManager.updateStatusBar(
        sessionManager.getCurrentSession().humanWrittenLines,
        sessionManager.getCurrentSession().agentGeneratedLines
      );
    }

    // Set up periodic memory cleanup (every 5 minutes)
    memoryCleanupTimer = setInterval(() => {
      try {
        lineCounter.performMemoryCleanup();
      } catch (error) {
        console.error('[Vibecoder.Extension] Error during periodic cleanup:', error);
      }
    }, 5 * 60 * 1000);

  } catch (error) {
    console.error('[Vibecoder.Extension] Error during activation:', error);
    vscode.window.showErrorMessage(`VibeCodeTracker activation failed: ${error}`);
    return;
  }

  // Enhanced text document change listener with comprehensive error handling and telemetry
  const changeDisposable = vscode.workspace.onDidChangeTextDocument(
    async (event) => {
              console.log('[Vibecoder.Extension] 📢 TEXT DOCUMENT CHANGE EVENT RECEIVED');
      const processingStartTime = Date.now();
      
      try {
        // Enhanced validation
        if (!event || !event.document) {
          console.warn('[Vibecoder.Extension] Invalid event or document received');
          return;
        }
        
        if (event.document.isClosed) {
          console.warn('[Vibecoder.Extension] Document is closed, skipping processing');
          return;
        }
        
        if (event.document.uri.scheme !== "file") {
          console.log('[Vibecoder.Extension] Non-file document, skipping:', event.document.uri.scheme);
          return;
        }

        // Process the change
        console.log('[Vibecoder.Extension] 🚀 CALLING ChangeProcessor.processChange()');
        await changeProcessor.processChange(event);
        console.log('[Vibecoder.Extension] ✅ ChangeProcessor.processChange() completed');

        // Update status bar with error handling
        try {
          const session = sessionManager.getCurrentSession();
          console.log(`[Vibecoder.Extension.Debug] 📊 UPDATING STATUS BAR with session values:`, {
            humanWrittenLines: session.humanWrittenLines,
            agentGeneratedLines: session.agentGeneratedLines,
            totalLines: session.totalLines
          });
          if (statusBarManager) {
            statusBarManager.updateStatusBar(
              session.humanWrittenLines,
              session.agentGeneratedLines
            );
          }
        } catch (statusError) {
          console.error('[Extension] Error updating status bar:', statusError);
        }

        // Auto-save with enhanced error handling
        changeCount++;
        if (changeCount >= AUTO_SAVE_INTERVAL) {
          try {
            await sessionManager.saveSession();
            changeCount = 0;
            console.log('[Vibecoder.Extension] Auto-save completed successfully');
          } catch (saveError) {
            console.error("[Vibecoder.Extension] Error during auto-save:", saveError);
            // Attempt emergency save
            try {
              setTimeout(() => sessionManager.saveSession(), 1000);
            } catch (emergencyError) {
              console.error("[Vibecoder.Extension] Emergency save also failed:", emergencyError);
            }
          }
        }

        // Log performance metrics periodically
        const processingTime = Date.now() - processingStartTime;
        if (changeCount % 50 === 0) {
          const metrics = changeProcessor.getMetrics();
          console.log('[Vibecoder.Extension] Performance metrics:', {
            processingTime,
            ...metrics,
            changeCount,
            documentUri: event.document.uri.toString().split('/').pop()
          });
        }

      } catch (error) {
        console.error("[Vibecoder.Extension] Critical error processing document change:", error);
        
        // Enhanced error context logging with type safety
        const errorMessage = error instanceof Error ? error.message : String(error);
        const errorStack = error instanceof Error ? error.stack : undefined;
        
        // Safe error context creation to prevent performance issues
        try {
          const errorContext = {
            error: errorMessage,
            stack: errorStack?.substring(0, 1000), // Limit stack trace length
            documentUri: event.document?.uri?.toString(),
            documentScheme: event.document?.uri?.scheme,
            changeCount: event.contentChanges?.length,
            changesSample: event.contentChanges?.slice(0, 2).map(c => ({
              text: c.text.substring(0, 30), // Reduced sample size
              rangeStart: c.range.start,
              rangeEnd: c.range.end
            })),
            processingTime: Date.now() - processingStartTime,
            timestamp: new Date().toISOString()
          };
          
          // Use lightweight logging for error context
          const contextString = JSON.stringify(errorContext);
          if (contextString.length < 5000) { // Only log if context is reasonable size
            console.error('[Extension] Error context:', contextString);
          } else {
            console.error('[Extension] Error context too large, logging basic info:', {
              error: errorMessage,
              processingTime: Date.now() - processingStartTime,
              changeCount: event.contentChanges?.length
            });
          }
        } catch (contextError) {
          console.error('[Extension] Failed to create error context:', contextError);
        }
        
        // Show user-friendly error for critical failures
        if (errorMessage.includes('out of memory') || errorMessage.includes('timeout')) {
          vscode.window.showWarningMessage(
            'CopilotTracker: Performance issue detected. Some tracking may be delayed.'
          );
        }
      }
    }
  );

  // Register commands
  const showCountsCommand = vscode.commands.registerCommand(
    "vibecodetracker.showCounts",
    () => {
      try {
        const session = sessionManager.getCurrentSession();
        const aiPercentage =
          session.totalLines > 0
            ? (
                (session.agentGeneratedLines / session.totalLines) *
                100
              ).toFixed(1)
            : "0.0";

        vscode.window.showInformationMessage(
          `Current Session Stats:\n` +
            `Human Lines: ${session.humanWrittenLines}\n` +
            `AI Lines: ${session.agentGeneratedLines}\n` +
            `Total Lines: ${session.totalLines}\n` +
            `AI Assistance: ${aiPercentage}%\n` +
            `Duration: ${formatDuration(
              Date.now() - new Date(session.startTime).getTime()
            )}`
        );
      } catch (error) {
        vscode.window.showErrorMessage(`Error showing counts: ${error}`);
      }
    }
  );

  const exportCountsCommand = vscode.commands.registerCommand(
    "vibecodetracker.exportCounts",
    async () => {
      try {
        const result = await exportManager.exportCounts();
        if (result) {
          vscode.window.showInformationMessage(`Export saved to: ${result}`);
        }
      } catch (error) {
        vscode.window.showErrorMessage(`Export failed: ${error}`);
      }
    }
  );

  const verifyExportCommand = vscode.commands.registerCommand(
    "vibecodetracker.verifyExport",
    async () => {
      try {
        const fileUri = await vscode.window.showOpenDialog({
          canSelectMany: false,
          filters: { "JSON files": ["json"] },
        });

        if (fileUri && fileUri[0]) {
          const verified = await exportManager.verifyExport(fileUri[0].fsPath);
          if (verified) {
            vscode.window.showInformationMessage(
              "✅ File is authentic and has not been tampered with!"
            );
          } else {
            vscode.window.showWarningMessage(
              "⚠️ File signature verification failed! File may have been modified."
            );
          }
        }
      } catch (error) {
        vscode.window.showErrorMessage(`Verification failed: ${error}`);
      }
    }
  );

  const generateReportCommand = vscode.commands.registerCommand(
    "vibecodetracker.generateReport",
    async () => {
      try {
        const report = await reportGenerator.generateComprehensiveReport();
        const uri = await vscode.workspace.openTextDocument({
          content: report,
          language: "markdown",
        });
        await vscode.window.showTextDocument(uri);
      } catch (error) {
        vscode.window.showErrorMessage(`Report generation failed: ${error}`);
      }
    }
  );

  const resetCountsCommand = vscode.commands.registerCommand(
    "vibecodetracker.resetCounts",
    async () => {
      try {
        const answer = await vscode.window.showWarningMessage(
          "Are you sure you want to reset all counts? Current session will be saved.",
          "Yes",
          "No"
        );

        if (answer === "Yes") {
          sessionManager.saveSession();
          sessionManager.startNewSession();
          lineCounter.reset();
          ownershipManager.reset();
          hybridModeDetector.reset();

          if (statusBarManager) {
            statusBarManager.updateStatusBar(0, 0);
          }
          vscode.window.showInformationMessage("Counts reset successfully!");
        }
      } catch (error) {
        vscode.window.showErrorMessage(`Reset failed: ${error}`);
      }
    }
  );

  const startNewSessionCommand = vscode.commands.registerCommand(
    "vibecodetracker.startNewSession",
    () => {
      try {
        sessionManager.saveSession();
        sessionManager.startNewSession();
        vscode.window.showInformationMessage("New session started!");
      } catch (error) {
        vscode.window.showErrorMessage(`Failed to start new session: ${error}`);
      }
    }
  );

  const cleanupCommand = vscode.commands.registerCommand(
    "vibecodetracker.cleanupOldSessions",
    async () => {
      try {
        const removed = await sessionManager.cleanupOldSessions();
        vscode.window.showInformationMessage(
          `Cleanup complete! Removed ${removed} old sessions.`
        );
      } catch (error) {
        vscode.window.showErrorMessage(`Cleanup failed: ${error}`);
      }
    }
  );

  // Add disposables to context
  context.subscriptions.push(
    changeDisposable,
    showCountsCommand,
    exportCountsCommand,
    verifyExportCommand,
    generateReportCommand,
    resetCountsCommand,
    startNewSessionCommand,
    cleanupCommand,
    statusBarManager.getStatusBarItem()
  );

  // NOTE: Enter key handling is now disabled to prevent double counting
  // All line counting is handled by the real-time text document change listener
  // which provides more accurate and comprehensive tracking
  /*
  vscode.commands.registerCommand("type", async (args) => {
    if (args.text === "\n") {
      handleSuperSmartEnterKeyPress();
    }
    return vscode.commands.executeCommand("default:type", args);
  });
  */
}

// NOTE: This function is disabled to prevent double counting
// All line counting is now handled by the comprehensive text document change listener
/*
function handleSuperSmartEnterKeyPress() {
  try {
    console.log("[Vibecoder.Extension] Enter key pressed - starting handler");
    
    const editor = vscode.window.activeTextEditor;
    if (!editor || !editor.document) {
      console.log("[Vibecoder.Extension] Skipped: No active editor or document");
      return;
    }

    const document = editor.document;
    const position = editor.selection.active;
    const currentLine = position.line;

    console.log(`[Enter] Current line: ${currentLine}, Position: ${position.character}`);

    // Only process in manual mode
    const currentMode = hybridModeDetector.getCurrentMode();
    console.log(`[Vibecoder.Extension] Current mode: ${currentMode}`);
    if (currentMode !== "MANUAL") {
      console.log("[Vibecoder.Extension] Skipped: Not in manual mode");
      return;
    }

    console.log("[Vibecoder.Extension] ✅ Manual mode confirmed - delegating to LineCounter");

    // Delegate all logic to LineCounter.handleEnterKey - it has the proper checks
    lineCounter.handleEnterKey(document, position, 'MANUAL');
    
    // Update session with latest counts
    const counts = lineCounter.getCounts();
    sessionManager.updateCurrentSession({
      humanWrittenLines: counts.manual,
      agentGeneratedLines: counts.ai,
      totalLines: counts.total,
    });
    
    // Immediately save session after manual line count
    sessionManager.saveSession();

    console.log("[Vibecoder.Extension] ✅ Counted: Manual line added and session saved");
    console.log(`[Enter] 📊 Updated counts - Manual: ${counts.manual}, AI: ${counts.ai}, Total: ${counts.total}`);
  } catch (error) {
    console.error("[Vibecoder.Extension] Error:", error);
  }
}
*/

export function deactivate() {
  console.log('[Vibecoder.Extension] Deactivating extension...');
  
  try {
    // Clear memory cleanup timer
    if (memoryCleanupTimer) {
      clearInterval(memoryCleanupTimer);
      memoryCleanupTimer = undefined;
    }
    
    // Save session on deactivation
    if (sessionManager) {
      sessionManager.saveSession();
    }

    // Dispose status bar manager
    if (statusBarManager) {
      statusBarManager.dispose();
      statusBarManager = null;
    }
    
    // Perform final memory cleanup
    if (lineCounter) {
      lineCounter.performMemoryCleanup();
    }
    
    console.log('[Vibecoder.Extension] Extension deactivated successfully');
  } catch (error) {
    console.error('[Vibecoder.Extension] Error during deactivation:', error);
  }
}

function formatDuration(ms: number): string {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return `${hours}h ${minutes}m`;
}
