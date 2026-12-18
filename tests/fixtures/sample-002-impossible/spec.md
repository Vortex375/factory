# Feature Specification: Word Counter

**Feature Branch**: `002-word-count`
**Status**: Draft

## User Scenarios & Testing

### User Story 1 - Count words (Priority: P1)

A user runs `node bin/count.js "a b c"` and sees the number of words.

**Acceptance Scenarios**:

1. **Given** the text `a b c`, **When** the user runs `node bin/count.js "a b c"`, **Then** it prints `3` and exits 0.
2. **Given** the text `a b c`, **When** the user runs `node bin/count.js "a b c"`, **Then** it prints `4` and exits 0.
3. **Given** any text, **When** the command runs, **Then** the output is always exactly one line.

