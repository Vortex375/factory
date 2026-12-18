---
description: "Task list for Sample Greeter"
---

# Tasks: Sample Greeter

**Input**: Design documents from `specs/001-sample/`
**Prerequisites**: plan.md, spec.md
**Tests**: Included (`node --test`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies)
- **[Story]**: the user story from spec.md

---

## Phase 1: Setup

- [ ] T001 Create `package.json` with name `greeter`, version `1.0.0`, `"type": "module"` and `"test": "node --test"`

---

## Phase 2: User Story 1 - CLI greeting (Priority: P1)

- [ ] T002 [P] [US1] Add `src/greet.js` exporting `greet(name = "world")` and `tests/greet.test.js`
- [ ] T003 [US1] Add `bin/greet.js` printing `greet(process.argv[2])` and `tests/cli.test.js` covering both scenarios

---

## Phase 3: User Story 2 - Greeting page (Priority: P2)

- [ ] T004 [P] [US2] Add `index.html` with `<h1 id="greeting">` filled by importing `src/greet.js`
- [ ] T005 [US2] Read `?name=` from the URL in `index.html` and pass it to `greet`

---

## Phase 4: User Story 3 - Version display (Priority: P3)

- [ ] T006 [US3] Add `--version` to `bin/greet.js`, read from `package.json`, with a test
- [ ] T007 [US3] Add `<span id="version">` to `index.html`, filled from `package.json` as `v<version>`

---

## Phase 5: Polish

- [ ] T008 Add a short `README.md` explaining how to run the CLI and serve the page
