# Feature Specification: Sample Greeter

**Feature Branch**: `001-sample`
**Status**: Draft

## User Scenarios & Testing

### User Story 1 - Greet from the command line (Priority: P1)

A user runs `node bin/greet.js Ada` and sees a greeting.

**Independent Test**: Run the command and read stdout.

**Acceptance Scenarios**:

1. **Given** a name, **When** the user runs `node bin/greet.js Ada`, **Then** it prints `Hello, Ada!` and exits 0.
2. **Given** no name, **When** the user runs `node bin/greet.js`, **Then** it prints `Hello, world!` and exits 0.

### User Story 2 - Greeting web page (Priority: P2)

A user opens `index.html` in a browser and sees a greeting.

**Independent Test**: Serve the folder statically and open the page.

**Acceptance Scenarios**:

1. **Given** the page is open, **When** it loads, **Then** an `<h1 id="greeting">` shows `Hello, world!`.
2. **Given** the URL has `?name=Ada`, **When** it loads, **Then** the heading shows `Hello, Ada!`.

### User Story 3 - Show the version (Priority: P3)

The page shows the version of the tool, taken from `package.json`.

**Acceptance Scenarios**:

1. **Given** `package.json` has `"version": "1.0.0"`, **When** the page loads, **Then** an element `#version` shows `v1.0.0`.
2. **Given** `node bin/greet.js --version`, **Then** it prints `1.0.0`.

## Requirements

- **FR-001**: The greeting format is `Hello, <name>!`, default name `world`. Shared by CLI and page.
- **FR-002**: The page needs no build step and no dependencies.
- **FR-003**: The version has a single source of truth: `package.json`.
- **FR-004**: The CLI reports problems clearly.
  - An unknown flag prints a usage line and exits 2.

## Success Criteria

- **SC-001**: `npm test` passes.
- **SC-002**: The page works when served with any static file server.
