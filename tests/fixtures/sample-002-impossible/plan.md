# Implementation Plan: Word Counter

**Branch**: `002-word-count` | **Spec**: [spec.md](./spec.md)

## Summary

A tiny Node CLI that counts words. No dependencies; tests use `node:test`.

## Project Structure

```text
package.json
src/count.js        # count(text) -> number
bin/count.js        # CLI
tests/count.test.js
```
