# Implementation Plan: Sample Greeter

**Branch**: `001-sample` | **Spec**: [spec.md](./spec.md)

## Summary

A tiny Node CLI plus a static page. No dependencies; tests use `node:test`.

## Technical Context

**Language/Version**: JavaScript (ES modules), Node >= 22
**Dependencies**: none
**Testing**: `node --test`
**Project Type**: single project

## Project Structure

```text
package.json
src/greet.js        # greet(name) -> "Hello, <name>!"
bin/greet.js        # CLI
index.html          # static page, loads src/greet.js as a module
tests/greet.test.js
tests/cli.test.js
```

## Decisions

- `src/greet.js` is the only place that formats the greeting; the CLI and the page both import it.
- The page fetches `package.json` over HTTP to read the version.
