# Testing Guide for VibeCodeTracker

This document provides comprehensive instructions for running and understanding the test suite for the VibeCodeTracker VS Code extension.

## 🧪 Test Suite Overview

The test suite includes:

- **Unit Tests**: Individual module testing (LineCounter, ChangeProcessor, AIDetector, etc.)
- **Integration Tests**: End-to-end workflow testing
- **Performance Tests**: Memory and performance validation
- **Error Handling Tests**: Edge cases and error scenarios

## 📁 Test Structure

```
src/test/
├── suite/                     # Test files
│   ├── LineCounter.test.ts     # LineCounter module tests
│   ├── ChangeProcessor.test.ts # ChangeProcessor module tests
│   ├── AIDetector.test.ts      # AIDetector module tests
│   ├── SessionManager.test.ts  # SessionManager module tests
│   ├── ExportManager.test.ts   # ExportManager module tests
│   ├── integration.test.ts     # Integration tests
│   └── index.ts               # Test runner configuration
├── mocha.env.js               # VS Code mock setup
├── vscode-mock.ts             # VS Code API mocking
├── setup.ts                   # Test environment setup
└── runTest.ts                 # VS Code extension test runner
```

## 🚀 Running Tests

### Prerequisites

Ensure all dependencies are installed:
```bash
npm install
```

### Available Test Commands

| Command | Description |
|---------|-------------|
| `npm test` | Run full integration tests in VS Code environment |
| `npm run test:unit` | Run unit tests with mocked VS Code API |
| `npm run test:watch` | Run unit tests in watch mode (auto-rerun on changes) |
| `npm run test:coverage` | Run tests with coverage reporting |
| `npm run pretest` | Compile and lint before testing |

### 1. Unit Tests (Recommended for Development)

```bash
npm run test:unit
```

**What it does:**
- Runs all unit tests with mocked VS Code APIs
- Faster execution (no VS Code instance needed)
- Ideal for development and CI/CD

**Output Example:**
```
[Vibecoder.Test] 🧪 VS Code mock initialized

  LineCounter
    Constructor
      ✓ should initialize with zero counts
      ✓ should set session ID correctly
    countLinesInChange
      ✓ should count manual lines correctly
      ✓ should count AI lines correctly
      ...

  96 passing (2.3s)
```

### 2. Integration Tests (Full VS Code Environment)

```bash
npm test
```

**What it does:**
- Launches VS Code instance
- Runs tests in real VS Code environment
- Tests actual extension behavior
- Slower but more comprehensive

### 3. Watch Mode (Development)

```bash
npm run test:watch
```

**What it does:**
- Monitors source files for changes
- Automatically reruns tests when files change
- Great for TDD (Test-Driven Development)

### 4. Coverage Reports

```bash
npm run test:coverage
```

**What it does:**
- Generates detailed coverage reports
- Creates HTML coverage report in `./coverage/`
- Shows line, branch, and function coverage

**Coverage Thresholds:**
- Lines: 80%
- Statements: 80%
- Functions: 80%
- Branches: 70%

## 🔧 Test Configuration

### Mocha Configuration

Tests use Mocha with the following configuration:
- Timeout: 10 seconds
- Reporter: spec (colorized output)
- Recursive test discovery
- TypeScript compilation before testing

### VS Code Mocking

The test suite includes comprehensive VS Code API mocking:

```typescript
// workspace API
workspace.getConfiguration()
workspace.workspaceFolders
workspace.onDidCloseTextDocument()

// window API  
window.showQuickPick()
window.showSaveDialog()
window.showInformationMessage()

// env API
env.clipboard.readText()
```

## 📊 Understanding Test Results

### Successful Test Run
```
  ✓ should handle manual coding workflow
  ✓ should handle AI coding workflow  
  ✓ should export complete workflow data

  3 passing (1.2s)
```

### Failed Test Example
```
  1) should count manual lines correctly
     AssertionError: expected 0 to equal 1
     at Context.<anonymous> (LineCounter.test.ts:45:7)
```

### Performance Test Results
```
  Performance
    ✓ should handle large documents efficiently (145ms)
    ✓ should handle rapid successive changes (89ms)
```

## 🛠 Writing New Tests

### Test File Template

