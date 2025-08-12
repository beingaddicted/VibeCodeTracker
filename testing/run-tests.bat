@echo off
REM Windows batch script to run tests easily

echo [Vibecoder] 🧪 Running Test Suite...
echo.

REM Check if Node.js is installed
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ❌ Node.js is not installed or not in PATH
    echo Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

REM Check if npm dependencies are installed
if not exist "node_modules" (
    echo 📦 Installing dependencies...
    npm install
    if %errorlevel% neq 0 (
        echo ❌ Failed to install dependencies
        pause
        exit /b 1
    )
)

echo.
echo Choose test type:
echo 1. Unit Tests (Fast, recommended for development)
echo 2. Integration Tests (Slower, full VS Code environment)
echo 3. Coverage Report
echo 4. Watch Mode (Auto-rerun on changes)
echo 5. All Tests
echo.

set /p choice="Enter your choice (1-5): "

if "%choice%"=="1" (
    echo 🧪 Running Unit Tests...
    npm run test:unit
) else if "%choice%"=="2" (
    echo 🔗 Running Integration Tests...
    npm test
) else if "%choice%"=="3" (
    echo 📊 Running Tests with Coverage...
    npm run test:coverage
    echo.
    echo Coverage report generated in: ./coverage/index.html
) else if "%choice%"=="4" (
    echo 👀 Starting Watch Mode...
    echo Press Ctrl+C to stop watching
    npm run test:watch
) else if "%choice%"=="5" (
    echo 🚀 Running All Tests...
    echo.
    echo === Unit Tests ===
    npm run test:unit
    echo.
    echo === Integration Tests ===
    npm test
    echo.
    echo === Coverage Report ===
    npm run test:coverage
) else (
    echo ❌ Invalid choice. Please run the script again.
    pause
    exit /b 1
)

echo.
if %errorlevel% equ 0 (
    echo ✅ Tests completed successfully!
) else (
    echo ❌ Tests failed. Check the output above for details.
)

echo.
echo For more information, see TESTING.md
pause