# Documentation

This folder holds the project documentation for the blog, following a docs-as-code layout.

## What lives where

- `docs/specs/` — numbered feature specifications in chronological order. Each file describes one change to the blog and is kept as shipped.
- `docs/security-audit.md` — the security and code quality audit report (`Security & Code Quality Audit — blog.chewi.dev`).

The front door for the project is the root [`README.md`](../README.md). It covers the blog's features, the editor, deployment and the repository structure. The stack runbook for the server lives outside this repository at `/opt/homelab/stacks/blog/README.md`.

## Naming rule for new documents

- Put new specifications in `docs/specs/` using the pattern `docs/specs/00NN-kebab-case-title.md`.
- Use a four-digit, zero-padded number. The next free number is **0013**.
- Create one file per non-trivial change.
- Never rewrite a shipped spec. If a decision changes, add a new numbered spec instead.

## Old name to new path

The specs and audit were originally stored flat in the repository root. Their new locations are:

| Old path | New path |
| --- | --- |
| `SPEC.md` | `docs/specs/0001-initial-blog.md` |
| `SPEC-2.md` | `docs/specs/0002-covers-and-colour.md` |
| `SPEC-3.md` | `docs/specs/0003-private-editor.md` |
| `SPEC-4.md` | `docs/specs/0004-chronological-archive-and-theme.md` |
| `SPEC-5.md` | `docs/specs/0005-bilingual-seo-structured-data.md` |
| `SPEC-7.md` | `docs/specs/0007-image-uploads-cover-and-caption.md` |
| `SPEC-8.md` | `docs/specs/0008-light-editor-and-live-preview.md` |
| `SPEC-9.md` | `docs/specs/0009-posts-in-sqlite.md` |
| `SPEC-10.md` | `docs/specs/0010-editor-status-markdown-toolbar-no-public-tags.md` |
| `SPEC-11.md` | `docs/specs/0011-author-card.md` |
| `SPEC-12.md` | `docs/specs/0012-remove-about-redirect.md` |
| `SECURITY-AUDIT.md` | `docs/security-audit.md` |

There was never a `SPEC-6.md`, so number 0006 is intentionally unused.