```typescript
import { expect } from 'chai';
import { describe, it, beforeEach, afterEach } from 'mocha';
import * as sinon from 'sinon';

describe('YourModule', () => {
    let sandbox: sinon.SinonSandbox;
    let yourModule: YourModule;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        yourModule = new YourModule();
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('yourMethod', () => {
        it('should do something', () => {
            // Arrange
            const input = 'test';
            
            // Act
            const result = yourModule.yourMethod(input);
            
            // Assert
            expect(result).to.equal('expected');
        });
    });
});
```

### Testing Guidelines

1. **Test Structure**: Use AAA pattern (Arrange, Act, Assert)
2. **Descriptive Names**: Test names should clearly describe what they verify
3. **Isolation**: Each test should be independent
4. **Mocking**: Mock external dependencies using sinon
5. **Edge Cases**: Test boundary conditions and error scenarios

### Mock Event Example

```typescript
const mockEvent = {
    document: {
        uri: { toString: () => 'file:///test.js' },
        lineCount: 10,
        getText: () => 'content',
        lineAt: sinon.stub().returns({ text: 'line' })
    },
    contentChanges: [{
        text: 'new code',
        range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 }
        },
        rangeLength: 0
    }],
    reason: undefined
} as any;
```

## 🚨 Troubleshooting

### Common Issues

**1. "Cannot find module 'vscode'" Error**
- **Solution**: Ensure `mocha.env.js` is properly configured
- **Check**: VS Code mock is loaded before tests

**2. Timeout Errors**
```
Error: Timeout of 10000ms exceeded
```
- **Solution**: Increase timeout in test or optimize test performance
- **Check**: Async operations are properly awaited

**3. Permission Errors in Tests**
```
EACCES: permission denied
```
- **Solution**: Ensure test temp directories have proper permissions
- **Check**: Tests clean up temporary files

**4. Memory Issues**
```
JavaScript heap out of memory
```
- **Solution**: Reduce test data size or increase Node.js memory
- **Check**: Tests properly clean up resources

### Debug Mode

To debug tests in VS Code:

1. Set breakpoints in test files
2. Use "Debug Unit Tests" launch configuration
3. Or add `debugger;` statements in test code

### Performance Debugging

For slow tests:
```bash
npm run test:unit -- --reporter=tap
```

This provides detailed timing information for each test.

## 📈 Coverage Analysis

### Viewing Coverage Reports

After running `npm run test:coverage`:

1. Open `./coverage/index.html` in browser
2. Navigate through files to see line-by-line coverage
3. Identify uncovered code paths

### Coverage Badges

The project uses coverage thresholds to maintain code quality:
- 🟢 Green: >90% coverage
- 🟡 Yellow: 70-90% coverage  
- 🔴 Red: <70% coverage

## 🔄 Continuous Integration

### Pre-commit Hooks

Install the pre-commit hook:
```bash
cp pre-commit.sh .git/hooks/pre-commit
chmod +x .git/hooks/pre-commit
```

This automatically runs:
1. TypeScript compilation
2. Linting
3. Unit tests

### GitHub Actions

The project includes CI workflow (`.github/workflows/ci.yml`):
- Tests on multiple Node.js versions
- Tests on Windows, macOS, and Linux
- Generates coverage reports
- Publishes test artifacts

## 📝 Test Maintenance

### Regular Tasks

1. **Update tests** when adding new features
2. **Review coverage** monthly and add tests for uncovered code
3. **Performance tests** should complete within reasonable time limits
4. **Clean up** temporary test files and mocks

### Test Data Management

- Use minimal test data sets
- Clean up test files after each test
- Mock external dependencies consistently
- Avoid hardcoded file paths

## ✅ Test Checklist

Before committing code, ensure:

- [ ] All existing tests pass
- [ ] New features have corresponding tests
- [ ] Code coverage meets thresholds
- [ ] Tests run in reasonable time
- [ ] No test dependencies on external services
- [ ] Proper cleanup of test resources
- [ ] Descriptive test names and comments

## 🎯 Best Practices

1. **Test Early**: Write tests as you develop features
2. **Test Small**: Focus on individual functions/methods
3. **Test Edge Cases**: Boundary conditions and error scenarios
4. **Mock External**: Mock VS Code APIs and file system operations
5. **Clean State**: Each test should start with clean state
6. **Fast Feedback**: Unit tests should complete quickly

---

## 📞 Getting Help

If you encounter issues with the test suite:

1. Check this documentation first
2. Review existing test patterns
3. Look at console output for specific error messages
4. Use debugger to step through failing tests
5. Ask team members familiar with the codebase

Happy Testing! 🧪✨