# Implementation Plan: Impossible Counter

**Branch**: `002-impossible` | **Spec**: [spec.md](./spec.md)

## Summary

A tiny Node CLI that counts words. No dependencies; tests use `node:test`.

## Project Structure

```text
package.json
src/count.js        # count(text) -> number
bin/count.js        # CLI
tests/count.test.js
```
