#!/bin/bash

# Cross-platform shell script to run tests easily

echo "[Vibecoder] 🧪 Running Test Suite..."
echo

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed or not in PATH"
    echo "Please install Node.js from https://nodejs.org/"
    exit 1
fi

# Check if npm dependencies are installed
if [ ! -d "node_modules" ]; then
    echo "📦 Installing dependencies..."
    npm install
    if [ $? -ne 0 ]; then
        echo "❌ Failed to install dependencies"
        exit 1
    fi
fi

echo
echo "Choose test type:"
echo "1. Unit Tests (Fast, recommended for development)"
echo "2. Integration Tests (Slower, full VS Code environment)"
echo "3. Coverage Report"
echo "4. Watch Mode (Auto-rerun on changes)"
echo "5. All Tests"
echo

read -p "Enter your choice (1-5): " choice

case $choice in
    1)
        echo "🧪 Running Unit Tests..."
        npm run test:unit
        ;;
    2)
        echo "🔗 Running Integration Tests..."
        npm test
        ;;
    3)
        echo "📊 Running Tests with Coverage..."
        npm run test:coverage
        echo
        echo "Coverage report generated in: ./coverage/index.html"
        ;;
    4)
        echo "👀 Starting Watch Mode..."
        echo "Press Ctrl+C to stop watching"
        npm run test:watch
        ;;
    5)
        echo "🚀 Running All Tests..."
        echo
        echo "=== Unit Tests ==="
        npm run test:unit
        echo
        echo "=== Integration Tests ==="
        npm test
        echo
        echo "=== Coverage Report ==="
        npm run test:coverage
        ;;
    *)
        echo "❌ Invalid choice. Please run the script again."
        exit 1
        ;;
esac

echo
if [ $? -eq 0 ]; then
    echo "✅ Tests completed successfully!"
else
    echo "❌ Tests failed. Check the output above for details."
fi

echo
echo "For more information, see TESTING.md"