# Diff-Based AI Detection Feature

## Overview

This feature implements git-like diff algorithms to solve the problem where AI tools completely rewrite files when making small changes, causing incorrect line counting.

## Problem Solved

**Before**: AI rewrites entire file to change 1 line → 100 existing lines + 1 new line = 101 "AI lines" ❌
**After**: AI rewrites entire file to change 1 line → Only 1 actual changed line counted as "AI line" ✅

## Implementation

### Core Components

1. **`DiffBasedChangeDetector.ts`** - Main diff analysis engine
2. **Enhanced LineCounter** - Integration with existing counting system
3. **Configuration Options** - User-controllable behavior

### Key Features

- **Myers Algorithm**: Uses the same diff algorithm as git via the `diff` package
- **Line-level Analysis**: Identifies actual additions, removals, and modifications
- **Word-level Analysis**: Optional granular change detection
- **Complete Rewrite Detection**: Automatically identifies when AI rewrites entire sections
- **Configurable Thresholds**: Customizable sensitivity for different use cases

### Configuration

```json
{
  "vibecodetracker.enableDiffBasedAIDetection": true,
  "vibecodetracker.diffRewriteThreshold": 0.6,
  "vibecodetracker.diffIgnoreWhitespace": true
}
```

## Usage

The diff-based detection automatically activates for AI changes when:
1. `enableDiffBasedAIDetection` is true (default)
2. Change is detected as AI-generated
3. Document content cache is available for comparison

## Benefits

1. **Accurate Metrics**: Only actual changes count toward AI lines
2. **Performance**: Efficient diff algorithms with caching
3. **Transparency**: Detailed logging shows diff analysis results
4. **User Control**: Configurable thresholds and behavior
5. **Backward Compatible**: Falls back to traditional counting when needed

## Technical Details

### Diff Analysis Process

1. **Content Caching**: Store document content before changes
2. **Change Detection**: Identify when AI modifies content  
3. **Diff Computation**: Use Myers algorithm to find actual changes
4. **Analysis**: Count real additions/removals/modifications
5. **Recommendation**: Determine if diff-based counting should be used

### Integration Points

- **ChangeProcessor**: Triggers diff analysis for AI changes
- **LineCounter**: Uses diff results for accurate counting
- **Configuration**: User settings control behavior
- **Logging**: Detailed insights into diff analysis process

## Example Output

```
[Vibecoder.ChangeProcessor] 🤖 Using diff-based AI analysis
[Vibecoder.ChangeProcessor] 📊 Diff Summary: +2 added, -1 removed, ~1 modified (15% changed)
[Vibecoder.ChangeProcessor] 🎯 AI diff-based result: +4 actual AI lines (instead of 47 traditional)
```

This feature ensures that AI productivity metrics accurately reflect actual code contribution rather than file manipulation artifacts.
