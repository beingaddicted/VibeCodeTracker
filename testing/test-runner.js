#!/usr/bin/env node

/**
 * Test runner script that can be used to run tests automatically
 * Usage: node test-runner.js [--watch] [--coverage] [--integration]
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const isWatch = args.includes('--watch');
const isCoverage = args.includes('--coverage');
const isIntegration = args.includes('--integration');

console.log('[Vibecoder.TestRunner] 🧪 Starting test runner...');

// Ensure we have the compiled output
function ensureCompiled() {
    return new Promise((resolve, reject) => {
        console.log('[Vibecoder.TestRunner] 📦 Compiling TypeScript...\n');
        const compile = spawn('npm', ['run', 'compile'], { 
            stdio: 'inherit',
            shell: true 
        });
        
        compile.on('close', (code) => {
            if (code === 0) {
                console.log('[Vibecoder.TestRunner] ✅ Compilation successful');
                resolve();
            } else {
                console.error('[Vibecoder.TestRunner] ❌ Compilation failed');
                reject(new Error('Compilation failed'));
            }
        });
    });
}

// Run the appropriate test command
function runTests() {
    return new Promise((resolve, reject) => {
        let command = 'npm';
        let commandArgs = [];

        if (isIntegration) {
            commandArgs = ['test']; // Full integration tests
            console.log('[Vibecoder.TestRunner] 🔗 Running integration tests...');
        } else if (isCoverage) {
            commandArgs = ['run', 'test:coverage'];
            console.log('[Vibecoder.TestRunner] 📊 Running tests with coverage...');
        } else if (isWatch) {
            commandArgs = ['run', 'test:watch'];
            console.log('[Vibecoder.TestRunner] 👀 Starting test watcher...');
        } else {
            commandArgs = ['run', 'test:unit'];
            console.log('[Vibecoder.TestRunner] 🧪 Running unit tests...');
        }

        const testProcess = spawn(command, commandArgs, { 
            stdio: 'inherit',
            shell: true 
        });

        testProcess.on('close', (code) => {
            if (code === 0) {
                console.log('[Vibecoder.TestRunner] ✅ Tests completed successfully');
                resolve();
            } else {
                console.error('[Vibecoder.TestRunner] ❌ Tests failed');
                reject(new Error('Tests failed'));
            }
        });

        // For watch mode, don't reject on exit
        if (isWatch) {
            testProcess.on('exit', () => {
                console.log('[Vibecoder.TestRunner] 👀 Test watcher stopped');
                resolve();
            });
        }
    });
}

// Setup file watcher for auto-testing
function setupFileWatcher() {
    if (!isWatch) return;

    console.log('[Vibecoder.TestRunner] 📁 Setting up file watcher...');
    
    const chokidar = require('chokidar');
    const watcher = chokidar.watch(['src/**/*.ts', 'src/test/**/*.ts'], {
        ignored: /node_modules/,
        persistent: true
    });

    let isRunning = false;

    watcher.on('change', async (filePath) => {
        if (isRunning) return;
        
        console.log(`[Vibecoder.TestRunner] 📝 File changed: ${filePath}`);
        isRunning = true;
        
        try {
            await ensureCompiled();
            console.log('[Vibecoder.TestRunner] 🧪 Running tests...');
            
            // Run quick unit tests only for file changes
            const testProcess = spawn('npm', ['run', 'test:unit'], { 
                stdio: 'pipe',
                shell: true 
            });
            
            let output = '';
            testProcess.stdout.on('data', (data) => {
                output += data.toString();
            });
            
            testProcess.on('close', (code) => {
                if (code === 0) {
                    console.log('[Vibecoder.TestRunner] ✅ Tests passed');
                } else {
                    console.error('[Vibecoder.TestRunner] ❌ Tests failed');
                    console.error(output);
                }
                isRunning = false;
            });
            
        } catch (error) {
            console.error('[Vibecoder.TestRunner] ❌ Error running tests:', error.message);
            isRunning = false;
        }
    });

    console.log('[Vibecoder.TestRunner] 👀 Watching for file changes...');
}

// Main execution
async function main() {
    try {
        await ensureCompiled();
        
        if (isWatch && !isIntegration) {
            setupFileWatcher();
            // Keep the process alive
            process.stdin.resume();
        } else {
            await runTests();
        }
        
        if (isCoverage) {
            console.log('[Vibecoder.TestRunner] 📊 Coverage report generated in ./coverage/');
            console.log('[Vibecoder.TestRunner] 🌐 Open ./coverage/index.html to view detailed coverage');
        }
        
    } catch (error) {
        console.error('[Vibecoder.TestRunner] ❌ Test runner failed:', error.message);
        process.exit(1);
    }
}

// Handle graceful shutdown
process.on('SIGINT', () => {
    console.log('\n[Vibecoder.TestRunner] 🛑 Test runner stopped');
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log('\n[Vibecoder.TestRunner] 🛑 Test runner terminated');
    process.exit(0);
});

main();