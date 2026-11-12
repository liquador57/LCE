# Liquador's Code Explorer (LCE)

LCE turns a code repository into an explorable dungeon map. Folders become rooms, files become
things you can find in them, and you drill down from an overview to a single file. It runs
entirely in your browser as a static site, with no server and no runtime dependencies.

## Privacy

Local folders are never uploaded; they are read in your browser and stay on your machine. The only
hosts LCE contacts are GitHub's (`api.github.com` and `raw.githubusercontent.com`), and only when
you load a GitHub repository.

## Development

- `npm run dev` start the dev server
- `npm run build` production build into `dist/`
- `npm run preview` serve the production build
- `npm test` run unit tests once (`npm run test:watch` to watch)
- `npm run lint` ESLint
- `npm run typecheck` TypeScript check
- `npm run format` Prettier
- `npm run e2e` Playwright end-to-end tests

Requires Node 22 or newer (Node 24 recommended).

## Known limitations

- No git history in v1: GitHub repos show no age signals; local age signals use file
  modified time, which is not commit time.
- "Monsters" mean missing tests by naming convention, not failing tests.
- Outline extraction is regex-based and may miss or misread unusual syntax.
- GitHub trees over ~100k entries / 7 MB are truncated by the API; the UI says so.
- Unauthenticated GitHub API limit is 60 requests/hour per IP; loading a repo costs 2-3.
