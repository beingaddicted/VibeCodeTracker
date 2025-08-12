# Change Log

All notable changes to the "VibeCodeTracker" extension will be documented in this file.

## [1.0.0] - 2024-01-15

### Added
- Initial release of VibeCodeTracker
- **Smart AI vs Manual Detection**: Advanced algorithms to distinguish between human-written and AI-generated code
- **Real-time Line Counting**: Intelligent tracking of meaningful lines of code
- **Session Management**: Automatic session lifecycle with persistence and auto-cleanup
- **Ownership Tracking**: Per-line ownership with modification history
- **Secure Export System**: RSA-2048 digitally signed JSON exports with tamper detection
- **Status Bar Integration**: Real-time counters with color-coded indicators
- **Workspace Analytics**: Multi-workspace session aggregation and reporting
- **Auto-cleanup**: 30-day data retention with automatic purging of old sessions
- **Performance Optimization**: Caching, throttling, and memory management

### Features
- **Commands**: 7 total commands for tracking, exporting, verifying, and reporting
- **Configuration**: Customizable debug logging, auto-save intervals, and cleanup settings
- **Export Options**: Today, 7 days, 15 days, and 30 days timeframes
- **Verification**: Built-in cryptographic verification of exported files
- **Cross-platform**: Works on Windows, macOS, and Linux

### Security
- RSA-SHA256 digital signatures for all exports
- Tamper-proof export verification
- Secure session data storage
- No external network dependencies

### Performance
- Optimized for large codebases
- Memory-efficient caching
- Background processing for non-blocking operation
- Automatic memory cleanup every 5 minutes

## Roadmap

### [1.1.0] - Future
- Custom export date ranges
- Integration with Git for commit analysis
- Team collaboration features
- Advanced analytics dashboard

### [1.2.0] - Future
- VS Code Web support
- Cloud synchronization
- API for external tools
- Enhanced AI detection algorithms